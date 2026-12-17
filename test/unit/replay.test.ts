import { describe, expect, test } from 'bun:test';
import {
  applyVariant,
  byteLength,
  costUsdFor,
  djb2,
  estimateTokens,
  MODULUS,
  recordedMsFor,
  runSuite,
  seedFor,
  serializeTrialInputs,
  serializeTrialOutputs,
  TURN_OVERHEAD_MS,
  usageFor,
  variantIndexFor,
} from '../../src/core/replay.ts';
import type { Check, TaskSpec, ToolScript, Usage } from '../../src/core/types.ts';

function makeScript(): ToolScript {
  return {
    turns: [
      { call: { name: 'clock.now', args: { zone: 'utc' } }, output: '10:32', durationMs: 100 },
      { call: { name: 'format.time', args: {} }, output: '10:32 UTC', durationMs: 50 },
    ],
    finalText: 'It is 10:32 UTC.',
    checks: [
      { type: 'tool-sequence', names: ['clock.now', 'format.time'] },
      { type: 'final-text', contains: '10:32 UTC' },
    ],
  };
}

function makeTask(): TaskSpec {
  return {
    id: 'task-01',
    language: 'en',
    prompt: 'Time in UTC now?',
    toolScript: makeScript(),
    variants: [],
  };
}

describe('djb2', () => {
  test('empty string hashes to the 5381 base', () => {
    expect(djb2('')).toBe(5381);
  });

  test('single character matches the reference value', () => {
    expect(djb2('a')).toBe(177670);
  });

  test('known task ids have exact hashes', () => {
    expect(djb2('task-01')).toBe(3485728294);
    expect(djb2('task-05')).toBe(3485728298);
    expect(djb2('hello')).toBe(261238937);
  });

  test('is deterministic across calls', () => {
    expect(djb2('agent-eval-gate')).toBe(djb2('agent-eval-gate'));
  });

  test('always stays inside the uint32 range', () => {
    for (const input of ['x', 'تهران', 'a longer prompt with spaces', 'z'.repeat(100)]) {
      const hash = djb2(input);
      expect(hash).toBeGreaterThanOrEqual(0);
      expect(hash).toBeLessThanOrEqual(0xffffffff);
      expect(Number.isInteger(hash)).toBe(true);
    }
  });

  test('distinguishes different inputs', () => {
    expect(djb2('task-01')).not.toBe(djb2('task-02'));
  });
});

describe('seedFor', () => {
  test('trial 0 with base seed 0 is djb2 mod 2^31', () => {
    expect(seedFor('task-01', 0, 0)).toBe(3485728294 % MODULUS);
    expect(seedFor('task-01', 0, 0)).toBe(1338244646);
  });

  test('the base seed offsets the trial seed exactly', () => {
    expect(seedFor('task-01', 0, 1)).toBe(1338244647);
    expect(seedFor('task-01', 0, 42)).toBe(1338244646 + 42);
  });

  test('the trial stride is 1000003', () => {
    expect(seedFor('task-01', 1, 1)).toBe(1339244650);
    expect(seedFor('task-01', 1, 0) - seedFor('task-01', 0, 0)).toBe(1000003);
  });

  test('different tasks map to different seeds', () => {
    expect(seedFor('task-01', 0, 1)).not.toBe(seedFor('task-05', 0, 1));
    expect(seedFor('task-05', 0, 1)).toBe(1338244651);
  });

  test('seeds always land inside [0, 2^31)', () => {
    for (let trial = 0; trial < 12; trial++) {
      for (const base of [0, 1, 999999999, 2147483647]) {
        const seed = seedFor('task-01', trial, base);
        expect(seed).toBeGreaterThanOrEqual(0);
        expect(seed).toBeLessThan(MODULUS);
      }
    }
  });
});

