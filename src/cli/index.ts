#!/usr/bin/env bun
import { Command, InvalidOptionArgumentError } from 'commander';
import { loadLabels, loadTasks, readResults, writeResults } from '../adapters/suite-io.ts';
import { agreementStats, emitPolicy } from '../core/calibration.ts';
import { gateResults } from '../core/metrics.ts';
import { runSuite } from '../core/replay.ts';
import type { SuiteResults } from '../core/types.ts';
import { DEFAULT_GATE_POLICY } from '../core/types.ts';

function integerOption(value: string): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new InvalidOptionArgumentError('must be a non-negative integer');
  }
  return parsed;
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

function taskRows(results: SuiteResults): {
  id: string;
  language: string;
  passed: number;
  trials: number;
}[] {
  const rows = new Map<string, { id: string; language: string; passed: number; trials: number }>();
  for (const trial of results.results) {
    const row = rows.get(trial.taskId);
    if (row) {
      if (trial.passed) row.passed++;
    } else {
      rows.set(trial.taskId, {
        id: trial.taskId,
        language: trial.language,
        passed: trial.passed ? 1 : 0,
        trials: results.trials,
      });
    }
  }
  return [...rows.values()].sort((a, b) => a.id.localeCompare(b.id));
}

const program = new Command();
program
  .name('agent-eval-gate')
  .description('Deterministic record/replay gate harness for tool-calling agents')
  .version('0.1.0');
program.exitOverride();

program
  .command('run')
  .description('replay a suite and optionally write results')
  .argument('<suiteDir>', 'directory containing tasks.jsonl')
  .option('--trials <number>', 'trials per task', integerOption, 4)
  .option('--baseSeed <number>', 'base seed for trial seeding', integerOption, 1)
  .option('--out <file>', 'write the SuiteResults JSON to this file')
  .action((suiteDir: string, options: { trials: number; baseSeed: number; out?: string }) => {
    const loaded = loadTasks(suiteDir);
    if (!loaded.ok) fail(loaded.error);
    const run = runSuite(suiteDir, loaded.value, {
      trials: options.trials,
      baseSeed: options.baseSeed,
    });
    if (!run.ok) fail(run.error);
    const results = run.value;
    if (options.out) {
      const written = writeResults(options.out, results);
      if (!written.ok) fail(written.error);
    }
    console.log(`suite ${suiteDir} trials ${results.trials} baseSeed ${results.baseSeed}`);
    for (const row of taskRows(results)) {
      console.log(
        `${row.id} ${row.language} ${row.passed}/${row.trials} ${(row.passed / row.trials).toFixed(4)}`,
      );
    }
    console.log(`pass^k ${results.totals.passAtK.toFixed(4)}`);
    console.log(`tasks ${results.totals.tasks}`);
    console.log(`tokens ${results.totals.totalTokens}`);
    console.log(`cost ${results.totals.totalCostUsd.toFixed(6)} USD`);
    console.log(`recorded ${results.totals.totalRecordedMs} ms`);
  });

program
  .command('gate')
  .description('gate a results file against the default policy')
  .argument('<resultsJson>', 'path to SuiteResults JSON')
  .option('--flaky-run <file>', 'second results file used to detect verdict flips')
  .action((resultsJson: string, options: { flakyRun?: string }) => {
    const first = readResults(resultsJson);
    if (!first.ok) fail(first.error);
    let flaky: SuiteResults | undefined;
    if (options.flakyRun) {
      const second = readResults(options.flakyRun);
      if (!second.ok) fail(second.error);
      flaky = second.value;
    }
    const verdict = gateResults(first.value, DEFAULT_GATE_POLICY, { flakyRun: flaky });
    if (verdict.ok) {
      console.log(
        `GATE OK pass^k ${verdict.stats.passAtK.toFixed(4)} flips ${verdict.stats.flips.length} budget-breaches ${verdict.stats.budgetBreaches}`,
      );
      return;
    }
    for (const reason of verdict.reasons) console.log(`FAIL: ${reason}`);
    process.exitCode = 1;
  });

program
  .command('calibrate')
  .description('compute judge calibration per criterion and language')
  .argument('<labelsJson>', 'path to calibration labels JSONL')
  .action((labelsJson: string) => {
    const loaded = loadLabels(labelsJson);
    if (!loaded.ok) fail(loaded.error);
    const stats = agreementStats(loaded.value);
    const cells = emitPolicy(stats, DEFAULT_GATE_POLICY.calibration);
    console.log('criterion language n agreement kappa verdict');
    for (const cell of stats) {
      console.log(
        `${cell.criterion} ${cell.language} ${cell.n} ${cell.agreementRate.value.toFixed(4)} ${cell.kappa.value.toFixed(4)} ${cells.find((c) => c.criterion === cell.criterion && c.language === cell.language)?.verdict}`,
      );
    }
    for (const cell of stats) {
      const policy = cells.find(
        (c) => c.criterion === cell.criterion && c.language === cell.language,
      );
      console.log(
        `${cell.criterion} ${cell.language} agreements ${cell.agreements}/${cell.n} kappa ${cell.kappa.text} ${policy?.verdict}`,
      );
    }
  });

program
  .command('report')
  .description('print a human readable report for a results file')
  .argument('<resultsJson>', 'path to SuiteResults JSON')
  .action((resultsJson: string) => {
    const loaded = readResults(resultsJson);
    if (!loaded.ok) fail(loaded.error);
    const results = loaded.value;
    console.log(`report for suite ${results.suite}`);
    console.log(`trials ${results.trials} baseSeed ${results.baseSeed}`);
    for (const row of taskRows(results)) {
      console.log(
        `${row.id} ${row.language} ${row.passed}/${row.trials} ${(row.passed / row.trials).toFixed(4)} ${row.passed === row.trials ? 'pass' : 'fail'}`,
      );
    }
    if (results.totals.failingTasks.length > 0) {
      const listed = results.totals.failingTasks
        .map((task) => `${task.taskId} (${task.passed}/${task.trials} trials)`)
        .join(', ');
      console.log(`failing tasks: ${listed}`);
    }
    console.log(`pass^k ${results.totals.passAtK.toFixed(4)}`);
    console.log(
      `tokens ${results.totals.totalTokens} cost ${results.totals.totalCostUsd.toFixed(6)} USD recorded ${results.totals.totalRecordedMs} ms`,
    );
  });

program.parseAsync(process.argv).catch((error: unknown) => {
  const code = (error as { code?: string }).code ?? '';
  if (code === 'commander.helpDisplayed' || code === 'commander.version') process.exit(0);
  process.stderr.write(`${(error as Error).message}\n`);
  process.exit(2);
});
