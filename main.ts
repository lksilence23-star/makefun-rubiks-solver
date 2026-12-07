// Rubik's Cube solver for the make.fun bounty "Build the best Rubik's Cube
// solver, 6 December 2026".
//
// Method: Kociemba's two-phase algorithm, implemented from scratch, run on
// six variants of every cube: the three choices of phase-1 axis (the UD,
// FB and RL subgroups) for the cube and for its inverse. First every cube
// gets the depth-12 phase-1 search (pruned by mask-strengthened
// flip+slice, twist+slice and twist+flip tables -- each pair table also
// records which values of an extra cubie coordinate can still reach the
// subgroup along a shortest pair path, raising the bound by one when the
// actual cubie is outside that set -- and by the best solution found so
// far, shared
// across variants; at every subgroup position, the shortest phase-2
// continuation within a small margin of its lower bound, pruned by the
// corner+slice and edge+slice tables). Then the remaining node budget
// (80M nodes across the set) is spent on a depth-13 phase-1 pass with
// deterministically shuffled move order (seeded from the cube string),
// allocated to the cubes with the longest current solutions first. The
// depth-13 pass only ever replaces a solution with a shorter one.
//
// All tables are generated at run time by breadth-first search (no tables
// are shipped, no network, no dependencies). The search is driven by fixed
// node budgets, never by the wall clock; the only randomness is a seeded
// PRNG derived from the cube string, so two executions write
// byte-identical output.
//
// Usage (as the grader runs it): node main.ts, with the set under
// $MAKEFUN_INPUT_DIR (default /input) and answers under $MAKEFUN_OUTPUT_DIR
// (default /output). Each instance <id>/cube.txt is answered with
// <id>/solution.txt, moves separated by spaces.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U,R,F,D,L,B; corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB; edges
// UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR. Slice edges are FR,FL,BL,BR (8..11).
// A move number is face*3 + power (0 quarter clockwise, 1 half, 2 quarter
// counter-clockwise), the half-turn metric: each move counts one.
const FACES = 'URFDLB';
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

// The six face turns as cubie permutations and orientation changes.
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Facelet layout (Kociemba order U,R,F,D,L,B, nine facelets each).
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** Cube (cp/co/ep/eo arrays) from a 54-letter facelet string, or null. */
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

/** Apply move m (0..17) to cubie arrays in place. */
function applyMove(c, m) {
  const face = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 8; to++) { const from = face.cp[to]; cp[to] = c.cp[from]; co[to] = (c.co[from] + face.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = face.ep[to]; ep[to] = c.ep[from]; eo[to] = (c.eo[from] + face.eo[to]) % 2; }
    c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  }
  return c;
}

// ------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const C = [];
for (let n = 0; n <= 12; n++) { C[n] = []; for (let k = 0; k <= 12; k++) C[n][k] = (k > n) ? 0 : (k === 0 || k === n) ? 1 : C[n - 1][k - 1] + C[n - 1][k]; }

const POP16 = new Uint8Array(65536);
for (let i = 1; i < 65536; i++) POP16[i] = POP16[i >> 1] + (i & 1);
function permIndex(p) {
  let idx = 0, used = 0;
  for (let i = 0; i < p.length; i++) {
    const v = p[i];
    idx += POP16[((1 << v) - 1) & ~used & 0xffff] * FACT[p.length - 1 - i];
    used |= 1 << v;
  }
  return idx;
}
function permFromIndex(idx, n) {
  const p = new Array(n);
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const fac = FACT[n - 1 - i];
    const q = (idx / fac) | 0;
    idx -= q * fac;
    p[i] = avail.splice(q, 1)[0];
  }
  return p;
}
function combIndex(pos) {
  let idx = 0;
  for (let k = 0; k < pos.length; k++) idx += C[pos[k]][k + 1];
  return idx;
}
function combFromIndex(idx, k, n) {
  const pos = new Array(k);
  let x = idx;
  for (let j = k - 1; j >= 0; j--) {
    let p = j;
    while (p + 1 < n && C[p + 1][j + 1] <= x) p++;
    pos[j] = p;
    x -= C[p][j + 1];
  }
  return pos;
}

