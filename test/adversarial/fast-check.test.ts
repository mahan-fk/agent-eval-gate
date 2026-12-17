import { describe, test } from 'bun:test';
import * as fc from 'fast-check';
import { parseTasks } from '../../src/adapters/suite-io.ts';
import { agreementStats, rational } from '../../src/core/calibration.ts';
import { detectFlips, gateResults, passAtK } from '../../src/core/metrics.ts';
import { djb2, estimateTokens, runSuite, seedFor, variantIndexFor } from '../../src/core/replay.ts';
import type {
  CalibrationLabel,
  Check,
  GatePolicy,
  TaskSpec,
  TrialResult,
} from '../../src/core/types.ts';
import { DEFAULT_GATE_POLICY } from '../../src/core/types.ts';

const fcCheck = { numRuns: 30 } as const;
const fcMany = { numRuns: 100 } as const;

const POLICY: GatePolicy = DEFAULT_GATE_POLICY;

const toolNameArb = fc.integer({ min: 1, max: 8 }).map((n) => `tool-${n}`);

const argsArb = fc.dictionary(
  fc.stringMatching(/^[a-z]{1,3}$/),
  fc.option(fc.integer({ min: -5, max: 5 }), { nil: 0 }),
  { maxKeys: 3 },
);

const turnArb = fc.record({
  call: fc.record({ name: toolNameArb, args: argsArb }),
  output: fc.string({ minLength: 0, maxLength: 12 }),
  durationMs: fc.integer({ min: 0, max: 500 }),
});

const checkArb: fc.Arbitrary<Check> = fc.oneof(
  fc.record({
    type: fc.constant('tool-args' as const),
    calls: fc.array(fc.record({ name: toolNameArb, args: argsArb }), { maxLength: 3 }),
  }),
  fc.record({
    type: fc.constant('tool-sequence' as const),
    names: fc.array(toolNameArb, { maxLength: 3 }),
  }),
  fc.record({
    type: fc.constant('final-text' as const),
    contains: fc.string({ minLength: 1, maxLength: 8 }),
  }),
  fc.record({
    type: fc.constant('structured-output' as const),
    shape: fc.record({
      type: fc.constant('object' as const),
      required: fc.array(fc.string({ minLength: 1, maxLength: 3 }), { maxLength: 2 }),
    }),
  }),
);

const taskArb: fc.Arbitrary<TaskSpec> = fc.record({
  id: fc.stringMatching(/^task-[0-9]{1,2}$/),
  language: fc.constantFrom('en' as const, 'fa' as const),
  prompt: fc.string({ minLength: 1, maxLength: 24 }),
  toolScript: fc.record({
    turns: fc.array(turnArb, { maxLength: 3 }),
    finalText: fc.string({ minLength: 0, maxLength: 24 }),
    structuredOutput: fc.option(
      fc.jsonValue().map((value) => JSON.stringify(value)),
      { nil: undefined },
    ),
    checks: fc.array(checkArb, { maxLength: 3 }),
  }),
  variants: fc.array(
    fc.record({
      label: fc.stringMatching(/^v[0-9]$/),
      finalText: fc.option(fc.string({ minLength: 0, maxLength: 16 }), { nil: undefined }),
      structuredOutput: fc.option(
        fc.jsonValue().map((value) => JSON.stringify(value)),
        { nil: undefined },
      ),
    }),
    { maxLength: 2 },
  ),
});

type RawTrial = Omit<TrialResult, 'passed' | 'usage'> & {
  usage: { inputTokens: number; outputTokens: number };
};

const trialArb: fc.Arbitrary<RawTrial> = fc.record({
  taskId: fc.stringMatching(/^task-[0-9]{1,2}$/),
  language: fc.constantFrom('en' as const, 'fa' as const),
  trialIndex: fc.integer({ min: 0, max: 3 }),
  seed: fc.integer({ min: 0, max: 2147483647 }),
  variantIndex: fc.integer({ min: 0, max: 2 }),
  variantLabel: fc.constant('base'),
  verdicts: fc.dictionary(fc.stringMatching(/^[a-z-]{1,8}$/), fc.boolean(), { maxKeys: 3 }),
  usage: fc.record({
    inputTokens: fc.integer({ min: 1, max: 100 }),
    outputTokens: fc.integer({ min: 1, max: 100 }),
  }),
  costUsd: fc.double({ min: 0, max: 0.01 }),
  recordedMs: fc.integer({ min: 0, max: 1000 }),
});

function withDerivedFields(trial: RawTrial): TrialResult {
  return {
    ...trial,
    passed: Object.values(trial.verdicts).every((value) => value === true),
    usage: {
      inputTokens: trial.usage.inputTokens,
      outputTokens: trial.usage.outputTokens,
      totalTokens: trial.usage.inputTokens + trial.usage.outputTokens,
    },
  };
}