describe('variantIndexFor', () => {
  test('returns the remainder of seed divided by variantCount + 1', () => {
    expect(variantIndexFor(0, 1)).toBe(0);
    expect(variantIndexFor(7, 1)).toBe(1);
    expect(variantIndexFor(7, 2)).toBe(1);
    expect(variantIndexFor(9, 2)).toBe(0);
  });

  test('always lands inside [0, variantCount]', () => {
    for (let seed = 0; seed < 64; seed++) {
      for (let count = 0; count < 5; count++) {
        const index = variantIndexFor(seed, count);
        expect(index).toBeGreaterThanOrEqual(0);
        expect(index).toBeLessThanOrEqual(count);
      }
    }
  });

  test('a task with no variants always picks the base script', () => {
    expect(variantIndexFor(123456, 0)).toBe(0);
  });
});

describe('token estimation', () => {
  test('byteLength counts UTF-8 bytes, not characters', () => {
    expect(byteLength('')).toBe(0);
    expect(byteLength('abc')).toBe(3);
    expect(byteLength('تهران')).toBe(10);
  });

  test('estimateTokens floors JSON bytes divided by 4', () => {
    expect(estimateTokens('x'.repeat(4))).toBe(1);
    expect(estimateTokens('x'.repeat(8))).toBe(2);
    expect(estimateTokens('x'.repeat(9))).toBe(2);
  });

  test('estimateTokens never returns zero', () => {
    expect(estimateTokens('')).toBe(1);
    expect(estimateTokens('a')).toBe(1);
    expect(estimateTokens('ab')).toBe(1);
  });

  test('serialised trial inputs contain prompt and call arguments', () => {
    const task = makeTask();
    const text = serializeTrialInputs(task, task.toolScript);
    const parsed = JSON.parse(text) as { prompt: string; calls: { name: string }[] };
    expect(parsed.prompt).toBe('Time in UTC now?');
    expect(parsed.calls).toHaveLength(2);
    expect(parsed.calls[0].name).toBe('clock.now');
    expect(text).not.toContain('finalText');
  });

  test('serialised trial outputs contain outputs and final text', () => {
    const script = makeScript();
    const text = serializeTrialOutputs(script);
    const parsed = JSON.parse(text) as {
      outputs: string[];
      finalText: string;
      structuredOutput: undefined;
    };
    expect(parsed.outputs).toEqual(['10:32', '10:32 UTC']);
    expect(parsed.finalText).toBe('It is 10:32 UTC.');
    expect(parsed.structuredOutput).toBeUndefined();
  });

  test('usageFor sums input and output token estimates', () => {
    const task = makeTask();
    const usage = usageFor(task, task.toolScript);
    expect(usage.inputTokens).toBe(estimateTokens(serializeTrialInputs(task, task.toolScript)));
    expect(usage.outputTokens).toBe(estimateTokens(serializeTrialOutputs(task.toolScript)));
    expect(usage.totalTokens).toBe(usage.inputTokens + usage.outputTokens);
    expect(usage.totalTokens).toBeGreaterThan(0);
  });

  test('costUsdFor uses exact micro cent integer arithmetic', () => {
    const usage: Usage = { inputTokens: 1000, outputTokens: 1000, totalTokens: 2000 };
    expect(costUsdFor(usage)).toBeCloseTo(0.00075, 12);
    expect(costUsdFor({ inputTokens: 0, outputTokens: 0, totalTokens: 0 })).toBe(0);
    expect(costUsdFor({ inputTokens: 1, outputTokens: 0, totalTokens: 1 })).toBeCloseTo(
      0.00000015,
      15,
    );
  });
});

describe('applyVariant', () => {
  test('without a variant the script is returned unchanged', () => {
    const script = makeScript();
    expect(applyVariant(script, undefined)).toBe(script);
  });

  test('a variant replaces the final text but keeps turns and checks', () => {
    const script = makeScript();
    const applied = applyVariant(script, { label: 'alt', finalText: 'Another answer.' });
    expect(applied.finalText).toBe('Another answer.');
    expect(applied.turns).toBe(script.turns);
    expect(applied.checks).toBe(script.checks);
    expect(applied.structuredOutput).toBeUndefined();
  });

  test('a variant replaces the structured output when present', () => {
    const script: ToolScript = {
      ...makeScript(),
      structuredOutput: '{"invoiceId":"INV-1"}',
    };
    const applied = applyVariant(script, {
      label: 'alt',
      structuredOutput: '{"invoiceId":"INV-2"}',
    });
    expect(applied.structuredOutput).toBe('{"invoiceId":"INV-2"}');
    expect(applied.finalText).toBe('It is 10:32 UTC.');
  });

  test('a variant keeps base fields it does not override', () => {
    const script: ToolScript = {
      ...makeScript(),
      structuredOutput: '{"a":1}',
    };
    const applied = applyVariant(script, { label: 'text-only', finalText: 'x' });
    expect(applied.structuredOutput).toBe('{"a":1}');
  });
});

