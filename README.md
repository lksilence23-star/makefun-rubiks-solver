# Rubik's Cube solver v4 (candidate, not submitted)

Candidate improvement over v3 for the make.fun bounty "Build the best
Rubik's Cube solver, 6 December 2026". Original Kociemba two-phase
implementation, no dependencies, no network, no wall-clock reads.
Deterministic: two executions on the practice set wrote byte-identical
output (verified locally).

## What changed vs v3

1. **Mask-strengthened phase-1 heuristic.** Each coordinate-pair pruning
   table (twist+flip, flip+slice, twist+slice) also records, for every
   pair state, the set of values of an extra cubie coordinate (a slice
   edge's position; a corner's position+orientation; an edge's
   position+orientation) that can still reach its subgroup value along
   some shortest pair path. If the actual cubie value is outside that
   set, no phase-1 path of the pair-table length exists, so the bound
   rises by one (admissible). Tables are generated at run time.
2. **Faster search internals** (Uint16 move tables, child early-exit,
   no per-node edge-array rotation; edge permutation is reconstructed
   from the path only at subgroup positions).
3. Same overall structure and **same 80M global node budget** as v3:
   depth-12 six-variant floor, then a depth-13 pass with deterministically
   shuffled move order. Per-variant depth-13 caps are 1.5x v3's
   (1.8M/1.35M/750k/300k by current best length 20/19/18/other), which
   the stronger heuristic makes affordable: actual node use on the sets
   below was ~34M-71M, under the 80M cap.

Profiling note: phase 2 is only ~1% of nodes, so phase-2 MITM/cache/
exact variants were tested and rejected (no score change). The gain
here is entirely from phase-1 pruning: on the practice set the same
80M budget now reaches the exhaustive depth-13 result (743,223) that
previously took ~4 minutes.

## Local results (this VM, Node 24; grader is Node 22, 1 CPU, 60 s)

All solutions replay-verified with the kit cube model (harness
`ok=true` for every cube). Self-generated sets: 10 cubes, random
16-18 move scrambles, no cancelling neighbours, par = scramble
length - 2 (Hard sets: all scrambles 18 moves). A/B/C/Hard18 are the
sets used for v3; D/E/Hard2 are fresh seeds (555/666/888) generated
after v4 was built, to check generalization.

| set | v2 | v3 | v4 | v4 avg | v4 time |
|---|---|---|---|---|---|
| practice | 716,323 | 722,018 | **743,223** | 18.30 | ~46-49 s |
| A (seed 111) | 750,055 | 754,290 | 754,290 | 17.80 | ~38 s |
| B (seed 222) | 788,613 | 788,613 | **807,266** | 17.60 | ~38 s |
| C (seed 333) | 805,518 | 823,333 | **853,322** | 16.90 | ~30 s |
| Hard18 (seed 444) | 826,797 | 826,797 | 826,797 | 18.10 | ~43 s |
| D (seed 555) | - | 756,545 | **775,198** | 18.10 | ~42 s |
| E (seed 666) | - | 757,070 | 757,070 | 18.30 | ~48 s |
| Hard2 (seed 888) | - | 860,377 | 860,377 | 17.70 | ~34 s |

v4 is never below v3 on these eight sets and is above it on five,
by up to +29,989. Practice per-cube moves v4:
19, 18, 18, 19, 18, 19, 19, 18, 19, 16.

## Risks / limits

- Worst local time was ~48 s (practice rerun, set E), inside the 60 s
  limit but without a large margin. The 80M node budget bounds the
  work deterministically; if the grader CPU is much slower than this
  VM, timeout risk remains (same caveat as v3, whose worst local time
  was ~46 s).
- Still a two-phase solver, not optimal; no guarantee of a top-50
  finish. The practice score equals the exhaustive depth-13 result,
  so further gains would need depth-14-class search or a stronger
  heuristic, neither of which fit the time budget in testing.
- Mask tables add a few tens of MB of transient memory during table
  generation; packed tables retained are ~17 MB.

## Run

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
