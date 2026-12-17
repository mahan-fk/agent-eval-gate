// Microbenchmark for the core replay, metrics and calibration operations.
// 30 measured runs per operation after 3 warmups, wall clock via hrtime,
// median and nearest-rank p95. Output is date free so reruns are comparable.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadLabels, loadTasks } from '../src/adapters/suite-io.ts';
import { agreementStats, emitPolicy } from '../src/core/calibration.ts';
import { detectFlips, gateResults } from '../src/core/metrics.ts';
import { runSuite } from '../src/core/replay.ts';
import type { Result, SuiteResults } from '../src/core/types.ts';
import { DEFAULT_GATE_POLICY } from '../src/core/types.ts';

const RUNS = 30;
const WARMUPS = 3;
const ROOT = path.resolve(import.meta.dir, '..');
const RESULTS_DIR = path.join(ROOT, 'bench', 'results');

function hrtimeMs(): number {
  return Number(process.hrtime.bigint()) / 1e6;
}

export interface OpResult {
  name: string;
  medianMs: number;
  p95Ms: number;
  runs: number;
}

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

// Nearest-rank percentile: the smallest value whose cumulative share is >= p.
function nearestRank(sorted: number[], p: number): number {
  const rank = Math.ceil(p * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(1, rank) - 1)];
}

function measure(name: string, op: () => void): OpResult {
  for (let i = 0; i < WARMUPS; i++) op();
  const samples: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const start = hrtimeMs();
    op();
    samples.push(hrtimeMs() - start);
  }
  samples.sort((a, b) => a - b);
  return {
    name,
    medianMs: median(samples),
    p95Ms: nearestRank(samples, 0.95),
    runs: RUNS,
  };
}

function main(): void {
  const stable = loadTasks(path.join(ROOT, 'fixtures', 'suites', 'stable'));
  const regressed = loadTasks(path.join(ROOT, 'fixtures', 'suites', 'regressed'));
  const labels = loadLabels(path.join(ROOT, 'fixtures', 'calibration', 'labels.jsonl'));
  if (!stable.ok) throw new Error(stable.error);
  if (!regressed.ok) throw new Error(regressed.error);
  if (!labels.ok) throw new Error(labels.error);

  const stableTasks = stable.value;
  const regressedTasks = regressed.value;
  const labelRows = labels.value;

  let stable8: Result<SuiteResults> | undefined;
  let regressed8: Result<SuiteResults> | undefined;

  const operations: OpResult[] = [
    measure('runSuite stable k=8', () => {
      const outcome = runSuite('bench-stable', stableTasks, { trials: 8, baseSeed: 1 });
      if (!outcome.ok) throw new Error(outcome.error);
      stable8 = outcome;
    }),
    measure('runSuite regressed k=8', () => {
      const outcome = runSuite('bench-regressed', regressedTasks, { trials: 8, baseSeed: 1 });
      if (!outcome.ok) throw new Error(outcome.error);
      regressed8 = outcome;
    }),
    measure('detectFlips stable vs regressed k=8', () => {
      if (!stable8?.ok || !regressed8?.ok) throw new Error('inputs not ready');
      detectFlips(stable8.value.results, regressed8.value.results);
    }),
    measure('agreementStats + emitPolicy', () => {
      emitPolicy(agreementStats(labelRows), DEFAULT_GATE_POLICY.calibration);
    }),
    measure('gateResults stable k=8', () => {
      if (!stable8?.ok) throw new Error('inputs not ready');
      gateResults(stable8.value, DEFAULT_GATE_POLICY);
    }),
  ];

  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const payload = {
    operations: operations.map((op) => ({
      name: op.name,
      medianMs: Math.round(op.medianMs * 1000) / 1000,
      p95Ms: Math.round(op.p95Ms * 1000) / 1000,
      runs: op.runs,
    })),
    env: {
      bunVersion: process.versions.bun ?? 'unknown',
      platform: process.platform,
    },
  };
  fs.writeFileSync(
    path.join(RESULTS_DIR, 'results.json'),
    `${JSON.stringify(payload, null, 2)}\n`,
    'utf8',
  );
  const csv = ['name,medianMs,p95Ms,runs'];
  for (const op of payload.operations) {
    csv.push(`${op.name},${op.medianMs},${op.p95Ms},${op.runs}`);
  }
  fs.writeFileSync(path.join(RESULTS_DIR, 'results.csv'), `${csv.join('\n')}\n`, 'utf8');

  for (const op of operations) {
    console.log(`${op.name}: median ${op.medianMs.toFixed(3)} ms, p95 ${op.p95Ms.toFixed(3)} ms`);
  }
  console.log(
    `wrote bench/results/results.json and results.csv (${RUNS} runs, ${WARMUPS} warmups)`,
  );
}

main();