// ------------------------------------------------------- coordinates
// twist: corner orientation, 3^7 = 2187; flip: edge orientation, 2^11 = 2048;
// slice: positions of the 4 slice edges among 12 slots, C(12,4) = 495;
// cp: corner permutation, 8! = 40320; ep: permutation of the 8 UD edges
// among the 8 UD slots, 8! = 40320; sp: permutation of the 4 slice edges
// among the 4 slice slots, 4! = 24. (ep/sp are only defined inside H.)
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_CP = 40320, N_EP = 40320, N_SP = 24;

function encodeTwist(co) { let v = 0; for (let i = 6; i >= 0; i--) v = v * 3 + co[i]; return v; }
function decodeTwist(v) {
  const co = new Array(8); let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = v % 3; v = (v / 3) | 0; s += co[i]; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function encodeFlip(eo) { let v = 0; for (let i = 10; i >= 0; i--) v = v * 2 + eo[i]; return v; }
function decodeFlip(v) {
  const eo = new Array(12); let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = v % 2; v = (v / 2) | 0; s += eo[i]; }
  eo[11] = s % 2;
  return eo;
}
function encodeSlice(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return combIndex(pos);
}
function decodeSlice(v) {
  const pos = combFromIndex(v, 4, 12);
  const ep = new Array(12);
  let u = 0, s = 0;
  for (let i = 0; i < 12; i++) {
    if (s < 4 && pos[s] === i) { ep[i] = 8 + s; s++; }
    else { ep[i] = u; u++; }
  }
  return ep;
}
function encodeCp(cp) { return permIndex(cp); }
function decodeCp(v) { return permFromIndex(v, 8); }
function encodeEp(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] < 8) p.push(ep[i]);
  return permIndex(p);
}
function decodeEp(v) {
  const p = permFromIndex(v, 8);
  const ep = new Array(12);
  for (let i = 0; i < 8; i++) ep[i] = p[i];
  for (let i = 0; i < 4; i++) ep[8 + i] = 8 + i;
  return ep;
}
function encodeSp(ep) {
  const p = [];
  for (let i = 8; i < 12; i++) p.push(ep[i] - 8);
  return permIndex(p);
}
function decodeSp(v) {
  const p = permFromIndex(v, 4);
  const ep = new Array(12);
  for (let i = 0; i < 8; i++) ep[i] = i;
  for (let i = 0; i < 4; i++) ep[8 + i] = 8 + p[i];
  return ep;
}
function coordsOf(c) {
  return {
    twist: encodeTwist(c.co), flip: encodeFlip(c.eo), slice: encodeSlice(c.ep),
    cp: encodeCp(c.cp), ep: encodeEp(c.ep), sp: encodeSp(c.ep),
  };
}

// ------------------------------------------------------- move tables
function coordCube(kind, v) {
  const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  if (kind === 'twist') c.co = decodeTwist(v);
  else if (kind === 'flip') c.eo = decodeFlip(v);
  else if (kind === 'slice') c.ep = decodeSlice(v);
  else if (kind === 'cp') c.cp = decodeCp(v);
  else if (kind === 'ep') c.ep = decodeEp(v);
  else if (kind === 'sp') c.ep = decodeSp(v);
  return c;
}
const ENCODE = { twist: (c) => encodeTwist(c.co), flip: (c) => encodeFlip(c.eo), slice: (c) => encodeSlice(c.ep), cp: (c) => encodeCp(c.cp), ep: (c) => encodeEp(c.ep), sp: (c) => encodeSp(c.ep) };


// ------------------------------------------------------- move tables
// The 18 moves as composed cubie transformations: applying move m to a
// state c gives newcp[i] = c.cp[POW[m].cp[i]],
// newco[i] = c.co[POW[m].cp[i]] + POW[m].co[i] (mod 3), and likewise edges.
const POW = (() => {
  const out = [];
  for (let f = 0; f < 6; f++) {
    let cur = { cp: [0,1,2,3,4,5,6,7], co: [0,0,0,0,0,0,0,0], ep: [0,1,2,3,4,5,6,7,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] };
    for (let p = 0; p < 3; p++) {
      const b = BASIC[f];
      const nxt = { cp: [], co: [], ep: [], eo: [] };
      for (let i = 0; i < 8; i++) { nxt.cp[i] = cur.cp[b.cp[i]]; nxt.co[i] = (cur.co[b.cp[i]] + b.co[i]) % 3; }
      for (let i = 0; i < 12; i++) { nxt.ep[i] = cur.ep[b.ep[i]]; nxt.eo[i] = (cur.eo[b.ep[i]] + b.eo[i]) % 2; }
      cur = nxt;
      out.push(cur);
    }
  }
  return out;
})();