describe('recordedMsFor', () => {
  test('sums turn durations plus per turn overhead', () => {
    expect(recordedMsFor(makeScript())).toBe(150 + 2 * TURN_OVERHEAD_MS);
  });

  test('an empty script records only the overhead of zero turns', () => {
    const empty: ToolScript = { turns: [], finalText: 'done', checks: [] };
    expect(recordedMsFor(empty)).toBe(0);
  });

  test('the per turn overhead is 15 ms', () => {
    expect(TURN_OVERHEAD_MS).toBe(15);
  });
});

describe('runSuite', () => {
  test('rejects zero trials', () => {
    const outcome = runSuite('s', [makeTask()], { trials: 0, baseSeed: 1 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toBe('trials must be an integer of at least 1, got 0');
  });

  test('rejects fractional trials', () => {
    const outcome = runSuite('s', [makeTask()], { trials: 2.5, baseSeed: 1 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBe('trials must be an integer of at least 1, got 2.5');
    }
  });

  test('rejects a negative base seed', () => {
    const outcome = runSuite('s', [makeTask()], { trials: 1, baseSeed: -3 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBe('baseSeed must be a non-negative integer, got -3');
    }
  });

  test('produces one result per task and trial', () => {
    const tasks = [makeTask(), { ...makeTask(), id: 'task-02' }];
    const outcome = runSuite('s', tasks, { trials: 3, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.value.results).toHaveLength(6);
      expect(outcome.value.trials).toBe(3);
      expect(outcome.value.baseSeed).toBe(1);
      expect(outcome.value.suite).toBe('s');
    }
  });

  test('labels every trial with its seed and variant label', () => {
    const task = makeTask();
    const outcome = runSuite('s', [task], { trials: 4, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      for (const trial of outcome.value.results) {
        expect(trial.taskId).toBe('task-01');
        expect(trial.seed).toBe(seedFor('task-01', trial.trialIndex, 1));
        expect(trial.variantLabel).toBe('base');
        expect(trial.variantIndex).toBe(0);
      }
    }
  });

  test('marks a trial passed only when every verdict is true', () => {
    const task = makeTask();
    const outcome = runSuite('s', [task], { trials: 1, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      const trial = outcome.value.results[0];
      expect(trial.verdicts['tool-sequence']).toBe(true);
      expect(trial.verdicts['final-text']).toBe(true);
      expect(trial.passed).toBe(true);
    }
  });

  test('fails the trial when a check fails', () => {
    const broken: Check = { type: 'final-text', contains: 'not present' };
    const task: TaskSpec = {
      ...makeTask(),
      toolScript: { ...makeScript(), checks: [broken] },
    };
    const outcome = runSuite('s', [task], { trials: 1, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      const trial = outcome.value.results[0];
      expect(trial.verdicts['final-text']).toBe(false);
      expect(trial.passed).toBe(false);
    }
  });

  test('is byte identical across two invocations', () => {
    const first = runSuite('s', [makeTask()], { trials: 4, baseSeed: 1 });
    const second = runSuite('s', [makeTask()], { trials: 4, baseSeed: 1 });
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  test('a zero evidence suite reports zero tasks and pass^k 0', () => {
    const outcome = runSuite('empty', [], { trials: 4, baseSeed: 1 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.value.totals.tasks).toBe(0);
      expect(outcome.value.totals.passAtK).toBe(0);
      expect(outcome.value.flips).toEqual([]);
    }
  });

  test('accepts a custom judge', () => {
    const outcome = runSuite('s', [makeTask()], {
      trials: 1,
      baseSeed: 1,
      judge: () => ({ always: false }),
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.value.results[0].verdicts).toEqual({ always: false });
      expect(outcome.value.results[0].passed).toBe(false);
    }
  });
});
