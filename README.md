# agent-eval-gate

Deterministic record/replay gate harness for tool-calling agents: pass^k, flip detection, and per-language judge calibration.

**Status:** v0.1.0, pre-release. Not yet published to npm; no external users. Install from source (below). Source: https://github.com/mahan-fk/agent-eval-gate

`agent-eval-gate` is a CI gate harness for tool-calling agents. It replays recorded tool traffic under `k` independent seeds, judges every trial with rule-based checks, and refuses to certify a suite from a single green run: a task only passes pass^k when *all* `k` trials pass, verdict flips between identical replays fail the gate, and the judge itself must be calibrated per criterion *and per language* before its verdicts are allowed to count. It ships as a CLI (`run`, `gate`, `calibrate`, `report`) and as a small TypeScript library whose only runtime dependency is `commander`.

## The problem in two commands

Seven of eight tasks pass perfectly. One fails half its trials. A single-run eval prints `8/8` with probability ~0.5 and you ship it anyway (real output, `k=8`):

```bash
$ bun src/cli/index.ts run fixtures/suites/regressed --trials 8
suite fixtures/suites/regressed trials 8 baseSeed 1
task-01 en 8/8 1.0000
task-02 fa 8/8 1.0000
task-03 en 8/8 1.0000
task-04 en 8/8 1.0000
task-05 en 4/8 0.5000
task-06 fa 8/8 1.0000
task-07 en 8/8 1.0000
task-08 fa 8/8 1.0000
pass^k 0.8750
tasks 8
tokens 8752
cost 0.003782 USD
recorded 24144 ms

$ bun src/cli/index.ts gate /tmp/regressed8.json
FAIL: pass^k 0.8750 below minimum 1
FAIL: failing tasks: task-05 (4/8 trials)

$ echo $?
1
```

The gate names the task, the trial count, and the metric that failed. That is the entire point: convert "the eval passed" into an assertion with evidence.

## Installation

Install from source (Bun 1.3.14 or newer):

```bash
git clone https://github.com/mahan-fk/agent-eval-gate agent-eval-gate
cd agent-eval-gate
bun install
```

There are no runtime dependencies beyond `commander`; the harness never touches the network.

## Quick start

The stable suite (8 tasks: 5 English, 3 Persian) at `k=4`:

```bash
$ bun src/cli/index.ts run fixtures/suites/stable --trials 4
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
$ bun src/cli/index.ts run fixtures/suites/regressed --trials 4 --out /tmp/regressed4.json
...
task-05 en 2/4 0.5000
...
pass^k 0.8750

$ bun src/cli/index.ts gate /tmp/regressed4.json
FAIL: pass^k 0.8750 below minimum 1
FAIL: failing tasks: task-05 (2/4 trials)
```

The flip oracle. Neither shipped flaky run shows a flip on its own; only the pair does:

```bash
$ bun src/cli/index.ts gate fixtures/flaky/first-run.json --flaky-run fixtures/flaky/second-run.json
FAIL: flips: 1 over maximum 0
FAIL: flip: task task-01 seed 7 criterion tool-args: true then false
```

Judge calibration against the 96-row reference corpus (both output blocks, verbatim; the rational block is exact arithmetic, not a rounded decimal):

```bash
$ bun src/cli/index.ts calibrate fixtures/calibration/labels.jsonl
criterion language n agreement kappa verdict
final-text en 24 0.9583 0.9091 ALLOWED
final-text fa 24 0.9167 0.8222 ALLOWED
tool-args en 24 0.8333 0.6279 ALLOWED
tool-args fa 24 0.6667 0.3333 BLOCKED
final-text en agreements 23/24 kappa 10/11 ALLOWED
final-text fa agreements 22/24 kappa 37/45 ALLOWED
tool-args en agreements 20/24 kappa 27/43 ALLOWED
tool-args fa agreements 16/24 kappa 1/3 BLOCKED
```