function buildMoveTable(kind, n) {
  const t = new Int32Array(n * 18);
  const scratch = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  for (let v = 0; v < n; v++) {
    const c = coordCube(kind, v);
    for (let m = 0; m < 18; m++) {
      const P = POW[m];
      for (let i = 0; i < 8; i++) { scratch.cp[i] = c.cp[P.cp[i]]; scratch.co[i] = (c.co[P.cp[i]] + P.co[i]) % 3; }
      for (let i = 0; i < 12; i++) { scratch.ep[i] = c.ep[P.ep[i]]; scratch.eo[i] = (c.eo[P.ep[i]] + P.eo[i]) % 2; }
      t[v * 18 + m] = ENCODE[kind](scratch);
    }
  }
  return t;
}

// H-moves (phase 2): U,U2,U', D,D2,D', R2, L2, F2, B2 (move numbers).
const H_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const ALL18 = Array.from({ length: 18 }, (_, i) => i);
const H10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/** BFS depths for a pair of coordinates over parallel move lists. */
function bfsPair(n1, n2, move1, move2, moves1, moves2, solved) {
  const n = n1 * n2;
  const depth = new Uint8Array(n).fill(255);
  const queue = new Uint32Array(n);
  depth[solved] = 0;
  queue[0] = solved;
  let head = 0, tail = 1;
  const nm = moves1.length;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / n2) | 0;
    const b = cur - a * n2;
    const d = depth[cur] + 1;
    const aBase = a * 18, bBase = b * 18;
    for (let k = 0; k < nm; k++) {
      const j = move1[aBase + moves1[k]] * n2 + move2[bBase + moves2[k]];
      if (depth[j] === 255) { depth[j] = d; queue[tail++] = j; }
    }
  }
  return depth;
}

function buildTables() {
  const twistMove = buildMoveTable('twist', N_TWIST);
  const flipMove = buildMoveTable('flip', N_FLIP);
  const sliceMove = buildMoveTable('slice', N_SLICE);
  const cpMove = buildMoveTable('cp', N_CP);
  const epFull = buildMoveTable('ep', N_EP);
  const spFull = buildMoveTable('sp', N_SP);
  // ep/sp move tables only for the 10 H-moves, stored at stride 18 with the
  // H-move index as the column so bfsPair can read them like the others.
  const epMoveH = new Int32Array(N_EP * 18);
  const spMoveH = new Int32Array(N_SP * 18);
  for (let v = 0; v < N_EP; v++) for (let h = 0; h < 10; h++) epMoveH[v * 18 + h] = epFull[v * 18 + H_MOVES[h]];
  for (let v = 0; v < N_SP; v++) for (let h = 0; h < 10; h++) spMoveH[v * 18 + h] = spFull[v * 18 + H_MOVES[h]];
  return {
    twistMove, flipMove, sliceMove, cpMove, epMoveH, spMoveH,
    flipSlicePrun: bfsPair(N_FLIP, N_SLICE, flipMove, sliceMove, ALL18, ALL18, N_SLICE - 1),
    twistSlicePrun: bfsPair(N_TWIST, N_SLICE, twistMove, sliceMove, ALL18, ALL18, N_SLICE - 1),
    twistFlipPrun: bfsPair(N_TWIST, N_FLIP, twistMove, flipMove, ALL18, ALL18, 0),
    cpSlicePrun: bfsPair(N_CP, N_SP, cpMove, spMoveH, H_MOVES, H10, 0),
    epSlicePrun: bfsPair(N_EP, N_SP, epMoveH, spMoveH, H10, H10, 0),
  };
}

// Edge 4-cycles per face: a quarter turn sends newEp[c[i]] = oldEp[c[i+1]].
const EDGE_CYCLE = (() => {
  const out = [];
  for (let f = 0; f < 6; f++) {
    const P = BASIC[f].ep;
    const moved = [];
    for (let to = 0; to < 12; to++) if (P[to] !== to) moved.push(to);
    const cyc = [moved[0]];
    for (let i = 1; i < 4; i++) cyc.push(P[cyc[i - 1]]);
    out.push(cyc);
  }
  return out;
})();