const labelArb: fc.Arbitrary<CalibrationLabel> = fc.record({
  taskId: fc.stringMatching(/^cal-[0-9]{1,3}$/),
  language: fc.constantFrom('en' as const, 'fa' as const),
  criterion: fc.constantFrom('tool-args', 'final-text', 'tool-sequence'),
  judgeVerdict: fc.boolean(),
  referenceVerdict: fc.boolean(),
});

describe('adversarial: seed math', () => {
  test('djb2 always returns a uint32 for arbitrary strings', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 32 }), (text) => {
        const hash = djb2(text);
        return Number.isInteger(hash) && hash >= 0 && hash <= 0xffffffff;
      }),
      fcMany,
    );
  });

  test('djb2 is a pure function of its input', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 32 }), (text) => {
        const first = djb2(text);
        const second = djb2(text);
        return first === second;
      }),
      fcMany,
    );
  });

  test('seedFor stays inside [0, 2^31) for any task, trial and base seed', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z-]{1,8}$/),
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: 2147483647 }),
        (taskId, trial, base) => {
          const seed = seedFor(taskId, trial, base);
          return seed >= 0 && seed < 2147483648;
        },
      ),
      fcMany,
    );
  });

  test('seedFor is injective in the trial index for fixed inputs', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z-]{1,8}$/),
        fc.integer({ min: 0, max: 50 }),
        (taskId, base) => {
          const seeds = new Set<number>();
          for (let trial = 0; trial < 10; trial++) seeds.add(seedFor(taskId, trial, base));
          return seeds.size === 10;
        },
      ),
      fcMany,
    );
  });

  test('variantIndexFor always lands inside [0, variantCount]', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2147483647 }),
        fc.integer({ min: 0, max: 5 }),
        (seed, count) => {
          const index = variantIndexFor(seed, count);
          return index >= 0 && index <= count;
        },
      ),
      fcMany,
    );
  });

  test('estimateTokens never returns zero or a non-integer', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 64 }), (text) => {
        const tokens = estimateTokens(text);
        return Number.isInteger(tokens) && tokens >= 1;
      }),
      fcMany,
    );
  });
});

describe('adversarial: determinism on hostile suites', () => {
  test('runSuite is byte identical across invocations on random suites', () => {
    fc.assert(
      fc.property(
        fc.array(taskArb, { maxLength: 4 }),
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 0, max: 1000 }),
        (tasks, trials, baseSeed) => {
          const first = runSuite('hostile', tasks, { trials, baseSeed });
          const second = runSuite('hostile', tasks, { trials, baseSeed });
          return JSON.stringify(first) === JSON.stringify(second);
        },
      ),
      fcCheck,
    );
  });

  test('runSuite never throws on hostile tasks and keeps invariants', () => {
    fc.assert(
      fc.property(
        fc.array(taskArb, { maxLength: 4 }),
        fc.integer({ min: 1, max: 3 }),
        (tasks, trials) => {
          const outcome = runSuite('hostile', tasks, { trials, baseSeed: 1 });
          if (!outcome.ok) return true;
          const { results } = outcome.value;
          if (results.length !== tasks.length * trials) return false;
          for (const trial of results) {
            if (typeof trial.passed !== 'boolean') return false;
            for (const verdict of Object.values(trial.verdicts)) {
              if (typeof verdict !== 'boolean') return false;
            }
            const allTrue = Object.values(trial.verdicts).every((value) => value === true);
            if (trial.passed !== allTrue) return false;
            if (!Number.isFinite(trial.costUsd) || trial.costUsd < 0) return false;
            if (!Number.isFinite(trial.recordedMs) || trial.recordedMs < 0) return false;
          }
          return true;
        },
      ),
      fcCheck,
    );
  });

  test('the same inputs through a seeded noise judge stay deterministic', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100000 }), taskArb, (seed, task) => {
        const first = runSuite('noisy', [task], { trials: 2, baseSeed: seed });
        const second = runSuite('noisy', [task], { trials: 2, baseSeed: seed });
        return JSON.stringify(first) === JSON.stringify(second);
      }),
      fcCheck,
    );
  });
});

