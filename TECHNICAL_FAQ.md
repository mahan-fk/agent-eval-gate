# TECHNICAL_FAQ.md — agent-eval-gate

Anticipated technical questions, answered from the implementation. Interview-grade: every answer names where the claim lives.

## Why record/replay instead of running the live agent in CI?

Because a gate must fail for the same reason every time it is run. Live runs couple the verdict to HTTP flakiness, provider drift, and environment state; the only nondeterminism you actually want to measure is the model's. Replay isolates it: same seeds, same scripts, same verdicts. Anthropic's evals write-up (Jan 2026) makes the same point from the other side — they document a correlated-failure case where Claude read the git history of earlier trials, so trials sharing state fail together and no amount of re-running uncovers it. Environment isolation comes first; gating comes after.

## What does pass^k actually estimate, and how noisy is it?

The probability that all `k` seeded trials of a task pass, estimated as the fraction of tasks whose `k` trials all passed. It is strictly harsher than pass@k (Chen et al. 2021): a task solved once in eight attempts has pass@8 near 1 and pass^8 of exactly 0. Opportunity versus reliability. And it is noisy at small k: a task with a true 0.9 per-trial rate still fails an all-8 gate with probability 1 − 0.9^8 ≈ 0.57. Zero tolerance is therefore a policy choice, documented as one, not a statistical claim.

## How is flip detection different from just watching the variance?

A flip is the *same task and the same seed* producing `true` in one run and `false` in another. Model variance changes which trials fail; a flip means the harness itself is nondeterministic (or the recording leaks state). The shipped flaky pair demonstrates the distinction: each run alone looks fine, and only the trial-by-trial comparison surfaces `task-01 seed 7 tool-args: true then false`.

## Why exact-rational Cohen's kappa instead of a float?

Cross-platform verification. `0.3333333333` and `0.33333333333333` differ below any tolerance you would have to pick, and CI runs ubuntu and macos. Kappa is computed in integers, reduced by gcd, exposed as `27/43` and `1/3`, and the gate checks the golden oracle to 1e-9. The decimal block in the CLI output is for humans; the rational block is the contract.

## Why split calibration by language?

Because the shipped corpus proves the failure it guards against: the judge agrees with humans on English tool-args at kappa 27/43 (ALLOWED) and on Persian tool-args at exactly 1/3 (BLOCKED), same judge, same criterion. A judge calibrated in English is not thereby calibrated in Persian. Cells are (criterion, language) pairs with a minimum sample count (default 20; the corpus has 24 per cell), so a weak cell cannot quietly certify anything.

## What does a green gate prove — and what does it not?

It proves: the recorded behavior is reliable under seeded replay (pass^k), stable across identical replays (no flips), within budget, and judged by something that agrees with humans per criterion and language. It does not prove: that the live agent will behave like its recording, that the tasks are good tasks, or that the judge is correct (kappa measures agreement with human labels, not truth). Both halves are stated in the README because overstating a gate is how teams stop trusting gates.

## How are tokens and cost computed?

`floor(JSON bytes / 4)` over the exact serialized trial inputs and outputs, and integer micro-cents (`input * 15 + output * 60` over 10^8) at the 0.15/0.60-per-million price table, so 4376 tokens cost exactly 0.001891 USD. It is a size-based estimate, not a tokenizer: real counts differ, more for Persian text where UTF-8 expands bytes per character. Every doc that mentions tokens says so.

## What is `recordedMs`? Is it how long the run took?

No. It is the sum of the recorded per-turn durations plus a fixed 15 ms per-turn overhead — what the recording claims, measured in the recording. Budget breaches flag inflated recordings, not slow machines. Wall-clock timing of the replay itself is deliberately not a budget (it would make the gate machine-dependent).

## How would I plug in an LLM judge?

`createLiveLlmJudge()` is the documented integration point — currently a stub that returns an error rather than pretending. If you implement it: keep it behind the same `Judge` signature, then re-run the calibration corpus per language before trusting any verdict, because an LLM judge reintroduces exactly the nondeterminism this harness gates on (your judge's flips become your suite's flips).

## Why does `tool-args` only compare the executed prefix?

Because only the executed prefix is compared against the expected arguments; a dropped trailing call still passes `tool-args`. That is why `tool-sequence` exists as a separate criterion — it catches the drop by name sequence. A `tool-args`-only suite can under-report truncated behavior; the limitation is documented rather than papered over by inventing data for calls that never ran.

## What happens on malformed input?

`src/adapters/suite-io.ts` validates strictly and lists every problem in one message (line, field, reason) instead of failing on the first; unknown commands, bad options, unreadable files all exit 2. Exit 1 is reserved exclusively for gate failures, so CI can distinguish "your agent failed the gate" from "your input was wrong". The mapping is enforced by spawned-CLI integration tests that assert the numeric codes.

## What went wrong during development?

FAILURES.md records it, and the list is the best interview material in the repo: a rational-arithmetic test that expected `rational(6, 8)` to be `3/2` (it is `3/4`); a test that varied the wrong seed parameter of `withNoise`; a deep-equality expectation that ignored key count; and a test asserting the second flaky run gates green (it exits 1 — it shows no *flips*, which is the actual guarantee). Plus fast-check 5 having no default export, a tsconfig pointing at `tests/` while the suite lived in `test/`, and biome flagging the fixture generator itself. Every one was caught by a check that already existed.

## Is this portable to Node?

No, and that is deliberate. `bun:test`, Bun's coverage output, and Bun's script runner are load-bearing for the gate (it parses Bun's exact output format). Portability was traded for a zero-config, hermetic gate; the trade-off is recorded as a limitation.

## What is the honest one-sentence pitch?

"A green eval run is a sample of one; this harness refuses to let a sample of one merge your code."