function rotEp(ep, cyc, times) {
  const [a, b, c, d] = cyc;
  for (let k = 0; k < times; k++) {
    const t = ep[a]; ep[a] = ep[b]; ep[b] = ep[c]; ep[c] = ep[d]; ep[d] = t;
  }
}
function rotEpInv(ep, cyc, times) {
  const [a, b, c, d] = cyc;
  for (let k = 0; k < times; k++) {
    const t = ep[d]; ep[d] = ep[c]; ep[c] = ep[b]; ep[b] = ep[a]; ep[a] = t;
  }
}


// ------------------------------------------------------- search
const faceOf = (m) => (m / 3) | 0;
let D1MAX = 12;
let P2_MARGIN = 2;
const BUDGET_FIRST = 300000;   // per variant, first-solution pass
const BUDGET_VARIANT = 2500000; // per variant, improving pass
const BUDGET_CUBE = 9000000;   // improving-pass nodes across variants

// Allowed next moves by last face (index lastFace + 1): never the same
// face twice, and opposite faces only in U-before-D, R-before-L,
// F-before-B order.
const ALLOWED1 = [];
for (let lf = -1; lf < 6; lf++) {
  ALLOWED1.push(ALL18.filter((m) => { const f = faceOf(m); return f !== lf && f !== lf - 3; }));
}
const ALLOWED2 = [];
for (let lf = -1; lf < 6; lf++) {
  ALLOWED2.push(H10.filter((h) => { const f = faceOf(H_MOVES[h]); return f !== lf && f !== lf - 3; }));
}

const FACE = new Int8Array(18), TIMES = new Int8Array(18);
for (let m=0;m<18;m++){ FACE[m]=(m/3)|0; TIMES[m]=(m%3)+1; }
const ALLOWED1F = ALLOWED1.map(a=>Int8Array.from(a));
const ALLOWED2F = ALLOWED2.map(a=>Int8Array.from(a));
const HFACE = new Int8Array(10);
for (let h=0;h<10;h++) HFACE[h]=FACE[H_MOVES[h]];
const T = buildTables();
const twistMove = Uint16Array.from(T.twistMove), flipMove = Uint16Array.from(T.flipMove), sliceMove = Uint16Array.from(T.sliceMove);
const cpMove = Uint16Array.from(T.cpMove), epMoveH = Uint16Array.from(T.epMoveH), spMoveH = Uint16Array.from(T.spMoveH);
const flipSlicePrun = T.flipSlicePrun, twistSlicePrun = T.twistSlicePrun;
const twistFlipPrun = T.twistFlipPrun, cpSlicePrun = T.cpSlicePrun, epSlicePrun = T.epSlicePrun;


