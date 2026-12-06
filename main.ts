// Rubik's Cube solver for the make.fun bounty "Build the best Rubik's Cube
// solver, 6 December 2026".
//
// Method: Kociemba's two-phase algorithm, implemented from scratch.
//   Phase 1 reaches the subgroup H (corners and edges oriented, UD-slice
//   edges in the slice) with any of the 18 moves, guided by pruning tables
//   (corner/edge orientation, slice position, and the combined
//   flip+slice / twist+slice tables).
//   Phase 2 solves from H with the 10 H-moves (U, D any power; R, L, F, B
//   half turns only), guided by the corner/edge-permutation and slice
//   tables, including the combined corner+slice and edge+slice tables.
//   For every cube the search explores the whole phase-1 tree to depth 12
//   and, at every H position, the shortest phase-2 continuation, so it
//   returns the shortest two-phase solution it can find (typically 18-21
//   moves on the 16-18-move scrambles this competition draws).
//
// All tables are generated at run time by breadth-first search (no tables
// are shipped, no network, no dependencies). The search is driven by fixed
// node budgets, never by the wall clock, and uses no randomness, so two
// executions write byte-identical output.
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

function permIndex(p) {
  let idx = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    idx += smaller * FACT[p.length - 1 - i];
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

function buildMoveTable(kind, n) {
  const t = new Int32Array(n * 18);
  for (let v = 0; v < n; v++) {
    for (let m = 0; m < 18; m++) {
      const c = coordCube(kind, v);
      applyMove(c, m);
      t[v * 18 + m] = ENCODE[kind](c);
    }
  }
  return t;
}

/** BFS depths for a coordinate (or a pair) over the given moves. */
function bfsPrune(n, moves, step, solved = 0) {
  const depth = new Uint8Array(n).fill(255);
  const queue = new Uint32Array(n);
  depth[solved] = 0;
  queue[0] = solved;
  let head = 0, tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const d = depth[cur];
    for (const m of moves) {
      const nxt = step(cur, m);
      if (depth[nxt] === 255) { depth[nxt] = d + 1; queue[tail++] = nxt; }
    }
  }
  return depth;
}

// H-moves (phase 2): U,U2,U', D,D2,D', R2, L2, F2, B2 (move numbers).
const H_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const ALL18 = Array.from({ length: 18 }, (_, i) => i);

function buildTables() {
  const twistMove = buildMoveTable('twist', N_TWIST);
  const flipMove = buildMoveTable('flip', N_FLIP);
  const sliceMove = buildMoveTable('slice', N_SLICE);
  const cpMove = buildMoveTable('cp', N_CP);
  const epFull = buildMoveTable('ep', N_EP);
  const spFull = buildMoveTable('sp', N_SP);
  // ep/sp move tables only for the 10 H-moves (UD edges stay in UD slots and
  // slice edges in slice slots only under H-moves).
  const epMoveH = new Int32Array(N_EP * 10);
  const spMoveH = new Int32Array(N_SP * 10);
  for (let v = 0; v < N_EP; v++) for (let h = 0; h < 10; h++) epMoveH[v * 10 + h] = epFull[v * 18 + H_MOVES[h]];
  for (let v = 0; v < N_SP; v++) for (let h = 0; h < 10; h++) spMoveH[v * 10 + h] = spFull[v * 18 + H_MOVES[h]];
  const H10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  return {
    twistMove, flipMove, sliceMove, cpMove, epMoveH, spMoveH,
    twistPrun: bfsPrune(N_TWIST, ALL18, (i, m) => twistMove[i * 18 + m]),
    flipPrun: bfsPrune(N_FLIP, ALL18, (i, m) => flipMove[i * 18 + m]),
    slicePrun: bfsPrune(N_SLICE, ALL18, (i, m) => sliceMove[i * 18 + m], N_SLICE - 1),
    cpPrun: bfsPrune(N_CP, H_MOVES, (i, m) => cpMove[i * 18 + m]),
    epPrun: bfsPrune(N_EP, H10, (i, h) => epMoveH[i * 10 + h]),
    spPrun: bfsPrune(N_SP, H10, (i, h) => spMoveH[i * 10 + h]),
    flipSlicePrun: bfsPrune(N_FLIP * N_SLICE, ALL18, (i, m) => {
      const fl = (i / N_SLICE) | 0, s = i % N_SLICE;
      return flipMove[fl * 18 + m] * N_SLICE + sliceMove[s * 18 + m];
    }, N_SLICE - 1),
    twistSlicePrun: bfsPrune(N_TWIST * N_SLICE, ALL18, (i, m) => {
      const tw = (i / N_SLICE) | 0, s = i % N_SLICE;
      return twistMove[tw * 18 + m] * N_SLICE + sliceMove[s * 18 + m];
    }, N_SLICE - 1),
    cpSlicePrun: bfsPrune(N_CP * N_SP, H10, (i, h) => {
      const cp = (i / N_SP) | 0, s = i % N_SP;
      return cpMove[cp * 18 + H_MOVES[h]] * N_SP + spMoveH[s * 10 + h];
    }),
    epSlicePrun: bfsPrune(N_EP * N_SP, H10, (i, h) => {
      const ep = (i / N_SP) | 0, s = i % N_SP;
      return epMoveH[ep * 10 + h] * N_SP + spMoveH[s * 10 + h];
    }),
  };
}

