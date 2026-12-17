import { describe, expect, test } from 'bun:test';
import {
  budgetBreaches,
  computeTotals,
  detectFlips,
  failingTasks,
  gateResults,
  inferTrials,
  passAtK,
  taskTrials,
} from '../../src/core/metrics.ts';
import type { GatePolicy, SuiteResults, TrialResult } from '../../src/core/types.ts';
import { DEFAULT_BUDGET } from '../../src/core/types.ts';

function trial(overrides: Partial<TrialResult> = {}): TrialResult {
  return {
    taskId: 'task-01',
    language: 'en',
    trialIndex: 0,
    seed: 7,
    variantIndex: 0,
    variantLabel: 'base',
    verdicts: { 'tool-args': true },
    passed: true,
    usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
    costUsd: 0.0000135,
    recordedMs: 100,
    ...overrides,
  };
}

function suite(results: TrialResult[], trials: number): SuiteResults {
  return {
    suite: 'test-suite',
    trials,
    baseSeed: 1,
    results,
    flips: [],
    totals: computeTotals(results, trials),
  };
}

describe('taskTrials and inferTrials', () => {
  test('groups trials by task id preserving order', () => {
    const a = trial();
    const b = trial({ taskId: 'task-02', trialIndex: 0 });
    const a2 = trial({ trialIndex: 1 });
    const grouped = taskTrials([a, b, a2]);
    expect(grouped.get('task-01')).toEqual([a, a2]);
    expect(grouped.get('task-02')).toEqual([b]);
    expect(grouped.size).toBe(2);
  });

  test('inferTrials takes the highest trial index plus one', () => {
    expect(inferTrials([])).toBe(0);
    expect(inferTrials([trial()])).toBe(1);
    expect(inferTrials([trial(), trial({ trialIndex: 3 })])).toBe(4);
  });
});

describe('passAtK', () => {
  test('is 1 when every task passes every trial', () => {
    const results = [
      trial(),
      trial({ trialIndex: 1 }),
      trial({ taskId: 'task-02' }),
      trial({ taskId: 'task-02', trialIndex: 1 }),
    ];
    expect(passAtK(results, 2)).toBe(1);
  });

  test('is 1/2 when one of two tasks fails a trial', () => {
    const results = [
      trial(),
      trial({ trialIndex: 1 }),
      trial({ taskId: 'task-02' }),
      trial({ taskId: 'task-02', trialIndex: 1, passed: false, verdicts: { 'tool-args': false } }),
    ];
    expect(passAtK(results, 2)).toBe(0.5);
  });

  test('a zero evidence suite yields 0', () => {
    expect(passAtK([], 4)).toBe(0);
    expect(passAtK([])).toBe(0);
  });

  test('a task with fewer trials than k counts as not passing', () => {
    const results = [trial()];
    expect(passAtK(results, 4)).toBe(0);
  });

  test('k below 1 yields 0', () => {
    expect(passAtK([trial()], 0)).toBe(0);
  });

  test('the trials argument is used instead of inference', () => {
    const results = [trial()];
    expect(passAtK(results, 1)).toBe(1);
    expect(passAtK(results)).toBe(1);
  });

  test('never returns NaN', () => {
    const results = [trial(), trial({ taskId: 'task-02', passed: false, verdicts: {} })];
    expect(Number.isNaN(passAtK(results, 1))).toBe(false);
  });
});

describe('failingTasks', () => {
  test('reports nothing when all tasks pass all trials', () => {
    const results = [trial(), trial({ trialIndex: 1 })];
    expect(failingTasks(results, 2)).toEqual([]);
  });

  test('reports the failed count and trial count exactly', () => {
    const results = [
      trial(),
      trial({ trialIndex: 1 }),
      trial({ trialIndex: 2 }),
      trial({ trialIndex: 3, passed: false, verdicts: { 'tool-args': false } }),
    ];
    const failing = failingTasks(results, 4);
    expect(failing).toHaveLength(1);
    expect(failing[0].taskId).toBe('task-01');
    expect(failing[0].passed).toBe(3);
    expect(failing[0].trials).toBe(4);
  });

  test('lists tasks sorted by id', () => {
    const results = [
      trial({ taskId: 'task-09', passed: false, verdicts: {} }),
      trial({ taskId: 'task-02', passed: false, verdicts: {} }),
    ];
    const failing = failingTasks(results, 1);
    expect(failing.map((entry) => entry.taskId)).toEqual(['task-02', 'task-09']);
  });

  test('a task missing trials is flagged', () => {
    const failing = failingTasks([trial()], 2);
    expect(failing).toEqual([{ taskId: 'task-01', passed: 1, trials: 2 }]);
  });
});

