# Decisions

Six decisions shape this harness. Each was taken for reproducibility over convenience.

## 1. bun:test as the only test framework

`bun:test` is built into the runtime the project already requires, has zero additional dependencies, and runs the 241-test suite in about 1.3 s. Jest or Vitest would add lockfile surface, config files and CI time for no capability this harness needs. The trade-off is accepting Bun-specific test discovery (`test/*.test.ts`) and Bun's coverage table format; both are embraced rather than abstracted away — the gate script parses Bun's exact output instead of a neutral layer that could drift.

## 2. Size-based token estimates, not a tokenizer

Tokens are `floor(JSON bytes / 4)`, minimum 1, computed over the exact serialised trial inputs and outputs. A real tokenizer would add a large dependency, drift across versions, and make byte-identical replay harder to reason about; a size-based estimate is stable, deterministic, and honest about being an estimate (every doc that mentions tokens says so). Cost uses integer micro-cents (`input * 15 + output * 60`, then divide by 10^8) so the 0.15/0.60-per-million price table produces exact, drift-free totals: 4376 tokens cost exactly 0.0018912 USD.

## 3. Rule-based judge with seeded noise

An LLM judge would make the evaluator itself nondeterministic — the exact failure mode this project exists to catch. The judge is therefore pure functions over the recorded script: deep equality for tool arguments, exact sequence matching for tool names, substring containment for final text (which works identically for Persian), and required-key presence for structured output. `withNoise(seed, mod)` models flakiness with a hash that can only turn passing verdicts into failures, never the reverse, so noise can expose fragility but cannot manufacture false confidence. A live LLM judge remains a documented integration point behind `AGENT_EVAL_GATE_LLM_KEY`.

## 4. Zero-tolerance gate

The default policy is pass^k 1, maxFlips 0, maxBudgetBreaches 0, and any failing task is an independent failure reason. A softer default would let a suite "pass with exceptions", which in practice means the exceptions get ignored. The policy is applied exactly as written — the evaluator never relaxes it — and the reasons are plain strings reused verbatim by the CLI, the tests and the gate, so a regression in any of them is caught by string comparison (`FAIL: pass^k 0.8750 below minimum 1`).

## 5. Exact-rational kappa and a fixed calibration corpus

Cohen's kappa per (criterion, language) cell is computed in integers, reduced by gcd, and exposed as an exact rational (`27/43`, `1/3`, `10/11`, `37/45`). Floating point kappa would make cross-platform verification brittle: `0.3333333333` vs `0.33333333333333` differs below the tolerance you would have to pick. The 96-row corpus is generated with joint counts chosen so every kappa is a clean rational, and `expected.json` is checked by the gate to 1e-9 — a golden oracle that survives any refactor. Splitting cells by language (en/fa) means an English-only calibration cannot certify Persian behaviour, which is precisely what the corpus demonstrates: tool-args/en is ALLOWED at kappa 27/43 while tool-args/fa is BLOCKED at 1/3.

## 6. commander with exitOverride

Commander's default behaviour of calling `process.exit` mid-stack makes exit codes untestable. `program.exitOverride()` converts help/version/errors into throwables, and a single `.catch` maps them to the harness contract: 0 for clean runs (help and version included), 1 exclusively for gate failures, 2 for every input error (unreadable suites, invalid JSONL, bad options, unknown commands). The integration tests spawn the real CLI and assert the numeric exit codes, so the mapping is enforced end to end, not just in-process.