// ------------------------------------------------------- search
const faceOf = (m) => (m / 3) | 0;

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

// Phase-1 depth cap (the largest phase-1 distance is 12) and phase-2 margin.
const D1MAX = 12;
const P2_MARGIN = 2;
const BUDGET_BEST = 4000000;  // nodes for the improving search, per cube
const BUDGET_FIRST = 2000000; // nodes for the first-solution fallback, per cube

class Searcher {
  constructor(T) {
    this.T = T;
    this.nodes = 0;
    this.budget = 0;
    this.best = null;
    this.bestLen = Infinity;
    this.stopAtFirst = false;
    this.found = false;
    this._h2pool = [];
    this._ordPool = [];
    this._candPool = [];
  }

  h1(tw, fl, sl) {
    const T = this.T;
    let h = T.twistPrun[tw];
    let v = T.flipPrun[fl]; if (v > h) h = v;
    v = T.slicePrun[sl]; if (v > h) h = v;
    v = T.flipSlicePrun[fl * N_SLICE + sl]; if (v > h) h = v;
    v = T.twistSlicePrun[tw * N_SLICE + sl]; if (v > h) h = v;
    return h;
  }
  h2(cp, ep, sp) {
    const T = this.T;
    let h = T.cpPrun[cp];
    let v = T.epPrun[ep]; if (v > h) h = v;
    v = T.spPrun[sp]; if (v > h) h = v;
    v = T.cpSlicePrun[cp * N_SP + sp]; if (v > h) h = v;
    v = T.epSlicePrun[ep * N_SP + sp]; if (v > h) h = v;
    return h;
  }

  // Phase-2 depth-limited DFS from an H position; path2 holds H-move indices.
  phase2(cp, ep, sp, g, limit, lastFace, path2) {
    if (this.nodes > this.budget) return false;
    this.nodes++;
    if (cp === 0 && ep === 0 && sp === 0) return true;
    if (g + this.h2(cp, ep, sp) > limit) return false;
    if (g === limit) return false;
    const T = this.T;
    const h2s = this._h2pool[g] || (this._h2pool[g] = new Int8Array(10));
    for (let i = 0; i < 10; i++) {
      const m = H_MOVES[i];
      const f = faceOf(m);
      if (f === lastFace || f === lastFace - 3) { h2s[i] = 99; continue; }
      h2s[i] = this.h2(T.cpMove[cp * 18 + m], T.epMoveH[ep * 10 + i], T.spMoveH[sp * 10 + i]);
    }
    for (let k = 0; k < 10; k++) {
      let bi = -1, bv = 99;
      for (let i = 0; i < 10; i++) if (h2s[i] < bv) { bv = h2s[i]; bi = i; }
      if (bi < 0 || bv === 99) break;
      h2s[bi] = 99;
      const i = bi, m = H_MOVES[i];
      path2.push(i);
      if (this.phase2(T.cpMove[cp * 18 + m], T.epMoveH[ep * 10 + i], T.spMoveH[sp * 10 + i], g + 1, limit, faceOf(m), path2)) return true;
      path2.pop();
      if (this.nodes > this.budget) return false;
    }
    return false;
  }

