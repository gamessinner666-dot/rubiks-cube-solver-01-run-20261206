# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/gamessinner666-dot/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/gamessinner666-dot/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A deterministic two-phase (Kociemba) Rubik's Cube solver in a single Node 22 TypeScript file, entered in make.fun's *Build the best Rubik's Cube solver* bounty.

## How it works

`main.ts` answers every instance of a set in one run:

1. **Cubie model** - the entry reads each `cube.txt` facelet string into corner/edge permutations and orientations, using the same cubie conventions as the kit's shared model.
2. **Coordinates and pruning tables** - phase-1 coordinates (corner twist, edge flip, slice) and phase-2 coordinates (corner permutation, UD-edge permutation, slice-edge permutation) are indexed with move tables, and two combined pruning tables per phase are built by breadth-first search at startup (a few MB, well inside the sandbox's memory).
3. **Two-phase search** - an IDA* phase-1 search enumerates solutions of the first phase into the G1 subgroup by increasing depth, and each one is finished by an optimal phase-2 IDA* under the current best bound.
4. **Node budget** - the search effort per cube is capped by a fixed node count, never by the clock, so two executions on the same set write identical answers.

Answers are written to `/output/<id>/solution.txt` in the half-turn metric notation the checker replays.