// ---- mask-strengthened phase-1 heuristic ----
// For a coordinate pair with BFS distance d0, mask[state] is the set of
// values of an extra coordinate (position of a slice edge for twist+flip,
// corner position+orientation for flip+slice, edge position+orientation
// for twist+slice) that can reach its goal value along some path of
// length exactly d0 bringing the pair to its goal. If an actual cubie's
// extra value is outside the mask, no phase-1 path of length d0 exists,
// so the phase-1 distance is at least d0+1 (admissible).
function buildMask(n1, n2, move1, move2, prun, trans, V, goalMask) {
  const N = n1 * n2;
  const nBytes = Math.ceil(V / 8);
  const pre = [];
  for (let m = 0; m < 18; m++) {
    const perByte = [];
    for (let b = 0; b < nBytes; b++) {
      const tab = new Uint32Array(256);
      for (let val = 0; val < 256; val++) {
        let r = 0;
        for (let k = 0; k < 8; k++) {
          if (!(val >> k & 1)) continue;
          const vp = b * 8 + k;
          if (vp >= V) continue;
          for (let v = 0; v < V; v++) if (trans[m][v] === vp) r |= (1 << v);
        }
        tab[val] = r;
      }
      perByte.push(tab);
    }
    pre.push(perByte);
  }
  let maxD = 0;
  for (let i = 0; i < N; i++) if (prun[i] > maxD) maxD = prun[i];
  const cnt = new Int32Array(maxD + 2);
  for (let i = 0; i < N; i++) cnt[prun[i] + 1]++;
  for (let d = 0; d <= maxD; d++) cnt[d + 1] += cnt[d];
  const order = new Uint32Array(N);
  const fill = Int32Array.from(cnt);
  for (let i = 0; i < N; i++) order[fill[prun[i]]++] = i;
  const mask = new Uint32Array(N);
  const all = (1 << V) - 1;
  for (let oi = 0; oi < N; oi++) {
    const idx = order[oi];
    const d0 = prun[idx];
    if (d0 === 0) { mask[idx] = goalMask; continue; }
    const x = (idx / n2) | 0, y = idx - x * n2;
    const xB = x * 18, yB = y * 18;
    let mm = 0;
    for (let m = 0; m < 18; m++) {
      const cidx = move1[xB + m] * n2 + move2[yB + m];
      if (prun[cidx] !== d0 - 1) continue;
      const cm = mask[cidx];
      const pb = pre[m];
      mm |= pb[0][cm & 255];
      if (nBytes > 1) mm |= pb[1][(cm >> 8) & 255];
      if (nBytes > 2) mm |= pb[2][(cm >> 16) & 255];
      if (mm === all) break;
    }
    mask[idx] = mm;
  }
  return mask;
}
const posTrans = [], cornerTrans = [], edgeTrans = [];
for (let m = 0; m < 18; m++) {
  const pa = new Int8Array(12), ca = new Int8Array(24), ea = new Int8Array(24);
  for (let q = 0; q < 12; q++) pa[POW[m].ep[q]] = q;
  for (let q = 0; q < 8; q++) { const p = POW[m].cp[q]; for (let o = 0; o < 3; o++) ca[p * 3 + o] = q * 3 + ((o + POW[m].co[q]) % 3); }
  for (let q = 0; q < 12; q++) { const p = POW[m].ep[q]; for (let o = 0; o < 2; o++) ea[p * 2 + o] = q * 2 + ((o + POW[m].eo[q]) & 1); }
  posTrans.push(pa); cornerTrans.push(ca); edgeTrans.push(ea);
}
let goalCorner = 0; for (let p = 0; p < 8; p++) goalCorner |= (1 << (p * 3));
let goalEdge = 0; for (let p = 0; p < 12; p++) goalEdge |= (1 << (p * 2));
let maskA = buildMask(N_TWIST, N_FLIP, twistMove, flipMove, twistFlipPrun, posTrans, 12, (1 << 8) | (1 << 9) | (1 << 10) | (1 << 11));
let maskB = buildMask(N_FLIP, N_SLICE, flipMove, sliceMove, flipSlicePrun, cornerTrans, 24, goalCorner);
let maskC = buildMask(N_TWIST, N_SLICE, twistMove, sliceMove, twistSlicePrun, edgeTrans, 24, goalEdge);

const packedTF = new Uint16Array(N_TWIST * N_FLIP);
for (let i = 0; i < packedTF.length; i++) packedTF[i] = maskA[i] | (twistFlipPrun[i] << 12);
const packedFS = new Uint32Array(N_FLIP * N_SLICE);
for (let i = 0; i < packedFS.length; i++) packedFS[i] = maskB[i] | (flipSlicePrun[i] << 24);
const packedTS = new Uint32Array(N_TWIST * N_SLICE);
for (let i = 0; i < packedTS.length; i++) packedTS[i] = maskC[i] | (twistSlicePrun[i] << 24);
maskA = maskB = maskC = null;
const sliceBits = new Uint16Array(N_SLICE);
for (let sl = 0; sl < N_SLICE; sl++) { const ep = decodeSlice(sl); let b = 0; for (let i = 0; i < 12; i++) if (ep[i] >= 8) b |= (1 << i); sliceBits[sl] = b; }
const cornerCheck = new Uint32Array(N_TWIST);
for (let tw = 0; tw < N_TWIST; tw++) { const co = decodeTwist(tw); let b = 0; for (let p = 0; p < 8; p++) b |= (1 << (p * 3 + co[p])); cornerCheck[tw] = b; }
const edgeCheck = new Uint32Array(N_FLIP);
for (let fl = 0; fl < N_FLIP; fl++) { const eo = decodeFlip(fl); let b = 0; for (let p = 0; p < 12; p++) b |= (1 << (p * 2 + eo[p])); edgeCheck[fl] = b; }