describe('adversarial: metric NaN guards', () => {
  test('passAtK is always finite and inside [0, 1]', () => {
    fc.assert(
      fc.property(
        fc.array(trialArb, { maxLength: 12 }),
        fc.integer({ min: 1, max: 5 }),
        (raw, k) => {
          const results = raw.map((trial) => withDerivedFields(trial));
          const rate = passAtK(results, k);
          return Number.isFinite(rate) && rate >= 0 && rate <= 1;
        },
      ),
      fcCheck,
    );
  });

  test('passAtK never divides by zero on empty suites', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 8 }), (k) => Number.isFinite(passAtK([], k))),
      fcMany,
    );
  });

  test('rational never yields NaN for a zero denominator', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1000, max: 1000 }), (num) => {
        const r = rational(num, 0);
        return r.value === 0 && r.text === '0/1';
      }),
      fcMany,
    );
  });

  test('rational yields finite values for any non-zero denominator', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1000, max: 1000 }),
        fc.integer({ min: -1000, max: 1000 }).filter((den) => den !== 0),
        (num, den) => {
          const r = rational(num, den);
          return Number.isFinite(r.value);
        },
      ),
      fcMany,
    );
  });

  test('agreementStats cells are always finite with kappa at most 1', () => {
    fc.assert(
      fc.property(fc.array(labelArb, { maxLength: 24 }), (labels) => {
        const stats = agreementStats(labels);
        for (const cell of stats) {
          if (!Number.isFinite(cell.kappa.value)) return false;
          if (cell.kappa.value > 1 + 1e-9) return false;
          if (cell.agreementRate.value < 0 || cell.agreementRate.value > 1) return false;
          if (cell.agreements < 0 || cell.agreements > cell.n) return false;
        }
        return true;
      }),
      fcCheck,
    );
  });

  test('gateResults never throws and never returns a NaN pass^k', () => {
    fc.assert(
      fc.property(
        fc.array(trialArb, { maxLength: 8 }),
        fc.integer({ min: 1, max: 4 }),
        (raw, trials) => {
          const results = raw.map((trial) => withDerivedFields(trial));
          const suiteResults = {
            suite: 'hostile',
            trials,
            baseSeed: 1,
            results,
            flips: [],
            totals: {
              tasks: 0,
              passAtK: 0,
              failingTasks: [],
              totalInputTokens: 0,
              totalOutputTokens: 0,
              totalTokens: 0,
              totalCostUsd: 0,
              totalRecordedMs: 0,
            },
          };
          const verdict = gateResults(suiteResults, POLICY);
          return Number.isFinite(verdict.stats.passAtK);
        },
      ),
      fcCheck,
    );
  });
});

describe('adversarial: flip detection', () => {
  test('a flip in one direction is reported and its inverse is too', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z-]{1,8}$/),
        fc.integer({ min: 0, max: 2147483647 }),
        fc.stringMatching(/^[a-z-]{1,8}$/),
        fc.boolean(),
        (taskId, seed, criterion, first) => {
          const second = !first;
          const a: TrialResult[] = [
            {
              taskId,
              language: 'en',
              trialIndex: 0,
              seed,
              variantIndex: 0,
              variantLabel: 'base',
              verdicts: { [criterion]: first },
              passed: first,
              usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
              costUsd: 0,
              recordedMs: 0,
            },
          ];
          const b = a.map((trial) => ({
            ...trial,
            verdicts: { [criterion]: second },
            passed: second,
          }));
          const forward = detectFlips(a, b);
          const backward = detectFlips(b, a);
          return (
            forward.length === 1 &&
            backward.length === 1 &&
            forward[0].criterion === criterion &&
            backward[0].criterion === criterion
          );
        },
      ),
      fcCheck,
    );
  });

  test('identical runs never report flips', () => {
    fc.assert(
      fc.property(fc.array(trialArb, { maxLength: 8 }), (raw) => {
        const results = raw.map((trial) => withDerivedFields(trial));
        return detectFlips(results, results).length === 0;
      }),
      fcCheck,
    );
  });

  test('flip count never exceeds the total criteria in the second run', () => {
    fc.assert(
      fc.property(fc.array(trialArb, { maxLength: 8 }), (raw) => {
        const first = raw.map((trial) => withDerivedFields(trial));
        const second = first.map((trial) => ({
          ...trial,
          verdicts: Object.fromEntries(
            Object.entries(trial.verdicts).map(([key, value]) => [key, !value]),
          ),
        }));
        const flips = detectFlips(first, second);
        const criteriaInSecond = second.reduce(
          (total, trial) => total + Object.keys(trial.verdicts).length,
          0,
        );
        return flips.length <= criteriaInSecond;
      }),
      fcCheck,
    );
  });
});

describe('adversarial: hostile input parsing', () => {
  test('parseTasks never throws on arbitrary text', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 40 }), { maxLength: 4 }), (lines) => {
        try {
          parseTasks(lines.join('\n'));
          return true;
        } catch {
          return false;
        }
      }),
      fcCheck,
    );
  });

  test('parseTasks always returns ok or a string error, never a crash', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 64 }), (text) => {
        const outcome = parseTasks(text);
        return outcome.ok || typeof outcome.error === 'string';
      }),
      fcMany,
    );
  });
});
