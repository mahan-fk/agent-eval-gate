# PROJECT_REVIEW.md — agent-eval-gate

Internal engineering review. All numbers were re-verified by executing the commands on 2026-12-18 (Bun 1.3.14, Linux); transcript at the end. The README is the public contract; this file is for the author and reviewers.

## 1. What the project is

A CI gate harness for tool-calling agents. It replays recorded tool traffic under `k` independent seeds, judges every trial with rule-based checks, and gates on three oracles: pass^k (all `k` trials must pass), flips (no verdict may change between two identical replays), and per-(criterion, language) judge calibration with exact-rational Cohen's kappa. v0.1.0, pre-release, no npm package, no external users. 5 commits, tag `v0.1.0`. LICENSE file was missing at audit time and is being added at packaging (MIT, per package metadata decision); the README's license section already says MIT.

The one-line framing: **one green eval run proves almost nothing.** The harness exists to make that sentence executable in CI.

## 2. Architecture

| Module | Responsibility |
| --- | --- |
| `src/core/replay.ts` | `runSuite`: seeded replays (djb2 over `(taskId, trialIndex, baseSeed)`), variant selection, token/cost estimation, recorded-time accounting |
| `src/core/metrics.ts` | `passAtK`, `failingTasks`, `detectFlips`, `budgetBreaches`, `gateResults` — the gate's arithmetic |
| `src/core/calibration.ts` | `agreementStats`, `emitPolicy`: Cohen's kappa per cell in **integer arithmetic**, reduced by gcd, exposed as exact rationals |
| `src/adapters/judge.ts` | the rule-based judge (4 check types), `withNoise` seeded flakiness, `createLiveLlmJudge` (documented, unimplemented stub) |
| `src/adapters/suite-io.ts` | strict JSONL/JSON validation for suites, results, and labels; every problem listed in one message |
| `src/cli/index.ts` | commander wiring; `exitOverride` maps help/version to 0, gate failures to 1, every input error to 2 |

Everything is deterministic: no live services, no wall-clock measurement, no unseeded randomness. The pipeline: suite → `runSuite` (k trials, judge per trial) → `SuiteResults` JSON → `gate` (pass^k + flips + budgets) and `calibrate` (labels → kappa table → ALLOWED/BLOCKED).

## 3. Core abstractions

- **`ToolScript`**: the recorded artifact — turns of tool calls with expected arguments. Replay re-executes nothing external; only verdict computation runs.
- **Seeded variant selection**: `variantIndexFor(seed, variantCount)` — a task with a `wrong-city` variant shows it on deterministic seeds only, which is how the regressed suite fails exactly half of task-05's trials at k=4 and 4/8 at k=8.
- **`withNoise(seed, mod)`**: models flakiness with a hash that can only turn passing verdicts into failures, never the reverse — noise can expose fragility but cannot manufacture confidence.
- **Exact-rational kappa**: floating-point kappa is brittle for cross-platform verification (`0.3333333333` vs `0.33333333333333`); the corpus ships cells like `27/43` and `1/3`, and the gate's golden oracle checks them to 1e-9.

## 4. Public API surface

No `src/index.ts` barrel (a package surface is a publishing-time decision). Public functions per module: `runSuite`, `applyVariant`, `estimateTokens`, `costUsdFor`, `recordedMsFor`, `djb2`, `seedFor`, `variantIndexFor`, `PRICE_TABLE`, `TURN_OVERHEAD_MS` (replay); `passAtK`, `failingTasks`, `computeTotals`, `detectFlips`, `budgetBreaches`, `gateResults`, `taskTrials`, `inferTrials` (metrics); `agreementStats`, `emitPolicy`, `rational`, `gcd`, `cellKey` (calibration); `judgeTrial`, `withNoise`, `createLiveLlmJudge`, `Judge` (judge); `loadTasks`, `parseTasks`, `validateTaskSpec`, `readResults`, `writeResults`, `validateSuiteResults`, `loadLabels`, `parseLabels` (suite-io). Shared contract in `src/core/types.ts` (`TaskSpec`, `ToolScript`, `TrialResult`, `SuiteResults`, `Flip`, `GatePolicy`, `DEFAULT_GATE_POLICY`, ...).

## 5. Dependencies and runtime

