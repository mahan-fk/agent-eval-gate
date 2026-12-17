# agent-eval-gate

A deterministic record/replay gate harness for tool-calling agents, with a bilingual (English/Persian) judge calibration corpus and a zero-tolerance release gate.

## Why this exists

A green eval can be luck. If you run an agent once and it passes, you have learned almost nothing: a marginal agent that fails half of its trials still shows `1/1` on a lucky sample, and a nondeterministic agent can look stable on any single run. `agent-eval-gate` refuses to draw conclusions from single samples. It replays recorded tool scripts under `k` independent seeds, judges every trial with rule-based checks, and applies two independent oracles before it will say a suite is green:

1. **pass^k (coverage):** a task only counts as passing when *all* `k` seeded trials pass. A task that passes 2 of 4 trials fails the suite, even though its per-trial success rate looks respectable.
2. **Flips (stability):** a second run is compared trial-by-trial against the first. Any verdict that changed between runs — `true` then `false` on the same task and seed — is reported as a flip, and the default policy tolerates zero.

Neither oracle subsumes the other. The shipped `regressed` fixture keeps 7 of 8 tasks perfect but shows `task-05` passing only 2/4 trials, so pass^k drops to 0.875 while no flip exists anywhere. The shipped `flaky` fixture pair is the mirror image: each run alone looks fine, and only comparing the two reveals `task task-01 seed 7 criterion tool-args: true then false`. The gate needs both signals to pass.

A third oracle guards the judge itself. The `calibrate` command compares judge verdicts against human reference labels per criterion *and per language*, computing Cohen's kappa as an exact rational per cell. A cell below the minimum kappa (0.6) or sample count (20) is `BLOCKED`, so a judge that only agrees with humans on English tasks cannot quietly certify Persian ones.

## Install

Requirements: Bun 1.3.14 or newer.

```bash
git clone <this repo> && cd agent-eval-gate
bun install
```

There are no runtime dependencies beyond `commander`; the harness itself never touches the network.

## Quickstart

Run the stable suite (8 tasks: 5 `en`, 3 `fa`) at 4 trials per task:

```bash
bun run src/cli/index.ts run fixtures/suites/stable --trials 4
```

```
suite fixtures/suites/stable trials 4 baseSeed 1
task-01 en 4/4 1.0000
task-02 fa 4/4 1.0000
task-03 en 4/4 1.0000
task-04 en 4/4 1.0000
task-05 en 4/4 1.0000
task-06 fa 4/4 1.0000
task-07 en 4/4 1.0000
task-08 fa 4/4 1.0000
pass^k 1.0000
tasks 8
tokens 4376
cost 0.001891 USD
recorded 12072 ms
```

The `regressed` suite is the same eight tasks with one change: `task-05` gains a `wrong-city` variant (its final text says Lyon instead of Paris). Gating its results exits 1:

```bash
bun run src/cli/index.ts run fixtures/suites/regressed --trials 4 --out /tmp/regressed4.json
bun run src/cli/index.ts gate /tmp/regressed4.json
```

```
FAIL: pass^k 0.8750 below minimum 1
FAIL: failing tasks: task-05 (2/4 trials)
```

Now the flip oracle. Neither shipped flaky run shows a flip on its own; only the pair does:

```bash
bun run src/cli/index.ts gate fixtures/flaky/first-run.json --flaky-run fixtures/flaky/second-run.json
```

```
FAIL: flips: 1 over maximum 0
FAIL: flip: task task-01 seed 7 criterion tool-args: true then false
```

Finally, judge calibration against the 96-row reference corpus (24 rows per criterion-language cell):

```bash
bun run src/cli/index.ts calibrate fixtures/calibration/labels.jsonl
```

```
criterion language n agreement kappa verdict
final-text en 24 0.9583 0.9091 ALLOWED
final-text fa 24 0.9167 0.8222 ALLOWED
tool-args en 24 0.8333 0.6279 ALLOWED
tool-args fa 24 0.6667 0.3333 BLOCKED
```

The `tool-args fa` cell agrees on only 16/24 labels, which collapses kappa to exactly 1/3 — below the 0.6 minimum — so that cell is `BLOCKED`. The Persian corpus is not decoration: `task-02` (Tehran weather) carries a Persian `final-text` check (`تهران`), `task-06` and `task-08` check Persian answers and structured output, and the calibration table splits every criterion by language precisely so an English-only calibration cannot vouch for Persian behavior.

## Commands

| Command | What it does | Exit codes |
| --- | --- | --- |
| `run <suiteDir> [--trials N] [--baseSeed N] [--out file]` | replay a suite, print per-task table and totals, optionally write `SuiteResults` JSON | 0 clean, 2 input errors |
| `gate <resultsJson> [--flaky-run file]` | apply the zero-tolerance policy (pass^k, flips, budget) | 0 pass, 1 gate failure, 2 input errors |
| `calibrate <labelsJson>` | per criterion-language kappa table and ALLOWED/BLOCKED verdicts | 0, 2 input errors |
| `report <resultsJson>` | human-readable per-task report | 0, 2 input errors |

