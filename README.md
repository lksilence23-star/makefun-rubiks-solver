# Rubik's Cube solver

Entry for the make.fun bounty "Build the best Rubik's Cube solver,
6 December 2026" — an original implementation of Kociemba's two-phase
algorithm, written from scratch (no copied solver code, no dependencies,
no network).

## Method

- The two-phase search runs on **six variants** of every cube: the three
  choices of phase-1 axis (the UD, FB and RL subgroups, reached by
  conjugating the cube by a whole-cube rotation) for the cube and for
  its inverse. The shortest solution over the six variants wins.
- **Phase 1** reaches the subgroup H (corners and edges oriented, slice
  edges in the slice) with any of the 18 moves, exploring the whole
  phase-1 tree to depth 12, pruned by the combined flip+slice
  (1,013,760), twist+slice (1,082,565) and twist+flip (4,478,976)
  tables and by the best solution found so far, which is shared across
  variants. A quick first-solution pass over all six variants sets that
  bound before the improving pass, which visits variants in order of
  their first-solution length.
- **Phase 2** solves from H with the 10 H-moves (U, D any power; R, L, F,
  B half turns only), taking the shortest continuation within a margin
  of 2 of its lower bound, pruned by the combined corner+slice and
  edge+slice tables (967,680 each).
- All tables are generated at run time by breadth-first search; nothing
  is shipped and nothing is read from outside the repository.
- The search is driven by fixed **node budgets** (300,000 nodes per
  variant for the first-solution pass; 2,500,000 per variant and
  9,000,000 per cube for the improving pass), never by the wall clock,
  and uses no randomness — two executions write byte-identical output.
  On the sets below the budgets never bind: every variant's phase-1
  tree is exhausted, so the result is the two-phase optimum over the
  six variants.

## Run

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` is plain JavaScript in a `.ts` file (erasable syntax only), so
it runs as-is on Node 22 (`node main.ts`), which the grader uses. It
reads `<input>/<id>/cube.txt` for every instance id and writes
`<output>/<id>/solution.txt` (moves separated by spaces).

## Score (local)

Practice set (par 14–16):

| | score | avg moves |
|---|---|---|
| house baseline two-phase 1.0.0 | 585,405 | 21.8 |
| previous version (UD axis only) | 663,744 | 19.8 |
| this solver (6 variants) | **716,323** | **18.8** |

Per-cube practice results: i001 19 moves, i002 20, i003 19, i004 19,
i005 19, i006 19, i007 20, i008 18, i009 19, i010 16.

Three self-generated sets of 10 cubes (random 16–18-move scrambles, no
cancelling neighbours, scored against par = scramble length − 2):

| set | previous | this solver | avg moves |
|---|---|---|---|
| A | 755,014 | **851,017** | 16.8 |
| B | 705,973 | **772,726** | 17.8 |
| C | 653,380 | **745,386** | 18.0 |

Every solution was verified by replaying it on its cube. Runtime on
one CPU is about 20 s for the practice set and 23–26 s for the
self-generated sets (table generation ~2 s included), inside the 60 s
budget with the node caps bounding the worst case.

## Known limits

- This is a two-phase solver, not an optimal solver: it returns the
  shortest two-phase solution over the three axes and the inverse
  cube, but the true optimum is typically 1–3 moves shorter. An IDA*
  optimal search with corner (88M-state) and 6-edge (43M-state)
  pattern databases was prototyped and ruled out: generating those
  tables at run time takes far longer than the budget allows, and
  even with them the IDA* tree at depth 18 did not finish within
  30M nodes on a practice cube.