Runtime: `commander` 15.1.0 only. Dev: biome 2.6.11, typescript 7.0.2, fast-check 5.0.0, `@types/bun`. Bun-locked by design: `bun:test`, Bun's coverage output format, and Bun's script runner are load-bearing for the gate and CI (DECISIONS.md #1).

## 6. Execution workflow

`run <suiteDir> --trials k [--baseSeed n] [--out file]` replays and prints the per-task table + totals; `gate <resultsJson> [--flaky-run file]` applies the zero-tolerance policy; `calibrate <labelsJson>` prints the two-block kappa table; `report <resultsJson>` prints a per-task report. Exit codes are the CI contract: 0 clean, 1 exclusively gate failures, 2 every input error.

## 7. Key design decisions (full rationale in DECISIONS.md)

1. bun:test only — no second framework; the gate parses Bun's exact output instead of a neutral layer that could drift.
2. Size-based token estimates (`floor(JSON bytes / 4)`) and integer micro-cent costs — stable, deterministic, honestly labeled as estimates.
3. Rule-based judge with seeded noise — an LLM judge would make the evaluator itself nondeterministic, the exact failure mode the project exists to catch; the live judge stays a documented integration point.
4. Zero-tolerance gate — softer defaults become exceptions that get ignored; policy applied exactly as written, reasons reused verbatim by CLI, tests, and gate so drift is caught by string comparison.
5. Exact-rational kappa on a fixed 96-row corpus — golden oracle survives refactors; cells split by language so English calibration cannot certify Persian.
6. commander with `exitOverride` — exit codes become testable and enforced end to end by spawned-CLI integration tests.

## 8. Testing discipline

241 tests across 8 files: unit (replay, metrics, calibration, judge, strict IO), integration (the real CLI spawned as a subprocess, asserting numeric exit codes and exact output lines), adversarial (fast-check over generated suites). The release gate runs 8 checks (biome, tsc, test floor 190, per-file coverage >= 85% with the CLI exemption justified only by spawned tests, two-suite CLI acceptance, an in-process calibration oracle against `expected.json` at 1e-9, a byte-identical chart render, hygiene scan). CI runs the same on ubuntu + macos. Development history note: every recorded failure (FAILURES.md) was caught by an existing check, not by review — the strongest single fact in this repo's testing story.

## 9. Evidence inventory

| Claim | Measured | How | Environment | Deterministic | Synthetic / production |
| --- | --- | --- | --- | --- | --- |
| 241 tests, 0 fail, 1,434 expects | suite | `bun test`, 2026-12-18 | Bun 1.3.14, Linux | yes | n/a |
| Gate 8/8 green | release gate | `bun run gate`, 2026-12-18 | same | yes | n/a |
| Stable k=4: pass^k 1.0000, 4376 tokens, $0.001891, 12072 ms | suite replay | `run fixtures/suites/stable --trials 4`, 2026-12-18 | same | yes (seeded) | synthetic 8-task fixture suite |
| Stable k=8: 8752 tokens, $0.003782, 24144 ms | suite replay | `run ... --trials 8`, 2026-12-18 | same | yes | synthetic |
| Regressed k=4: pass^k 0.8750, task-05 2/4 | suite replay + gate | executed, exit 1 | same | yes | synthetic |
| Regressed k=8: pass^k 0.8750, task-05 4/8 | suite replay + gate | executed 2026-12-18, exit 1 (`FAIL: failing tasks: task-05 (4/8 trials)`) | same | yes | synthetic |
| Calibration cells: 10/11, 37/45, 27/43, 1/3; tool-args fa BLOCKED | kappa vs human labels | `calibrate`, 2026-12-18, 8-line two-block output | same | yes | synthetic 96-row corpus with hand-set joint counts |
| Coverage 98.67% funcs / 98.17% lines | coverage | `bun test --coverage` via gate | same | yes | n/a |
| Bench medians (runSuite 0.267 ms k=8, detectFlips 0.056 ms, ...) | op latency | bench/bench.ts, 30 runs | same | machine-relative | synthetic |

The 8-task suites and the calibration corpus are **synthetic fixtures generated to pin oracle values** — they demonstrate mechanics, not anything about real agents or production judges. Every public number in the README traces to this table.

## 10. Technical limitations (full list in LIMITATIONS.md)

Replay, not live driving; recorded time is not wall-clock time; token counts are size estimates; the judge is rule-based (substring containment, required-key presence); `tool-args` compares the executed prefix only; calibration is per criterion and language, nothing finer; the CLI's coverage is exempted (exercised via subprocess); Bun-locked.

## 11. Integration scenarios

- Pre-merge CI gate on agent changes (record once, gate every PR).
- Nightly k-run for drift detection on recorded suites.
- Judge calibration checks before trusting an LLM judge on a new language.
- Budget assertions to catch recorded-suite inflation (tokens/cost/recorded-time).

## 12. What a reviewer should challenge (and where the answer lives)

- "Zero tolerance with k=4 is statistically noisy." — agreed and documented (README, pass^k section: a 0.9-per-trial task fails all-8 gates 57% of the time); the policy is a choice, and Anthropic's guidance (isolate environments first) is cited.
- "A rule-based judge is not a real judge." — correct scope: it judges recorded behavior deterministically; the LLM judge is the documented extension point, and calibration is what makes any judge trustworthy per language.
- "Kappa 1/3 BLOCKED — is the corpus rigged?" — the joint counts are hand-set to make the rationals clean and the failure legible; it demonstrates the gate's behavior, not a claim about real judges.
- "Token estimates are not tokens." — stated everywhere a token figure appears; costs are exact arithmetic over the estimate.
- "What went wrong during development?" — FAILURES.md: four wrong tests found by the suite itself (including a test that asserted the wrong gate outcome for the flaky pair), fast-check 5's missing default export, a tsconfig pointing at `tests/` while the suite lived in `test/`.

## 13. Verification transcript (2026-12-18)

```text
$ bun test
 241 pass / 0 fail / 1434 expect() calls / Ran 241 tests across 8 files.

$ bun run gate
GATE PASSED — all checks green.   (8/8, incl. two-suite CLI acceptance and the calibration oracle)

$ bun src/cli/index.ts run fixtures/suites/regressed --trials 8
task-05 en 4/8 0.5000 ... pass^k 0.8750  (tokens 8752, cost 0.003782 USD, recorded 24144 ms)

$ bun src/cli/index.ts gate /tmp/regressed8.json
FAIL: pass^k 0.8750 below minimum 1 / FAIL: failing tasks: task-05 (4/8 trials)  → exit 1

$ bun src/cli/index.ts calibrate fixtures/calibration/labels.jsonl
(final-block rational lines: tool-args en 20/24 kappa 27/43 ALLOWED; fa 16/24 kappa 1/3 BLOCKED)
```