let nodes = 0, budget = 0, bestLen = Infinity, bestMoves = null;
let totalNodes = 0;
let rngState = 1;
function rnd(){ rngState|=0; rngState=rngState+0x6D2B79F5|0; let t=Math.imul(rngState^rngState>>>15,1|rngState); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }
let allowed1Cur = ALLOWED1F, allowed2Cur = ALLOWED2F;
function shuffledAllowed(base){ return base.map(a=>{ const b=Int8Array.from(a); for(let i=b.length-1;i>0;i--){const j=(rnd()*(i+1))|0; const t=b[i];b[i]=b[j];b[j]=t;} return b; }); }
let stopAtFirst = false, found = false;

function h1(tw, fl, sl) {
  let h = flipSlicePrun[fl * N_SLICE + sl];
  const b = twistSlicePrun[tw * N_SLICE + sl];
  if (b > h) h = b;
  const c = twistFlipPrun[tw * N_FLIP + fl];
  if (c > h) h = c;
  return h;
}
function h2(cp, ep, sp) {
  const a = cpSlicePrun[cp * N_SP + sp];
  const b = epSlicePrun[ep * N_SP + sp];
  return a > b ? a : b;
}

const epScratch = new Int8Array(12);
const pathArr = new Int8Array(32);
const epVals = new Int8Array(8);
function encodeEpFast(ep) {
  let n = 0;
  for (let i = 0; i < 12; i++) { const v = ep[i]; if (v < 8) epVals[n++] = v; }
  let idx = 0, used = 0;
  for (let i = 0; i < 8; i++) {
    const v = epVals[i];
    idx += POP16[((1 << v) - 1) & ~used & 0xffff] * FACT[7 - i];
    used |= 1 << v;
  }
  return idx;
}
function encodeSpFast(ep) {
  const a = ep[8] - 8, b = ep[9] - 8, c = ep[10] - 8, d = ep[11] - 8;
  let idx = 0;
  idx += ((b < a) + (c < a) + (d < a)) * 6;
  idx += ((c < b) + (d < b)) * 2;
  idx += (d < c) ? 1 : 0;
  return idx;
}
function phase2(cp, ep, sp, g, limit, lastFace, path2) {
  if (nodes > budget) return false;
  nodes++;
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (g >= limit) return false;
  const allowed = allowed2Cur[lastFace + 1];
  const cpBase = cp * 18, epBase = ep * 18, spBase = sp * 18;
  for (let k = 0; k < allowed.length; k++) {
    const h = allowed[k];
    const ncp = cpMove[cpBase + H_MOVES[h]];
    const nsp = spMoveH[spBase + h];
    if (g + 1 + cpSlicePrun[ncp * N_SP + nsp] > limit) continue;
    const nep = epMoveH[epBase + h];
    if (g + 1 + epSlicePrun[nep * N_SP + nsp] > limit) continue;
    path2.push(h);
    if (phase2(ncp, nep, nsp, g + 1, limit, HFACE[h], path2)) return true;
    path2.pop();
    if (nodes > budget) return false;
  }
  return false;
}

function phase2Best(cp, ep, sp, cap) {
  const lb = h2(cp, ep, sp);
  if (lb > cap) return null;
  const top = Math.min(cap, lb + P2_MARGIN);
  const path2 = [];
  for (let d = lb; d <= top; d++) {
    path2.length = 0;
    if (phase2(cp, ep, sp, 0, d, -1, path2)) return path2.slice();
    if (nodes > budget) return null;
  }
  return null;
}