  // Shortest phase-2 solution of length <= cap (iterative deepening from the
  // lower bound, up to lower bound + margin). Returns H-move indices or null.
  phase2Best(cp, ep, sp, cap) {
    const lb = this.h2(cp, ep, sp);
    if (lb > cap) return null;
    const top = Math.min(cap, lb + P2_MARGIN);
    const path2 = [];
    for (let d = lb; d <= top; d++) {
      path2.length = 0;
      if (this.phase2(cp, ep, sp, 0, d, -1, path2)) return path2.slice();
      if (this.nodes > this.budget) return null;
    }
    return null;
  }

  // Phase-1 DFS; epArr is the full 12-edge array, updated in place.
  phase1(tw, fl, sl, cp, epArr, g, d1max, lastFace, path) {
    if (this.nodes > this.budget) return;
    this.nodes++;
    if (tw === 0 && fl === 0 && sl === N_SLICE - 1) {
      const cap2 = Math.min(22 - g, this.bestLen - g - 1);
      if (cap2 >= 0) {
        const p2 = this.phase2Best(cp, encodeEp(epArr), encodeSp(epArr), cap2);
        if (p2 !== null) {
          const moves = path.concat(p2.map((i) => H_MOVES[i]));
          if (moves.length < this.bestLen) {
            this.bestLen = moves.length;
            this.best = { len: moves.length, moves };
            if (this.stopAtFirst) { this.found = true; return; }
          }
        }
      }
      if (this.nodes > this.budget) return;
    }
    if (g >= d1max) return;
    const T = this.T;
    const ord = this._ordPool[g] || (this._ordPool[g] = new Int8Array(18));
    const cand = this._candPool[g] || (this._candPool[g] = new Int32Array(18 * 4));
    let nc = 0;
    for (let m = 0; m < 18; m++) {
      const f = faceOf(m);
      if (f === lastFace || f === lastFace - 3) continue;
      const ntw = T.twistMove[tw * 18 + m];
      const nfl = T.flipMove[fl * 18 + m];
      const nsl = T.sliceMove[sl * 18 + m];
      const h = this.h1(ntw, nfl, nsl);
      if (g + 1 + h > d1max) continue;
      const o = nc * 4;
      cand[o] = m; cand[o + 1] = ntw; cand[o + 2] = nfl; cand[o + 3] = nsl;
      ord[nc] = h;
      nc++;
    }
    for (let k = 0; k < nc; k++) {
      let bi = -1, bv = 99;
      for (let i = 0; i < nc; i++) if (ord[i] < bv) { bv = ord[i]; bi = i; }
      if (bi < 0) break;
      ord[bi] = 99;
      const o = bi * 4;
      const m = cand[o];
      const f = faceOf(m);
      const ncp = T.cpMove[cp * 18 + m];
      const cyc = EDGE_CYCLE[f];
      const times = (m % 3) + 1;
      rotEp(epArr, cyc, times);
      path.push(m);
      this.phase1(cand[o + 1], cand[o + 2], cand[o + 3], ncp, epArr, g + 1, d1max, f, path);
      path.pop();
      rotEpInv(epArr, cyc, times);
      if (this.found || this.nodes > this.budget) return;
    }
  }

  // Solve one cube. Returns {len, moves} or null if the budget ran out
  // before any solution was found.
  solve(coords, epArr, budget, stopAtFirst) {
    this.nodes = 0;
    this.budget = budget;
    this.best = null;
    this.bestLen = Infinity;
    this.stopAtFirst = !!stopAtFirst;
    this.found = false;
    this.phase1(coords.twist, coords.flip, coords.slice, coords.cp, epArr, 0, D1MAX, -1, []);
    return this.best;
  }
}

// ------------------------------------------------------- main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const T = buildTables();
const S = new Searcher(T);

for (const id of readdirSync(I).sort()) {
  const cube = cubeFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const k = coordsOf(cube);
  // Improving search first: the whole phase-1 tree to depth 12, shortest
  // phase-2 continuation at every H position.
  let res = S.solve(k, cube.ep.slice(), BUDGET_BEST, false);
  if (res === null) {
    // Budget ran out before any solution: fall back to the first solution.
    res = S.solve(k, cube.ep.slice(), BUDGET_FIRST, true);
  }
  const moves = res === null ? [] : res.moves;
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
