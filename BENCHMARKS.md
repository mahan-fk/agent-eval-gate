# BENCHMARKS

Microbenchmarks for the core operations, run by `bun run bench` and rendered by `bun run chart` into `bench/results/throughput.svg`.

## Measured results

Captured on this machine (see Environment below), 30 measured runs per operation after 3 warmups:

| Operation | Median (ms) | p95 (ms) | Runs |
| --- | --- | --- | --- |
| runSuite stable k=8 | 0.267 | 0.420 | 30 |
| runSuite regressed k=8 | 0.187 | 0.236 | 30 |
| detectFlips stable vs regressed k=8 | 0.056 | 0.091 | 30 |
| agreementStats + emitPolicy | 0.032 | 0.094 | 30 |
| gateResults stable k=8 | 0.014 | 0.044 | 30 |

Interpretation: a full replay of an 8-task suite at k=8 (64 judged trials) costs a fraction of a millisecond, so the gate's checks can afford to run everything twice (the gate itself runs the test suite, coverage, a real-CLI two-suite acceptance, the calibration oracle and a bench pass in a few seconds). The results.json written by the gate's chart check is a fresh run; expect your medians to differ by machine — `bun run bench` prints and stores its own.

## Method

- Timing uses `process.hrtime.bigint()` (nanosecond monotonic clock), converted to milliseconds.
- Each operation runs 3 warmups, then 30 measured runs. All 30 samples are kept; no outliers are dropped.
- Median: for even n=30, the average of the 15th and 16th sorted samples.
- p95: nearest-rank method — `sorted[ceil(0.95 * 30) - 1]`, i.e. the 29th of 30 sorted samples.
- Reported values are rounded to 3 decimals (microseconds) in `bench/results/results.json` and `results.csv`.
- The measured operations are pure and deterministic; only their wall-clock time varies between runs. No dates are recorded, so reruns stay comparable.

## Environment

- Bun 1.3.14, Linux x64 (sandboxed CI-like container, `process.platform` = `linux`)
- Same fixtures the test suite uses: `runSuite` on `fixtures/suites/stable` and `fixtures/suites/regressed` at k=8 with baseSeed 1; `detectFlips` over both result sets; `agreementStats` + `emitPolicy` over the 96-row calibration corpus; `gateResults` on the stable k=8 results.

## Reproduce

```bash
bun install
bun run bench     # prints medians and p95, writes bench/results/results.json and results.csv
bun run chart     # writes bench/results/throughput.svg (byte-identical on rerun)
cat bench/results/results.csv
```

The release gate (check 7) reruns the bench before rendering the chart, so `throughput.svg` always reflects a fresh measurement on the machine that ran the gate.