describe('computeTotals', () => {
  test('sums usage, cost and recorded time across trials', () => {
    const results = [trial(), trial({ taskId: 'task-02', trialIndex: 0 })];
    const totals = computeTotals(results, 1);
    expect(totals.tasks).toBe(2);
    expect(totals.totalInputTokens).toBe(20);
    expect(totals.totalOutputTokens).toBe(40);
    expect(totals.totalTokens).toBe(60);
    expect(totals.totalCostUsd).toBeCloseTo(0.000027, 12);
    expect(totals.totalRecordedMs).toBe(200);
    expect(totals.passAtK).toBe(1);
  });

  test('an empty results list yields zeroed totals', () => {
    const totals = computeTotals([], 1);
    expect(totals.tasks).toBe(0);
    expect(totals.totalTokens).toBe(0);
    expect(totals.passAtK).toBe(0);
    expect(totals.failingTasks).toEqual([]);
  });
});

describe('detectFlips', () => {
  test('reports the exact flip line for a changed verdict', () => {
    const first = [trial()];
    const second = [
      trial({
        passed: false,
        verdicts: { 'tool-args': false },
      }),
    ];
    const flips = detectFlips(first, second);
    expect(flips).toHaveLength(1);
    expect(flips[0].line).toBe('task task-01 seed 7 criterion tool-args: true then false');
    expect(flips[0].first).toBe(true);
    expect(flips[0].second).toBe(false);
  });

  test('detects the false to true direction as well', () => {
    const first = [trial({ passed: false, verdicts: { 'tool-args': false } })];
    const second = [trial()];
    const flips = detectFlips(first, second);
    expect(flips).toHaveLength(1);
    expect(flips[0].line).toBe('task task-01 seed 7 criterion tool-args: false then true');
  });

  test('returns nothing when both runs agree', () => {
    expect(detectFlips([trial()], [trial()])).toEqual([]);
  });

  test('ignores trials whose task and seed pair is absent from the first run', () => {
    const first = [trial()];
    const second = [trial({ seed: 999, passed: false, verdicts: { 'tool-args': false } })];
    expect(detectFlips(first, second)).toEqual([]);
  });

  test('ignores criteria present in only one of the two runs', () => {
    const first = [trial({ verdicts: { 'tool-args': true, 'final-text': true } })];
    const second = [trial({ verdicts: { 'tool-args': true, 'final-text': true, extra: true } })];
    expect(detectFlips(first, second)).toEqual([]);
  });

  test('checks the union of criteria from both runs', () => {
    const first = [trial({ verdicts: { 'tool-args': true, 'final-text': true } })];
    const second = [trial({ verdicts: { 'tool-args': true, 'final-text': false } })];
    const flips = detectFlips(first, second);
    expect(flips).toHaveLength(1);
    expect(flips[0].criterion).toBe('final-text');
  });

  test('matches trials by task id and seed, not trial index', () => {
    const first = [trial({ trialIndex: 0, seed: 7 })];
    const second = [
      trial({ trialIndex: 3, seed: 7, passed: false, verdicts: { 'tool-args': false } }),
    ];
    expect(detectFlips(first, second)).toHaveLength(1);
  });

  test('reports every criterion that flipped', () => {
    const first = [trial({ verdicts: { 'tool-args': true, 'final-text': true } })];
    const second = [
      trial({ passed: false, verdicts: { 'tool-args': false, 'final-text': false } }),
    ];
    const flips = detectFlips(first, second);
    expect(flips).toHaveLength(2);
    expect(flips.map((flip) => flip.criterion).sort()).toEqual(['final-text', 'tool-args']);
  });
});

describe('budgetBreaches', () => {
  const policy: GatePolicy = {
    minPassAtK: 1,
    maxFlips: 0,
    maxBudgetBreaches: 0,
    budget: {
      maxTotalTokens: 100,
      maxTotalCostUsd: 0.001,
      maxTotalRecordedMs: 6000,
    },
    calibration: { minKappa: 0.6, minSamples: 20 },
  };

  test('returns no breaches when inside budget', () => {
    expect(budgetBreaches([trial()], policy)).toEqual([]);
  });

  test('formats the token breach message', () => {
    const breaches = budgetBreaches(
      [trial({ usage: { inputTokens: 60, outputTokens: 60, totalTokens: 120 } })],
      policy,
    );
    expect(breaches).toEqual(['totalTokens 120 over limit 100']);
  });

  test('formats the cost breach message with six decimals', () => {
    const breaches = budgetBreaches([trial({ costUsd: 0.005 })], policy);
    expect(breaches).toEqual(['totalCostUsd 0.005000 over limit 0.001']);
  });

  test('formats the recorded time breach message', () => {
    const breaches = budgetBreaches([trial({ recordedMs: 7000 })], policy);
    expect(breaches).toEqual(['totalRecordedMs 7000 over limit 6000']);
  });

  test('accumulates across trials before comparing', () => {
    const breaches = budgetBreaches(
      [trial({ recordedMs: 3000 }), trial({ taskId: 'task-02', trialIndex: 0, recordedMs: 4000 })],
      policy,
    );
    expect(breaches).toEqual(['totalRecordedMs 7000 over limit 6000']);
  });

  test('the default budget allows the recorded fixture suites', () => {
    const defaultPolicy: GatePolicy = {
      minPassAtK: 1,
      maxFlips: 0,
      maxBudgetBreaches: 0,
      budget: DEFAULT_BUDGET,
      calibration: { minKappa: 0.6, minSamples: 20 },
    };
    const results = [
      trial({
        usage: { inputTokens: 204, outputTokens: 343, totalTokens: 547 },
        costUsd: 0.0002364,
        recordedMs: 1509,
      }),
    ];
    expect(budgetBreaches(results, defaultPolicy)).toEqual([]);
  });
});

