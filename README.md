# Rubik's Cube solver

Entry for the make.fun bounty "Build the best Rubik's Cube solver,
6 December 2026" — an original implementation of Kociemba's two-phase
algorithm, written from scratch (no copied solver code, no dependencies,
no network).

## Method

- **Phase 1** reaches the subgroup H (corners and edges oriented, UD-slice
  edges in the slice) with any of the 18 moves, guided by pruning tables:
  corner orientation (2187), edge orientation (2048), slice position (495),
  plus the combined flip+slice (1,013,760) and twist+slice (1,082,565)
  tables.
- **Phase 2** solves from H with the 10 H-moves (U, D any power; R, L, F, B
  half turns only), guided by corner permutation (40320), UD-edge
  permutation (40320), slice-edge permutation (24), plus the combined
  corner+slice and edge+slice tables (967,680 each).
- For every cube the search explores the whole phase-1 tree to depth 12
  (the largest phase-1 distance) and, at every H position, the shortest
  phase-2 continuation, so it returns the shortest two-phase solution it
  can find — typically 18–21 moves on the 16–18-move scrambles this
  competition draws, against the house baseline's 20–22.
- All tables are generated at run time by breadth-first search; nothing is
  shipped and nothing is read from outside the repository.
- The search is driven by fixed **node budgets** (4,000,000 nodes per cube
  for the improving search, 2,000,000 for the first-solution fallback),
  never by the wall clock, and uses no randomness — two executions write
  byte-identical output.

## Run

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` is plain JavaScript in a `.ts` file (erasable syntax only), so it
runs as-is on Node 22 (`node main.ts`), which the grader uses. It reads
`<input>/<id>/cube.txt` for every instance id and writes
`<output>/<id>/solution.txt` (moves separated by spaces).

## Score (local, practice set)

| | score | avg moves |
|---|---|---|
| house baseline two-phase 1.0.0 | 585,405 | 21.8 |
| this solver | **663,744** | 20.0 |

Per-cube practice results: i001 20 moves, i002 20, i003 20, i004 21,
i005 19, i006 20, i007 21, i008 18, i009 19, i010 20 (par 14–16).

Runtime on one CPU is about 12 s for a 10-cube set (table generation
~2.6 s included), well inside the 60 s budget.

## Known limits

- This is a two-phase solver, not an optimal solver: solutions are
  18–21 moves while the optimal is typically 14–17, so it leaves
  roughly 100–150 points per cube on the table against a true optimal
  solver. An IDA* optimal search was tried and ruled out: with the
  pattern databases that fit in the run-time budget the heuristic at the
  root is only 5–6, so IDA* needs well over 200M nodes at depth 15,
  while the 88M-state corner pattern database that would make it work
  takes ~59 s to generate at run time — too slow for the 60 s budget.
- If a cube's phase-1 tree ever exceeded the 4M-node budget, the solver
  falls back to the first solution found (20–22 moves), and to an empty
  (valid, 0-point) answer only if no solution was found at all.
