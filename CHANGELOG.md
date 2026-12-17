# CHANGELOG

## 0.1.0 (2026-12-17)

Initial release of the deterministic record/replay gate harness.

- Core: seeded replay (`djb2` task hashing, `seedFor` mod 2^31, variant selection), byte-identical `runSuite`, size-based token and micro-cent cost accounting.
- Oracles: pass^k with failing-task reporting, pairwise `detectFlips` (`--flaky-run`), zero-tolerance `gateResults` with exact reason strings, per-criterion-and-language Cohen's kappa in exact rational arithmetic with ALLOWED/BLOCKED policy emission.
- Judge: rule-based checks (`tool-args` with the documented one-directional prefix quirk, `tool-sequence`, `final-text`, `structured-output`), seeded `withNoise` (pass-to-fail only), live-LLM integration point behind `AGENT_EVAL_GATE_LLM_KEY`.
- CLI: `run`, `gate`, `calibrate`, `report` with the 0/1/2 exit code contract via commander `exitOverride`.
- Fixtures: self-verifying generator producing the stable and regressed suites (8 tasks, 5 en / 3 fa; regressed at pass^k 0.875 with task-05 2/4), the flaky run pair, and the 96-row bilingual calibration corpus with exact expected kappas (10/11, 37/45, 27/43, 1/3).
- Tests: 241 tests across unit, integration (spawned CLI) and adversarial (fast-check) suites; coverage 98.67% funcs / 98.17% lines with the CLI exercised via spawned processes.
- Tooling: biome + strict tsc, 8-check release gate (`bun run gate`), 30-run benchmark with nearest-rank p95, deterministic zero-dependency SVG chart, GitHub Actions matrix CI (ubuntu/macos, Bun 1.3.14).