function phase1(tw, fl, sl, cp, ep0, g, lastFace) {
  if (nodes > budget) return;
  nodes++;
  if (tw === 0 && fl === 0 && sl === N_SLICE - 1) {
    const cap2 = Math.min(22 - g, bestLen - g - 1);
    if (cap2 >= 0) {
      for (let i = 0; i < 12; i++) epScratch[i] = ep0[i];
      for (let i = 0; i < g; i++) { const m = pathArr[i]; rotEp(epScratch, EDGE_CYCLE[FACE[m]], TIMES[m]); }
      const p2 = phase2Best(cp, encodeEpFast(epScratch), encodeSpFast(epScratch), cap2);
      if (p2 !== null) {
        const moves = new Array(g + p2.length);
        for (let i = 0; i < g; i++) moves[i] = pathArr[i];
        for (let i = 0; i < p2.length; i++) moves[g + i] = H_MOVES[p2[i]];
        if (moves.length < bestLen) {
          bestLen = moves.length;
          bestMoves = moves;
          if (stopAtFirst) found = true;
        }
      }
    }
    return;
  }
  if (g >= D1MAX) return;
  const allowed = allowed1Cur[lastFace + 1];
  const twBase = tw * 18, flBase = fl * 18, slBase = sl * 18, cpBase = cp * 18;
  const g1 = g + 1;
  for (let k = 0; k < allowed.length; k++) {
    const m = allowed[k];
    const limit = Math.min(D1MAX, bestLen - 1) - g1;
    const ntw = twistMove[twBase + m];
    const nfl = flipMove[flBase + m];
    const pTF = packedTF[ntw * N_FLIP + nfl];
    const dTF = pTF >> 12;
    if (dTF > limit) continue;
    const nsl = sliceMove[slBase + m];
    const pFS = packedFS[nfl * N_SLICE + nsl];
    const dFS = pFS >>> 24;
    if (dFS > limit) continue;
    const pTS = packedTS[ntw * N_SLICE + nsl];
    const dTS = pTS >>> 24;
    if (dTS > limit) continue;
    if (dFS === limit && (cornerCheck[ntw] & ~pFS) !== 0) continue;
    if (dTS === limit && (edgeCheck[nfl] & ~pTS) !== 0) continue;
    if (dTF === limit && (sliceBits[nsl] & ~pTF) !== 0) continue;
    pathArr[g] = m;
    phase1(ntw, nfl, nsl, cpMove[cpBase + m], ep0, g1, FACE[m]);
    if (found || nodes > budget) return;
  }
}

// Search one variant. Returns the best moves found (length < initBest), or
// null. Sets the module-level bestLen/bestMoves to the result when found.
function searchVariant(coords, epArr, nodeBudget, firstOnly, initBest) {
  nodes = 0;
  budget = nodeBudget;
  bestLen = initBest;
  bestMoves = null;
  stopAtFirst = firstOnly;
  found = false;
  phase1(coords.twist, coords.flip, coords.slice, coords.cp, epArr, 0, -1);
  totalNodes += nodes;
  return bestMoves;
}


// ------------------------------------------------------- orientations
// Rotations of the whole cube mapping the UD axis to the FB and RL axes.
// rotateString conjugates the cube state by the rotation (facelets move
// and colours are renamed so the centres are canonical again); a solution
// move on face f of the rotated cube is the move on invFaceMap[f] of the
// original, with the same power.
function faceletCoords() {
  const pos = [], nor = [];
  const N = { U: [0,1,0], R: [1,0,0], F: [0,0,1], D: [0,-1,0], L: [-1,0,0], B: [0,0,-1] };
  for (const face of FACES) for (let n = 1; n <= 9; n++) {
    const row = ((n - 1) / 3) | 0, col = (n - 1) % 3;
    let p;
    if (face === 'U') p = [col - 1, 1, row - 1];
    else if (face === 'D') p = [col - 1, -1, 1 - row];
    else if (face === 'R') p = [1, 1 - row, 1 - col];
    else if (face === 'L') p = [-1, 1 - row, col - 1];
    else if (face === 'F') p = [col - 1, 1 - row, 1];
    else p = [1 - col, 1 - row, -1];
    pos.push(p); nor.push(N[face]);
  }
  return { pos, nor };
}
const FC = faceletCoords();
const FACELET_INDEX = new Map(FC.pos.map((p, i) => [p.join(',') + '|' + FC.nor[i].join(','), i]));
function makeRotation(rot) {
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    perm[i] = FACELET_INDEX.get(rot(FC.pos[i]).join(',') + '|' + rot(FC.nor[i]).join(','));
  }
  const N = { U: [0,1,0], R: [1,0,0], F: [0,0,1], D: [0,-1,0], L: [-1,0,0], B: [0,0,-1] };
  const faceMap = {}, invFaceMap = {};
  for (const face of FACES) {
    const n = rot(N[face]).join(',');
    for (const g of FACES) if (N[g].join(',') === n) faceMap[face] = g;
  }
  for (const face of FACES) invFaceMap[faceMap[face]] = face;
  return { perm, faceMap, invFaceMap };
}
const ROTATIONS = [
  makeRotation((v) => v),
  makeRotation(([x, y, z]) => [x, -z, y]), // U -> F: UD axis to FB
  makeRotation(([x, y, z]) => [-y, x, z]), // U -> L: UD axis to RL
];
function rotateString(s, R) {
  const t = new Array(54);
  for (let i = 0; i < 54; i++) t[R.perm[i]] = R.faceMap[s[i]];
  return t.join('');
}
function cubieToFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
function inverseString(s) {
  const c = cubeFromFacelets(s);
  const inv = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return cubieToFacelets(inv);
}
const invertMove = (m) => ((m / 3) | 0) * 3 + (2 - (m % 3));

