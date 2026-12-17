# Architecture

`agent-eval-gate` is a layered, single-package harness. Every layer is deterministic, and the only moving part that could introduce nondeterminism (the judge) is either pure or seeded.

## Layer map

```
TaskSpec JSONL ──loadTasks──> suite-io validation
                                   │
                                   v
    replay.ts: seedFor(task, trial, baseSeed) -> seed
               variantIndexFor(seed, variants) -> script
               runSuite -> TrialResult[] + totals
                                   │
             ┌─────────────────────┼──────────────────────┐
             v                     v                      v
    metrics.ts              calibration.ts          cli/index.ts
    pass^k, failingTasks    agreementStats         run / gate /
    detectFlips             exact kappa             calibrate / report
    budgetBreaches          emitPolicy
    gateResults                    │
             └──────────> scripts/gate.ts (8 release checks)
```

## Determinism chain

The core of the harness is a short chain of integer arithmetic, deliberately free of clocks, randomness or iteration-order dependence:

1. `djb2(taskId)` hashes the task id to a uint32.
2. `seedFor(taskId, trialIndex, baseSeed) = (djb2(taskId) + trialIndex * 1000003 + baseSeed) mod 2^31`. The trial stride guarantees distinct trials map to distinct seeds far more often than chance.
3. `variantIndexFor(seed, variantCount) = seed mod (variantCount + 1)` picks the base script (index 0) or one variant, so a task with a `wrong-city` variant fails deterministically on the trials whose seeds land on that index.
4. `runSuite` judges every (task, trial) pair, so two invocations with the same inputs produce byte-identical JSON — the property the adversarial tests hammer with fast-check.

Token and cost accounting is equally exact: input/output token estimates are `floor(JSON bytes / 4)` with a minimum of 1, and cost uses integer micro-cents (`input * 15 + output * 60` at the 0.15/0.60 per-million price table) so totals never accumulate floating point drift. The stable suite's recorded totals (4376 tokens, 0.001891 USD, 12072 ms at k=4) are asserted by the fixture generator, not copied by hand.

## Judge

`judgeTrial` is a pure function of the (variant-applied) script. Four check types cover the observable behavior of a tool-calling agent:

- `tool-args`: deep-compares names and argument objects of the executed prefix against the expected calls. One-directional by design — a dropped trailing call still passes — because trailing drops are the job of:
- `tool-sequence`: exact match of the executed tool name list, which catches both drops and additions.
- `final-text`: substring containment, which is enough for bilingual answers (the Persian needle `تهران` matches only Persian text).
- `structured-output`: parses the recorded structured output and requires every key of the shape to be defined.

A repeated criterion is sticky-false: once a check of a type fails, later checks of the same type cannot flip it back. `withNoise(seed, mod)` wraps the judge with hash-seeded noise that can only downgrade passing verdicts, which is how the harness models a flaky judge without ever manufacturing false confidence. `createLiveLlmJudge` documents the integration point for a real LLM judge; it reads `AGENT_EVAL_GATE_LLM_KEY` only when constructed and never networks in this harness.

## Gate

`gateResults` applies the policy exactly as written, defaulting to zero tolerance: pass^k must be 1, zero flips, zero budget breaches, and any failing task is itself a reason. Reasons are plain strings (`pass^k 0.8750 below minimum 1`, `failing tasks: task-05 (2/4 trials)`, `flip: task task-01 seed 7 criterion tool-args: true then false`) so CLI output, gate checks and tests all assert the same text. With `--flaky-run`, flips are computed by `detectFlips` between the two runs, keyed by `taskId|seed` and comparing the union of criteria.

## Calibration

`agreementStats` groups labels into (criterion, language) cells and computes Cohen's kappa per cell in exact integer arithmetic, reduced by gcd and exposed as both a rational (`27/43`) and a decimal. Degenerate marginals (denominator zero) are credited kappa 1 only on perfect agreement, 0 otherwise — a NaN-free guarantee the adversarial suite tests directly. `emitPolicy` turns each cell into ALLOWED or BLOCKED per the default calibration policy (minKappa 0.6, minSamples 20).

## CLI and release gate

The commander CLI remaps exit codes with `exitOverride`: 0 clean (including `--help`/`--version`), 1 gate failure, 2 any input error. `scripts/gate.ts` is self-contained (`node:child_process` spawnSync + `node:fs`) and runs eight checks — lint, types, tests, coverage, real-CLI two-suite acceptance, an in-process calibration oracle against `expected.json`, a byte-identical chart render, and marker hygiene — before CI (ubuntu and macOS, Bun 1.3.14) repeats the pipeline on both platforms.

## Fixtures as executable specifications

`scripts/gen-fixtures.ts` does not just write files; it derives every number from the same modules under test, balancing prompts and final texts onto exact token totals, asserting the pass^k outcomes of both suites at k=4 and k=8, the four kappa rationals, and the flip line, before any file is written. The fixtures therefore cannot silently disagree with the code that consumes them.