## Repo layout

```
src/core/types.ts        shared types, Result helpers, default gate policy
src/core/replay.ts       djb2/seedFor/variantIndex, token and cost estimation, runSuite
src/core/metrics.ts      pass^k, failing tasks, detectFlips, budget breaches, gateResults
src/core/calibration.ts exact-rational Cohen's kappa, agreementStats, emitPolicy
src/adapters/judge.ts    rule-based judge (4 check types), seeded noise, live-LLM stub
src/adapters/suite-io.ts strict JSONL/JSON validation for suites, results and labels
src/cli/index.ts         commander CLI (run/gate/calibrate/report)
scripts/gen-fixtures.ts  self-verifying fixture generator
scripts/gate.ts          8-check release gate
bench/bench.ts           30-run microbenchmark (median + nearest-rank p95)
bench/chart.ts           zero-dependency deterministic SVG (throughput.svg)
fixtures/                suites/stable, suites/regressed, flaky pair, calibration corpus
test/                    unit, integration (spawned CLI) and adversarial (fast-check) suites
```

## Scripts

| Script | Command | What it does |
| --- | --- | --- |
| test | `bun test` | all 241 tests (unit + integration + adversarial) |
| lint | `bun run lint` | biome check |
| format | `bun run format` | biome check --write |
| typecheck | `bun run typecheck` | tsc --noEmit (strict) |
| gate | `bun run gate` | 8-check release gate, prints [PASS]/[FAIL] per check |
| bench | `bun run bench` | writes bench/results/results.json and results.csv |
| chart | `bun run chart` | writes bench/results/throughput.svg |

## Verified numbers

Everything below was measured in this repository on this machine (see BENCHMARKS.md for method and environment); the fixtures are generated by `scripts/gen-fixtures.ts`, which re-derives and asserts every figure before writing a file.

| Quantity | Measured value |
| --- | --- |
| Stable suite, k=4 | 4376 tokens, 0.001891 USD, 12072 ms recorded, pass^k 1.0000 |
| Stable suite, k=8 | 8752 tokens, 24144 ms, pass^k 1.0000 |
| Regressed suite, k=4 | pass^k 0.8750, failing: task-05 (2/4 trials) |
| Regressed suite, k=8 | pass^k 0.8750, task-05 4/8 trials |
| Calibration corpus | 96 rows, 4 cells; kappa 10/11, 37/45, 27/43, 1/3; tool-args fa BLOCKED |
| Tests | `Ran 241 tests ... 0 fail` (bun test) |
| Coverage | All files 98.67% funcs / 98.17% lines; every src file >= 89% lines, >= 92% funcs |
| Coverage honesty | `src/cli/index.ts` is absent from the in-process table; it is exercised by spawned-CLI integration tests (spawnSync) |
| Bench medians | runSuite stable k=8 0.267 ms; regressed k=8 0.187 ms; detectFlips 0.056 ms; agreementStats+emitPolicy 0.032 ms; gateResults 0.014 ms |
| Release gate | `GATE PASSED — all checks green.` (8/8 checks) |

The per-file coverage table from `bun test --coverage`:

```
File                      | % Funcs | % Lines |
 src/adapters/judge.ts    |  100.00 |  100.00 |
 src/adapters/suite-io.ts |   92.00 |   89.02 |
 src/core/calibration.ts  |  100.00 |  100.00 |
 src/core/metrics.ts      |  100.00 |  100.00 |
 src/core/replay.ts       |  100.00 |  100.00 |
 src/core/types.ts        |  100.00 |  100.00 |
```

## How the gate enforces all of this

`bun run gate` runs eight checks and prints one `[PASS]`/`[FAIL]` line each: biome, tsc, `bun test` (>= 190 tests, 0 fail), per-file coverage (>= 85% lines and funcs, with the CLI exemption justified only by spawned tests), two-suite acceptance through the real CLI (stable gates green, regressed gates red naming task-05, calibrate shows the BLOCKED cell), an in-process calibration oracle against `fixtures/calibration/expected.json` (every cell within 1e-9), a byte-identical chart render, and a TODO/FIXME/XXX/PLACEHOLDER hygiene scan. CI (`.github/workflows/ci.yml`) runs the same pipeline on ubuntu-latest and macos-latest under Bun 1.3.14.

## What this is not

This harness replays recorded scripts; it does not drive a live agent, and its token counts are size-based estimates (JSON bytes / 4), not a tokenizer output. See LIMITATIONS.md for the full list and DECISIONS.md for why each trade-off was taken.