The `tool-args fa` cell agrees on only 16/24 labels, which collapses kappa to exactly 1/3, below the 0.6 minimum, so that cell is `BLOCKED`. The Persian corpus is not decoration: `task-02` (Tehran weather) carries a Persian `final-text` check, `task-06` and `task-08` check Persian answers and structured output, and the calibration table splits every criterion by language precisely so an English-only calibration cannot quietly certify Persian behavior.

## Why one green run proves almost nothing

A green eval can be luck. If you run an agent once and it passes, you have learned almost nothing: a marginal agent that fails half its trials still shows `1/1` on a lucky sample, and a nondeterministic agent can look stable on any single run. This harness refuses to draw conclusions from single samples and applies two independent oracles before it will call a suite green:

1. **pass^k (coverage).** A task only counts as passing when *all* `k` seeded trials pass. A task that passes 2 of 4 trials fails the suite, even though its per-trial success rate looks respectable.
2. **Flips (stability).** A second run is compared trial-by-trial against the first. Any verdict that changed between runs (the same task and seed: `true` then `false`) is a flip, and the default policy tolerates zero.

Neither oracle subsumes the other. The `regressed` fixture keeps 7 of 8 tasks perfect but fails pass^k; the `flaky` fixture pair is the mirror image (each run alone looks fine, and only the comparison reveals the flip). A third oracle guards the judge itself: calibration compares judge verdicts against human reference labels per criterion and per language, as exact-rational Cohen's kappa, and blocks cells below the minimum kappa (0.6) or sample count (20).

### pass^k, precisely