let cubeHash = 0;
function prepareCube(str) {
  let hash = 0; for (let i=0;i<str.length;i++) hash = (Math.imul(hash,31) + str.charCodeAt(i))|0;
  const invStr = inverseString(str);
  const variants = [];
  for (const R of ROTATIONS) variants.push({ s: rotateString(str, R), R, inv: false });
  for (const R of ROTATIONS) variants.push({ s: rotateString(invStr, R), R, inv: true });
  for (const v of variants) {
    v.cube = cubeFromFacelets(v.s);
    v.coords = coordsOf(v.cube);
    v.firstLen = Infinity;
  }
  const mapBack = (v, mv) => {
    let out = mv.map((m) => FACES.indexOf(v.R.invFaceMap[FACES[(m / 3) | 0]]) * 3 + (m % 3));
    if (v.inv) out = out.slice().reverse().map(invertMove);
    return out;
  };
  let best = null;
  // First pass: a quick first solution per variant, so the improving pass
  // prunes against a good bound from the start.
  for (const v of variants) {
    const res = searchVariant(v.coords, v.cube.ep.slice(), BUDGET_FIRST, true, Infinity);
    if (res !== null) {
      v.firstLen = res.length;
      if (best === null || res.length < best.length) best = mapBack(v, res);
    }
  }
  // Improving pass, most promising variants first (shortest first
  // solution, ties by variant order), sharing the best length found.
  const order = variants.map((v, i) => i).sort((a, b) => (variants[a].firstLen - variants[b].firstLen) || (a - b));
  let spent = 0;
  for (const i of order) {
    if (spent >= BUDGET_CUBE) break;
    const v = variants[i];
    const cap = Math.min(BUDGET_VARIANT, BUDGET_CUBE - spent);
    const res = searchVariant(v.coords, v.cube.ep.slice(), cap, false, best ? best.length : Infinity);
    spent += nodes;
    if (res !== null && (best === null || res.length < best.length)) best = mapBack(v, res);
  }
  return { variants, order, best, mapBack, hash };
}

function improveCube(st, budgetTotal) {
  const startTotal = totalNodes;
  const left = () => Math.max(0, budgetTotal - (totalNodes - startTotal));
  D1MAX = 13;
  P2_MARGIN = 2;
  for (const i of st.order) {
    if (left() <= 0) break;
    rngState = (st.hash ^ 1000003 ^ (i * 9176) ^ st.best.length)|0;
    allowed1Cur = shuffledAllowed(ALLOWED1F);
    allowed2Cur = shuffledAllowed(ALLOWED2F);
    const v = st.variants[i];
    const adapt = st.best.length>=20?1800000:st.best.length===19?1350000:st.best.length===18?750000:300000;
    const res = searchVariant(v.coords, v.cube.ep.slice(), Math.min(adapt, left()), false, st.best.length);
    if (res !== null && res.length < st.best.length) st.best = st.mapBack(v, res);
  }
  allowed1Cur = ALLOWED1F; allowed2Cur = ALLOWED2F;
  D1MAX = 12;
}

// ------------------------------------------------------- main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(I).sort();
const GLOBAL_NODE_BUDGET = 80000000;
const states = ids.map((id) => {
  const str = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  if (cubeFromFacelets(str) === null) throw new Error(`${id}/cube.txt names no cube`);
  return prepareCube(str);
});
const remaining = Math.max(0, GLOBAL_NODE_BUDGET - totalNodes);
const weights = states.map(s => Math.max(1, (s.best.length - 15) ** 2));
const wsum = weights.reduce((a,b)=>a+b,0);
const allocOrder = ids.map((_,i)=>i).sort((a,b)=>(states[b].best.length-states[a].best.length)||(a-b));
for (const idx of allocOrder) {
  const budget = Math.floor(remaining * weights[idx] / wsum);
  improveCube(states[idx], budget);
}
for (let idx = 0; idx < ids.length; idx++) {
  const moves = states[idx].best;
  mkdirSync(join(O, ids[idx]), { recursive: true });
  writeFileSync(join(O, ids[idx], 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}

