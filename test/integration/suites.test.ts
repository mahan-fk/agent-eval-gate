import { describe, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadTasks, readResults } from '../../src/adapters/suite-io.ts';
import { gateResults } from '../../src/core/metrics.ts';
import { runSuite } from '../../src/core/replay.ts';
import type { TaskSpec } from '../../src/core/types.ts';
import { DEFAULT_GATE_POLICY } from '../../src/core/types.ts';

const FIXTURES = path.resolve(import.meta.dir, '../../fixtures');
const STABLE = path.join(FIXTURES, 'suites', 'stable');
const REGRESSED = path.join(FIXTURES, 'suites', 'regressed');

describe('fixture files', () => {
  test('every expected fixture file exists', () => {
    for (const file of [
      path.join(STABLE, 'tasks.jsonl'),
      path.join(REGRESSED, 'tasks.jsonl'),
      path.join(FIXTURES, 'flaky', 'first-run.json'),
      path.join(FIXTURES, 'flaky', 'second-run.json'),
      path.join(FIXTURES, 'calibration', 'labels.jsonl'),
      path.join(FIXTURES, 'calibration', 'expected.json'),
    ]) {
      expect(fs.existsSync(file)).toBe(true);
    }
  });

  test('both suites hold eight task lines', () => {
    for (const dir of [STABLE, REGRESSED]) {
      const lines = fs.readFileSync(path.join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n');
      expect(lines).toHaveLength(8);
      for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
    }
  });

  test('the two suites differ only in task-05 variants', () => {
    const stable = loadTasks(STABLE);
    const regressed = loadTasks(REGRESSED);
    expect(stable.ok).toBe(true);
    expect(regressed.ok).toBe(true);
    if (!stable.ok || !regressed.ok) return;
    for (let i = 0; i < stable.value.length; i++) {
      const a = stable.value[i];
      const b = regressed.value[i];
      expect(b.id).toBe(a.id);
      if (a.id === 'task-05') {
        expect(b.variants.map((variant) => variant.label)).toEqual(['wrong-city']);
        expect(b.variants[0].finalText ?? '').toContain('Lyon');
      } else {
        expect(b.variants).toEqual(a.variants);
      }
      expect(b.toolScript.turns).toEqual(a.toolScript.turns);
    }
  });
});

describe('stable suite acceptance', () => {
  test('passes all trials at k=4 with the recorded totals', () => {
    const tasks = loadTasks(STABLE);
    expect(tasks.ok).toBe(true);
    if (!tasks.ok) return;
    const outcome = runSuite('fixtures/suites/stable', tasks.value, { trials: 4, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.totals.tasks).toBe(8);
    expect(outcome.value.totals.passAtK).toBe(1);
    expect(outcome.value.totals.totalInputTokens).toBe(1632);
    expect(outcome.value.totals.totalOutputTokens).toBe(2744);
    expect(outcome.value.totals.totalTokens).toBe(4376);
    expect(outcome.value.totals.totalCostUsd).toBeCloseTo(0.0018912, 12);
    expect(outcome.value.totals.totalRecordedMs).toBe(12072);
    expect(outcome.value.totals.failingTasks).toEqual([]);
    expect(outcome.value.results).toHaveLength(32);
  });

  test('the language mix is five en tasks and three fa tasks', () => {
    const tasks = loadTasks(STABLE);
    expect(tasks.ok).toBe(true);
    if (!tasks.ok) return;
    const languages = tasks.value.map((task: TaskSpec) => task.language);
    expect(languages.filter((language) => language === 'en')).toHaveLength(5);
    expect(languages.filter((language) => language === 'fa')).toHaveLength(3);
  });

  test('passes all trials at k=8 as well', () => {
    const tasks = loadTasks(STABLE);
    expect(tasks.ok).toBe(true);
    if (!tasks.ok) return;
    const outcome = runSuite('fixtures/suites/stable', tasks.value, { trials: 8, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.totals.passAtK).toBe(1);
    expect(outcome.value.totals.totalTokens).toBe(8752);
    expect(outcome.value.totals.totalRecordedMs).toBe(24144);
    expect(outcome.value.results).toHaveLength(64);
  });

  test('gates clean against the default policy at k=4', () => {
    const tasks = loadTasks(STABLE);
    expect(tasks.ok).toBe(true);
    if (!tasks.ok) return;
    const outcome = runSuite('fixtures/suites/stable', tasks.value, { trials: 4, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const verdict = gateResults(outcome.value, DEFAULT_GATE_POLICY);
    expect(verdict.ok).toBe(true);
    expect(verdict.stats.passAtK).toBe(1);
    expect(verdict.stats.flips).toEqual([]);
    expect(verdict.stats.budgetBreaches).toBe(0);
  });

  test('a different base seed still passes every trial', () => {
    const tasks = loadTasks(STABLE);
    expect(tasks.ok).toBe(true);
    if (!tasks.ok) return;
    const outcome = runSuite('fixtures/suites/stable', tasks.value, {
      trials: 4,
      baseSeed: 424242,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.totals.passAtK).toBe(1);
  });
});

describe('regressed suite acceptance', () => {
  test('task-05 fails exactly two of four trials while the rest pass', () => {
    const tasks = loadTasks(REGRESSED);
    expect(tasks.ok).toBe(true);
    if (!tasks.ok) return;
    const outcome = runSuite('fixtures/suites/regressed', tasks.value, { trials: 4, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.totals.passAtK).toBe(0.875);
    expect(outcome.value.totals.failingTasks).toEqual([
      { taskId: 'task-05', passed: 2, trials: 4 },
    ]);
    const byTask = new Map<string, number>();
    for (const trial of outcome.value.results) {
      byTask.set(trial.taskId, (byTask.get(trial.taskId) ?? 0) + (trial.passed ? 1 : 0));
    }
    expect(byTask.get('task-01')).toBe(4);
    expect(byTask.get('task-02')).toBe(4);
    expect(byTask.get('task-03')).toBe(4);
    expect(byTask.get('task-04')).toBe(4);
    expect(byTask.get('task-05')).toBe(2);
    expect(byTask.get('task-06')).toBe(4);
    expect(byTask.get('task-07')).toBe(4);
    expect(byTask.get('task-08')).toBe(4);
  });

  test('the wrong-city variant is picked exactly twice at k=4', () => {
    const tasks = loadTasks(REGRESSED);
    expect(tasks.ok).toBe(true);
    if (!tasks.ok) return;
    const outcome = runSuite('fixtures/suites/regressed', tasks.value, { trials: 4, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const labels = outcome.value.results
      .filter((trial) => trial.taskId === 'task-05')
      .map((trial) => trial.variantLabel);
    expect(labels.filter((label) => label === 'wrong-city')).toHaveLength(2);
    expect(labels.filter((label) => label === 'base')).toHaveLength(2);
  });

  test('stays at pass^k 0.875 at k=8 with task-05 at 4/8', () => {
    const tasks = loadTasks(REGRESSED);
    expect(tasks.ok).toBe(true);
    if (!tasks.ok) return;
    const outcome = runSuite('fixtures/suites/regressed', tasks.value, { trials: 8, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.totals.passAtK).toBe(0.875);
    const task05 = outcome.value.results.filter((trial) => trial.taskId === 'task-05');
    expect(task05.filter((trial) => trial.passed)).toHaveLength(4);
  });

  test('the failing criterion is final-text on the wrong-city variant', () => {
    const tasks = loadTasks(REGRESSED);
    expect(tasks.ok).toBe(true);
    if (!tasks.ok) return;
    const outcome = runSuite('fixtures/suites/regressed', tasks.value, { trials: 4, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const failing = outcome.value.results.filter((trial) => !trial.passed);
    expect(failing).toHaveLength(2);
    for (const trial of failing) {
      expect(trial.verdicts['final-text']).toBe(false);
      expect(trial.variantLabel).toBe('wrong-city');
    }
  });

  test('the gate reports both required reasons', () => {
    const tasks = loadTasks(REGRESSED);
    expect(tasks.ok).toBe(true);
    if (!tasks.ok) return;
    const outcome = runSuite('fixtures/suites/regressed', tasks.value, { trials: 4, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const verdict = gateResults(outcome.value, DEFAULT_GATE_POLICY);
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons).toContain('pass^k 0.8750 below minimum 1');
    expect(verdict.reasons).toContain('failing tasks: task-05 (2/4 trials)');
  });

  test('the regressed suite stays inside the default budget', () => {
    const tasks = loadTasks(REGRESSED);
    expect(tasks.ok).toBe(true);
    if (!tasks.ok) return;
    const outcome = runSuite('fixtures/suites/regressed', tasks.value, { trials: 4, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const verdict = gateResults(outcome.value, DEFAULT_GATE_POLICY);
    expect(verdict.stats.budgetBreaches).toBe(0);
    expect(verdict.reasons.some((reason) => reason.startsWith('budget'))).toBe(false);
  });
});

describe('flaky pair fixtures', () => {
  test('neither run alone contains a flip but the pair does', () => {
    const readFirst = readResults(path.join(FIXTURES, 'flaky', 'first-run.json'));
    const readSecond = readResults(path.join(FIXTURES, 'flaky', 'second-run.json'));
    expect(readFirst.ok).toBe(true);
    expect(readSecond.ok).toBe(true);
    if (!readFirst.ok || !readSecond.ok) return;
    const first = readFirst.value;
    const second = readSecond.value;
    expect(first.flips).toEqual([]);
    expect(second.flips).toEqual([]);
    expect(gateResults(first, DEFAULT_GATE_POLICY).ok).toBe(true);
    const secondAlone = gateResults(second, DEFAULT_GATE_POLICY);
    expect(secondAlone.ok).toBe(false);
    expect(secondAlone.stats.flips).toEqual([]);
    const compared = gateResults(first, DEFAULT_GATE_POLICY, { flakyRun: second });
    expect(compared.ok).toBe(false);
    expect(compared.stats.flips).toHaveLength(1);
    expect(compared.stats.flips[0].line).toBe(
      'task task-01 seed 7 criterion tool-args: true then false',
    );
    expect(gateResults(second, DEFAULT_GATE_POLICY).stats.flips).toEqual([]);
  });
});