pass^k is the probability that all `k` trials of a task pass, estimated as the fraction of tasks whose `k` seeded trials all passed. It is the strict end of a family: as `k` grows it approaches zero for any task with nonzero failure probability (a task with a true 0.75 per-trial rate has pass^3 of about 0.42, the example Anthropic's evals write-up uses). Contrast pass@k, the expected fraction of problems solvable within `k` attempts, with the unbiased estimator from Chen et al. 2021: a task solved once in eight attempts has pass@8 near 1 and pass^8 of exactly 0. Both are legitimate numbers; they answer different questions. Opportunity is pass@k. Reliability is pass^k. A merge gate wants the second.

What pass^k cannot conclude, stated plainly: with small `k` the estimator is noisy. A task with a true 0.9 per-trial rate still fails an all-8 gate with probability 1 − 0.9^8 ≈ 0.57, more often than not. Zero-tolerance is therefore a policy choice, not a theorem, and Anthropic's guidance is to fix flakiness at the source (isolate environments, remove shared state, break up correlated failures) before tightening gates. Likewise, kappa measures a judge's *stability against human labels*, not its correctness; a green calibration cell says the judge agrees with humans on that criterion and language, nothing more.

## What it does

```mermaid
flowchart LR
  S["suite directory<br/>(tasks + recorded tool scripts)"] --> R["runSuite<br/>k seeded replays per task"]
  R --> J["rule-based judge<br/>tool-args, tool-sequence,<br/>final-text, structured-output"]
  J --> O["SuiteResults JSON<br/>per-trial verdicts, usage, timings"]
  O --> G["gate<br/>pass^k, flips, budget assertions"]
  L["calibration labels<br/>(judge vs human)"] --> C["calibrate<br/>exact-rational kappa<br/>per criterion per language"]
  G --> X["exit 0 / 1"]
  C --> Y["ALLOWED / BLOCKED per cell"]
```

Everything is deterministic: replay seeds come from a djb2 hash of `(taskId, trialIndex, baseSeed)`, the judge is pure functions over the recorded script, and recorded time is summed from the script, never measured live. See [docs/architecture.md](docs/architecture.md) for the full data flow and [DECISIONS.md](DECISIONS.md) for why each trade-off was taken.

## Features

- **Deterministic record/replay** of tool traffic: only the model's nondeterminism is under test, not HTTP flakiness or environment drift.
- **pass^k gating** with named failure reasons reused verbatim by the CLI, the tests, and the gate (`FAIL: pass^k 0.8750 below minimum 1`).
- **Flip detection across identical replays**: `true` then `false` on the same task and seed is a harness defect, not model variance.
- **Budget assertions** on tokens, cost (integer micro-cents, exact arithmetic), and recorded time.
- **Per-language judge calibration**: exact-rational Cohen's kappa per (criterion, language) cell; the shipped corpus demonstrates an English-allowed, Persian-blocked judge.
- **Zero-tolerance default policy**, applied exactly as written; the evaluator never relaxes it.
- **241 tests across 8 files** (unit, spawned-CLI integration, fast-check adversarial), 98.67% functions / 98.17% lines coverage, and an 8-check release gate that runs the same two-suite acceptance through the real CLI that CI runs.

## CLI reference

```text
Usage: agent-eval-gate [options] [command]

Deterministic record/replay gate harness for tool-calling agents

Options:
  -V, --version                 output the version number
  -h, --help                    display help for command

Commands:
  run [options] <suiteDir>      replay a suite and optionally write results
  gate [options] <resultsJson>  gate a results file against the default policy
  calibrate <labelsJson>        compute judge calibration per criterion and
                                language
  report <resultsJson>          print a human readable report for a results file
  help [command]                display help for command
```

| Command | What it does | Exit codes |
| --- | --- | --- |
| `run <suiteDir> [--trials N] [--baseSeed N] [--out file]` | replay a suite, print the per-task table and totals, optionally write `SuiteResults` JSON | 0 clean, 2 input errors |
| `gate <resultsJson> [--flaky-run file]` | apply the zero-tolerance policy (pass^k, flips, budget) | 0 pass, 1 gate failure, 2 input errors |
| `calibrate <labelsJson>` | per criterion-language kappa table, decimal and exact-rational blocks, ALLOWED/BLOCKED verdicts | 0, 2 input errors |
| `report <resultsJson>` | human-readable per-task report | 0, 2 input errors |

Exit codes are load-bearing: 1 is reserved exclusively for gate failures; every input error (unreadable suite, invalid JSONL, bad options, unknown command) is 2, so CI never misreads a broken run as a red gate.

## Using as a library

There is no `src/index.ts` barrel; import from the module you need (a package surface is a publishing-time decision). The core is pure functions:

| Module | Exports |
| --- | --- |
| `src/core/replay.ts` | `runSuite`, `applyVariant`, `estimateTokens`, `costUsdFor`, `recordedMsFor`, `djb2`, `seedFor`, `variantIndexFor`, `PRICE_TABLE`, `TURN_OVERHEAD_MS` |
| `src/core/metrics.ts` | `passAtK`, `failingTasks`, `computeTotals`, `detectFlips`, `budgetBreaches`, `gateResults`, `taskTrials`, `inferTrials` |
| `src/core/calibration.ts` | `agreementStats`, `emitPolicy`, `rational`, `gcd`, `cellKey` |
| `src/adapters/judge.ts` | `judgeTrial`, `withNoise`, `createLiveLlmJudge` (unimplemented stub), `Judge` type |
| `src/adapters/suite-io.ts` | `loadTasks`, `parseTasks`, `validateTaskSpec`, `readResults`, `writeResults`, `validateSuiteResults`, `loadLabels`, `parseLabels` |
| `src/core/types.ts` | `TaskSpec`, `ToolScript`, `TrialResult`, `SuiteResults`, `Flip`, `GatePolicy`, `DEFAULT_GATE_POLICY`, `CalibrationPolicy`, `Rational`, `AgreementStats`, `Result<T>` and the rest of the shared contract |

```ts
import { passAtK, failingTasks, detectFlips } from './src/core/metrics';
import { agreementStats } from './src/core/calibration';

const p = passAtK(trialResults);              // fraction of tasks whose k trials all passed
const failures = failingTasks(trialResults, 4); // [{ taskId, passed, trials }]
const flips = detectFlips(firstRun, secondRun); // [{ taskId, seed, criterion, from, to }]
const cells = agreementStats(labels);           // per (criterion, language) agreement + kappa
```

Signatures and result shapes are in `src/core/types.ts`; the strict JSONL/JSON validation layer that loads every input lives in `src/adapters/suite-io.ts`.

## Comparison with existing approaches

| Tool | What it is (fairly) | Where this harness differs |
| --- | --- | --- |
| [evalshift](https://github.com/evalshift/evalshift-cli) | Python; captures agent traffic and re-runs models in CI, gating on score deltas (Cohen's d, Benjamini-Hochberg) | evalshift replays *live models* (network, cost, drift); this harness replays recorded tool traffic deterministically, and gates on pass^k, flips, and judge calibration, not score deltas |
| [Braintrust](https://docs.braintrust.dev/evaluate/run-in-ci) | hosted evals; CI gating via `fail_on_regression` against baselines | gating on baseline deltas needs a stable baseline; pass^k asks a different question (can this agent run the same task reliably k times) |
| [promptfoo](https://www.promptfoo.dev/docs/) | prompt/agent eval configs with assertions | no pass^k, verdict-flip detection, or per-language judge calibration in the docs opened |
| [DeepEval](https://deepeval.com/docs) | pytest-style LLM evals with metrics | same scope difference; deterministic replay of tool traffic is not its model |
| [OpenAI Evals](https://github.com/openai/evals) | framework for LLM benchmark evals | benchmark scoring, not merge gating of tool-calling agents |
| [LangSmith](https://docs.langchain.com/langsmith/evaluation-types) | unit-test-style CI evals on the platform | hosted-first; this is a local, offline CLI with the judge under test too |

An unscoped `agent-evals` package does not exist on npm (checked Dec 2026; the scoped namesakes are unrelated). **No tool combining deterministic tool replay with pass^k gating, flip detection across identical replays, and per-language exact-rational judge calibration was found in the tools opened (Dec 2026).** That is a hedged absence claim about the searches performed, not a claim of uniqueness.

## Testing strategy

Three layers, 241 tests across 8 files: unit (replay, metrics, calibration, judge, strict IO), integration (the real CLI spawned as a subprocess, asserting numeric exit codes and output lines end to end), and adversarial (fast-check properties over generated suites). Every failure mode recorded in [FAILURES.md](FAILURES.md) (a rational-arithmetic expectation typo, a misread of `withNoise`'s inputs, a wrong flaky-pair assumption, and four others) was caught by a check that already existed, which is the argument for the gate's design.

`bun run gate` runs eight checks and prints one `[PASS]`/`[FAIL]` line each: biome, strict types, `bun test` (floor 190), per-file coverage (>= 85% lines and functions, CLI exempted only because spawned tests exercise it through the process boundary), two-suite acceptance through the real CLI (stable gates green; regressed gates red naming task-05; calibrate shows the BLOCKED cell), an in-process calibration oracle against `fixtures/calibration/expected.json` (every cell within 1e-9), a byte-identical chart render, and a TODO/FIXME/XXX/PLACEHOLDER hygiene scan. CI (`.github/workflows/ci.yml`) runs the same pipeline on ubuntu-latest and macos-latest under Bun 1.3.14.

## Verified numbers

Everything below was measured in this repository on this machine (bun 1.3.14, Linux; outputs captured 2026-12-18); the fixtures are generated by `scripts/gen-fixtures.ts`, which re-derives and asserts every figure before writing a file.

| Quantity | Measured value |
| --- | --- |
| Stable suite, k=4 | 4376 tokens, 0.001891 USD, 12072 ms recorded, pass^k 1.0000 |
| Stable suite, k=8 | 8752 tokens, 0.003782 USD, 24144 ms recorded, pass^k 1.0000 |
| Regressed suite, k=4 | pass^k 0.8750, failing: task-05 (2/4 trials) |
| Regressed suite, k=8 | pass^k 0.8750, failing: task-05 (4/8 trials) |
| Calibration corpus | 96 rows, 4 cells; kappa 10/11, 37/45, 27/43, 1/3; tool-args fa BLOCKED |
| Tests | `Ran 241 tests ... 0 fail` (bun test) |
| Coverage | All files 98.67% funcs / 98.17% lines; every src file >= 89% lines, >= 92% funcs |
| Bench medians (BENCHMARKS.md run; medians are run- and machine-relative) | runSuite stable k=8 0.267 ms; regressed k=8 0.187 ms; detectFlips 0.056 ms; agreementStats+emitPolicy 0.032 ms; gateResults 0.014 ms |
| Release gate | `GATE PASSED — all checks green.` (8/8 checks) |

Token counts are size-based estimates (`floor(JSON bytes / 4)`), not tokenizer output; costs derive from those estimates with integer micro-cent arithmetic. Budget decisions at fine margins should not trust them to the token; see [LIMITATIONS.md](LIMITATIONS.md).

## Benchmark methodology

`bench/bench.ts` times five operations over the real fixtures (30 measured runs each after warmups, nearest-rank p95, medians committed via `bench/results/`). The harness re-runs bench and requires a byte-identical chart render (`bench/chart.ts`, zero-dependency SVG). Full method and environment: [BENCHMARKS.md](BENCHMARKS.md).

## What this does not do

- It does not drive a live agent. It replays recorded tool scripts; it cannot discover that a live agent would behave differently than its recording.
- It does not count real tokens. `floor(JSON bytes / 4)` is an estimate; real token counts will differ, more for Persian text where UTF-8 expands bytes per character.
- It does not judge open-ended quality. `final-text` is substring containment, `structured-output` is required-key presence, and the live LLM judge is an unimplemented stub.
- It does not prove a green suite is good. It proves the recorded behavior is reliable under replay and that the judge agrees with humans per language. Both are necessary, neither is sufficient.

## Limitations

Summarized; the full list with reasoning is [LIMITATIONS.md](LIMITATIONS.md):

- Replay, not live driving; recorded time is not wall-clock time.
- Token counts are size estimates; costs inherit the estimate.
- The judge is rule-based and `tool-args` is one-directional (dropped trailing calls still pass; `tool-sequence` catches those).
- The corpora are synthetic (8-task suites, 96-row calibration), generated to pin oracle values, not evidence about production traffic.
- Calibration is per criterion and language only; Bun-locked.

## Repo layout

```
src/core/types.ts        shared types, Result helpers, default gate policy
src/core/replay.ts       djb2/seedFor/variantIndex, token and cost estimation, runSuite
src/core/metrics.ts      pass^k, failing tasks, detectFlips, budget breaches, gateResults
src/core/calibration.ts  exact-rational Cohen's kappa, agreementStats, emitPolicy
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

## Contributing

Run the full gate before opening a PR; it must pass all eight checks:

```bash
bun install
bun run gate
```

Fixture changes go through `scripts/gen-fixtures.ts` so every figure is re-derived and asserted, never hand-edited. Design rationale lives in [DECISIONS.md](DECISIONS.md); known failure history in [FAILURES.md](FAILURES.md); the trust model in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) — see the LICENSE file. Copyright (c) 2026 Mahan.

## References

- Chen et al., *Evaluating Large Language Models Trained on Code* (2021) — pass@k and its unbiased estimator: <https://arxiv.org/abs/2107.03374>
- Anthropic, *Demystifying evals for AI agents* (Jan 2026) — pass^k semantics and the isolate-environments-first guidance for flakiness: <https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents>
- Cohen's kappa as an LLM-judge reliability measure (exact-rational arithmetic here is this repo's own choice): <https://arxiv.org/abs/2408.09235>
- Landscape: [evalshift](https://github.com/evalshift/evalshift-cli), [Braintrust CI gating](https://docs.braintrust.dev/evaluate/run-in-ci), [promptfoo](https://www.promptfoo.dev/docs/), [DeepEval](https://deepeval.com/docs), [OpenAI Evals](https://github.com/openai/evals), [LangSmith evaluation](https://docs.langchain.com/langsmith/evaluation-types)
- In-repo docs: [docs/architecture.md](docs/architecture.md), [DECISIONS.md](DECISIONS.md), [LIMITATIONS.md](LIMITATIONS.md), [FAILURES.md](FAILURES.md), [BENCHMARKS.md](BENCHMARKS.md), [SECURITY.md](SECURITY.md), [CHANGELOG.md](CHANGELOG.md)