describe('gateResults', () => {
  const policy: GatePolicy = {
    minPassAtK: 1,
    maxFlips: 0,
    maxBudgetBreaches: 0,
    budget: DEFAULT_BUDGET,
    calibration: { minKappa: 0.6, minSamples: 20 },
  };

  test('passes a fully green suite', () => {
    const results = suite([trial(), trial({ trialIndex: 1 })], 2);
    const verdict = gateResults(results, policy);
    expect(verdict.ok).toBe(true);
    expect(verdict.reasons).toEqual([]);
    expect(verdict.stats.passAtK).toBe(1);
    expect(verdict.stats.flips).toEqual([]);
    expect(verdict.stats.budgetBreaches).toBe(0);
  });

  test('names the pass^k shortfall exactly', () => {
    const results = [
      trial(),
      trial({ trialIndex: 1 }),
      trial({ taskId: 'task-02' }),
      trial({ taskId: 'task-02', trialIndex: 1, passed: false, verdicts: {} }),
    ];
    const verdict = gateResults(suite(results, 2), policy);
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons).toContain('pass^k 0.5000 below minimum 1');
  });

  test('names failing tasks with their trial counts', () => {
    const results = [
      trial({ passed: false, verdicts: {} }),
      trial({ trialIndex: 1, passed: false, verdicts: {} }),
    ];
    const verdict = gateResults(suite(results, 2), policy);
    expect(verdict.reasons).toContain('failing tasks: task-01 (0/2 trials)');
  });

  test('reports flips from the stored flips list', () => {
    const results = suite([trial()], 1);
    results.flips = [
      {
        taskId: 'task-01',
        seed: 7,
        criterion: 'tool-args',
        first: true,
        second: false,
        line: 'task task-01 seed 7 criterion tool-args: true then false',
      },
    ];
    const verdict = gateResults(results, policy);
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons).toContain('flips: 1 over maximum 0');
    expect(verdict.reasons).toContain(
      'flip: task task-01 seed 7 criterion tool-args: true then false',
    );
  });

  test('uses the flaky run comparison when one is provided', () => {
    const first = suite([trial()], 1);
    const second = suite([trial({ passed: false, verdicts: { 'tool-args': false } })], 1);
    second.trials = 1;
    const verdict = gateResults(first, policy, { flakyRun: second });
    expect(verdict.ok).toBe(false);
    expect(verdict.stats.flips).toHaveLength(1);
    expect(verdict.reasons.some((reason) => reason.startsWith('flip: '))).toBe(true);
  });

  test('tolerates flips up to maxFlips', () => {
    const lenient = { ...policy, maxFlips: 1 };
    const first = suite([trial()], 1);
    const second = suite([trial({ passed: false, verdicts: { 'tool-args': false } })], 1);
    const verdict = gateResults(first, lenient, { flakyRun: second });
    expect(verdict.ok).toBe(true);
  });

  test('reports budget breaches with their own reasons', () => {
    const results = suite(
      [trial({ usage: { inputTokens: 50000, outputTokens: 50000, totalTokens: 100000 } })],
      1,
    );
    const verdict = gateResults(results, {
      ...policy,
      budget: { ...DEFAULT_BUDGET, maxTotalTokens: 100 },
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons).toContain('budget breaches: 1 over maximum 0');
    expect(verdict.reasons).toContain('budget breach: totalTokens 100000 over limit 100');
  });

  test('a lower minPassAtK drops the rate reason but zero tolerance keeps the task reason', () => {
    const results = [
      trial(),
      trial({ trialIndex: 1 }),
      trial({ taskId: 'task-02' }),
      trial({ taskId: 'task-02', trialIndex: 1, passed: false, verdicts: {} }),
    ];
    const verdict = gateResults(suite(results, 2), { ...policy, minPassAtK: 0.5 });
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons).toContain('failing tasks: task-02 (1/2 trials)');
    expect(verdict.reasons.some((reason) => reason.startsWith('pass^k'))).toBe(false);
  });
});
