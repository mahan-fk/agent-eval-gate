# FAILURES.md

Real defects and surprises hit while building this repo, recorded so they are not rediscovered. Every item was observed, fixed, and covered by a test or a check.

## The predecessor's sandbox wipe

The core had been rebuilt after a sandbox reset, but `node_modules` was gone: the first CLI invocation died with `Cannot find package 'commander'`. A plain `bun install` (19 ms, 13 packages) restored it. "Bootstrap done" is not a durable property of a sandbox.

## Four wrong tests, found by the suite itself

1. **A rational arithmetic typo.** The first unit test asserted `rational(6, 8)` reduces to `3/2`. It reduces to `3/4` — a mental slip in the expectation, not in `gcd`. The test now asserts `3/4` and checks `value` against `0.75`.
2. **A misread of withNoise's inputs.** A test varied `context.seed` and expected verdicts to change; they never did, because `withNoise` hashes the *closure* seed, the task id and the criterion, and never reads `context.seed`. The property test now varies the closure seed, which flips both ways.
3. **A wrong deep-equality expectation.** A test expected an args check with a *partial* nested object to pass. `deepEqual` compares full argument objects, so a partial expectation fails on key count. The corrected test asserts a full-object match passes, a nested `[1, 3]` vs `[1, 2]` difference fails, and an unmatched second executed call fails too.
4. **A wrong assumption about the flaky pair.** A test asserted `gate second-run.json` exits 0. It exits 1: the second run contains `task-01` at 0/1 passed, so it fails the gate on pass^k — it merely shows no *flips*, which is the actual guarantee the pair demonstrates. The tests now assert exactly that: neither run alone reports a flip; only the comparison does.

## Tooling friction

- **fast-check 5 has no default export.** `import fc from 'fast-check'` throws `Missing 'default' export`; the import must be `import * as fc from 'fast-check'`. Its `noNaN` integer option also does not exist in v5 types and was replaced with `.filter((den) => den !== 0)`.
- **tsconfig pointed at the wrong directory.** `include` listed `"tests"` while the suite lives in `test/`, so type errors in tests were invisible to `tsc --noEmit` until the include was corrected.
- **biome flagged the generator itself.** A `forEach` arrow returning `padRecording`'s value tripped `useIterableCallbackReturn`; a block body fixed it. A `djb2(text) === djb2(text)` purity check tripped `noSelfCompare`; caching the calls into locals fixed that.
- **CLI suite names echo their argument.** Integration tests asserted `suite fixtures/suites/stable ...` while spawning with an absolute path, which printed the absolute path. The spawned CLI now runs with `cwd` at the repo root and relative suite paths.

## The lesson that shaped the gate

Every failure above was caught by a check that already existed (tests, tsc, biome) rather than by review. That is the argument for the eight-check release gate and for generating fixtures from the same code that consumes them: assertions that share text with the implementation cannot drift silently.
