import { describe, expect, test } from 'bun:test';
import {
  createLiveLlmJudge,
  type JudgeContextParams,
  judgeTrial,
  withNoise,
} from '../../src/adapters/judge.ts';
import type { Check, ToolScript } from '../../src/core/types.ts';

const context: JudgeContextParams = {
  taskId: 'task-01',
  seed: 7,
  trialIndex: 0,
  variantIndex: 0,
};

function script(overrides: Partial<ToolScript> = {}): ToolScript {
  return {
    turns: [
      {
        call: { name: 'weather.lookup', args: { city: 'Tehran' } },
        output: 'Tehran: 22C sunny',
        durationMs: 110,
      },
      {
        call: { name: 'convert.c', args: { c: 22, to: 'f' } },
        output: '72F',
        durationMs: 100,
      },
    ],
    finalText: 'Tehran today is 22 degrees and sunny.',
    checks: [],
    ...overrides,
  };
}

describe('tool-args check', () => {
  const argsCheck: Check = {
    type: 'tool-args',
    calls: [
      { name: 'weather.lookup', args: { city: 'Tehran' } },
      { name: 'convert.c', args: { c: 22, to: 'f' } },
    ],
  };

  test('passes when names and arguments match exactly', () => {
    const verdicts = judgeTrial(script({ checks: [argsCheck] }), context);
    expect(verdicts['tool-args']).toBe(true);
  });

  test('passes when trailing calls were dropped: the one-directional quirk', () => {
    const dropped: Check = {
      type: 'tool-args',
      calls: [
        { name: 'weather.lookup', args: { city: 'Tehran' } },
        { name: 'convert.c', args: { c: 22, to: 'f' } },
        { name: 'translate.to', args: { text: 't', to: 'fa' } },
      ],
    };
    const verdicts = judgeTrial(script({ checks: [dropped] }), context);
    expect(verdicts['tool-args']).toBe(true);
  });

  test('fails when the agent executed an unexpected extra call', () => {
    const executed = script({
      turns: [...script().turns, { call: { name: 'extra', args: {} }, output: 'x', durationMs: 1 }],
      checks: [argsCheck],
    });
    const verdicts = judgeTrial(executed, context);
    expect(verdicts['tool-args']).toBe(false);
  });

  test('fails on a wrong tool name', () => {
    const wrongName: Check = {
      type: 'tool-args',
      calls: [
        { name: 'weather.search', args: { city: 'Tehran' } },
        { name: 'convert.c', args: { c: 22, to: 'f' } },
      ],
    };
    const verdicts = judgeTrial(script({ checks: [wrongName] }), context);
    expect(verdicts['tool-args']).toBe(false);
  });

  test('fails on a wrong argument value', () => {
    const wrongArgs: Check = {
      type: 'tool-args',
      calls: [
        { name: 'weather.lookup', args: { city: 'Paris' } },
        { name: 'convert.c', args: { c: 22, to: 'f' } },
      ],
    };
    const verdicts = judgeTrial(script({ checks: [wrongArgs] }), context);
    expect(verdicts['tool-args']).toBe(false);
  });

  test('compares nested argument objects deeply', () => {
    const nestedExecuted = script({
      turns: [
        {
          call: {
            name: 'weather.lookup',
            args: { city: 'Tehran', opts: { unit: 'c', days: [1, 2] } },
          },
          output: 'ok',
          durationMs: 1,
        },
        { call: { name: 'convert.c', args: { c: 22, to: 'f' } }, output: '72F', durationMs: 1 },
      ],
    });
    const shallowCheck: Check = {
      type: 'tool-args',
      calls: [{ name: 'weather.lookup', args: { city: 'Tehran' } }],
    };
    expect(judgeTrial({ ...nestedExecuted, checks: [shallowCheck] }, context)['tool-args']).toBe(
      false,
    );
    const deepCheck: Check = {
      type: 'tool-args',
      calls: [
        {
          name: 'weather.lookup',
          args: { city: 'Tehran', opts: { days: [1, 2], unit: 'c' } },
        },
        { name: 'convert.c', args: { c: 22, to: 'f' } },
      ],
    };
    expect(judgeTrial({ ...nestedExecuted, checks: [deepCheck] }, context)['tool-args']).toBe(true);
    const wrongDeepCheck: Check = {
      type: 'tool-args',
      calls: [
        {
          name: 'weather.lookup',
          args: { city: 'Tehran', opts: { days: [1, 3], unit: 'c' } },
        },
        { name: 'convert.c', args: { c: 22, to: 'f' } },
      ],
    };
    expect(judgeTrial({ ...nestedExecuted, checks: [wrongDeepCheck] }, context)['tool-args']).toBe(
      false,
    );
  });

  test('distinguishes arrays from objects in argument comparison', () => {
    const executed = script({
      turns: [
        { call: { name: 'db.query', args: { params: ['A', 'B'] } }, output: 'ok', durationMs: 1 },
      ],
    });
    const objectVersion: Check = {
      type: 'tool-args',
      calls: [{ name: 'db.query', args: { params: { 0: 'A', 1: 'B' } } }],
    };
    const arrayVersion: Check = {
      type: 'tool-args',
      calls: [{ name: 'db.query', args: { params: ['A', 'B'] } }],
    };
    expect(judgeTrial({ ...executed, checks: [objectVersion] }, context)['tool-args']).toBe(false);
    expect(judgeTrial({ ...executed, checks: [arrayVersion] }, context)['tool-args']).toBe(true);
  });
});

describe('tool-sequence check', () => {
  test('passes on the exact tool name sequence', () => {
    const verdicts = judgeTrial(
      script({ checks: [{ type: 'tool-sequence', names: ['weather.lookup', 'convert.c'] }] }),
      context,
    );
    expect(verdicts['tool-sequence']).toBe(true);
  });

  test('fails on the wrong order', () => {
    const verdicts = judgeTrial(
      script({ checks: [{ type: 'tool-sequence', names: ['convert.c', 'weather.lookup'] }] }),
      context,
    );
    expect(verdicts['tool-sequence']).toBe(false);
  });

  test('catches a dropped trailing call where tool-args would pass', () => {
    const executed = script({
      turns: [script().turns[0]],
      checks: [{ type: 'tool-sequence', names: ['weather.lookup', 'convert.c'] }],
    });
    const verdicts = judgeTrial(executed, context);
    expect(verdicts['tool-sequence']).toBe(false);
  });

  test('catches an unexpected extra call', () => {
    const executed = script({
      turns: [...script().turns, { call: { name: 'extra', args: {} }, output: 'x', durationMs: 1 }],
      checks: [{ type: 'tool-sequence', names: ['weather.lookup', 'convert.c'] }],
    });
    expect(judgeTrial(executed, context)['tool-sequence']).toBe(false);
  });

  test('an empty expected sequence only passes an empty script', () => {
    expect(
      judgeTrial(script({ turns: [], checks: [{ type: 'tool-sequence', names: [] }] }), context)[
        'tool-sequence'
      ],
    ).toBe(true);
    expect(
      judgeTrial(script({ checks: [{ type: 'tool-sequence', names: [] }] }), context)[
        'tool-sequence'
      ],
    ).toBe(false);
  });
});

describe('final-text check', () => {
  test('passes when the final text contains the needle', () => {
    const verdicts = judgeTrial(
      script({ checks: [{ type: 'final-text', contains: '22 degrees' }] }),
      context,
    );
    expect(verdicts['final-text']).toBe(true);
  });

  test('fails when the needle is absent', () => {
    const verdicts = judgeTrial(
      script({ checks: [{ type: 'final-text', contains: 'rain' }] }),
      context,
    );
    expect(verdicts['final-text']).toBe(false);
  });

  test('matches Persian text with a Persian needle', () => {
    const persian = script({
      finalText: 'هوای تهران امروز ۲۲ درجه و آفتابی است.',
      checks: [{ type: 'final-text', contains: 'تهران' }],
    });
    expect(judgeTrial(persian, context)['final-text']).toBe(true);
  });

  test('does not match a Persian needle in English text', () => {
    const mixed = script({
      finalText: 'Tehran today is 22 degrees and sunny.',
      checks: [{ type: 'final-text', contains: 'تهران' }],
    });
    expect(judgeTrial(mixed, context)['final-text']).toBe(false);
  });
});

describe('structured-output check', () => {
  test('passes when every required key is defined', () => {
    const verdicts = judgeTrial(
      script({
        structuredOutput: '{"invoiceId":"INV-2043","total":128.5}',
        checks: [
          {
            type: 'structured-output',
            shape: { type: 'object', required: ['invoiceId', 'total'] },
          },
        ],
      }),
      context,
    );
    expect(verdicts['structured-output']).toBe(true);
  });

  test('fails when a required key is missing', () => {
    const verdicts = judgeTrial(
      script({
        structuredOutput: '{"invoiceId":"INV-2043"}',
        checks: [
          {
            type: 'structured-output',
            shape: { type: 'object', required: ['invoiceId', 'total'] },
          },
        ],
      }),
      context,
    );
    expect(verdicts['structured-output']).toBe(false);
  });

  test('fails on invalid JSON', () => {
    const verdicts = judgeTrial(
      script({
        structuredOutput: '{"invoiceId":',
        checks: [{ type: 'structured-output', shape: { type: 'object', required: ['invoiceId'] } }],
      }),
      context,
    );
    expect(verdicts['structured-output']).toBe(false);
  });

  test('fails when the output is not an object', () => {
    const verdicts = judgeTrial(
      script({
        structuredOutput: '["invoiceId"]',
        checks: [{ type: 'structured-output', shape: { type: 'object', required: ['invoiceId'] } }],
      }),
      context,
    );
    expect(verdicts['structured-output']).toBe(false);
  });

  test('fails when no structured output was recorded', () => {
    const verdicts = judgeTrial(
      script({
        checks: [{ type: 'structured-output', shape: { type: 'object', required: ['x'] } }],
      }),
      context,
    );
    expect(verdicts['structured-output']).toBe(false);
  });

  test('a Persian structured output passes a matching shape', () => {
    const verdicts = judgeTrial(
      script({
        structuredOutput: '{"shop":"کتابفروشی مرکزی","total":940000}',
        checks: [
          { type: 'structured-output', shape: { type: 'object', required: ['shop', 'total'] } },
        ],
      }),
      context,
    );
    expect(verdicts['structured-output']).toBe(true);
  });
});

describe('judgeTrial', () => {
  test('keys verdicts by check type', () => {
    const verdicts = judgeTrial(
      script({
        checks: [
          { type: 'tool-sequence', names: ['weather.lookup', 'convert.c'] },
          { type: 'final-text', contains: 'Tehran' },
        ],
      }),
      context,
    );
    expect(Object.keys(verdicts).sort()).toEqual(['final-text', 'tool-sequence']);
    expect(verdicts).toEqual({ 'tool-sequence': true, 'final-text': true });
  });

  test('an empty script with no checks is a vacuous pass', () => {
    const verdicts = judgeTrial(script({ turns: [], finalText: '' }), context);
    expect(verdicts).toEqual({});
    expect(Object.values(verdicts).every((value) => value === true)).toBe(true);
  });

  test('a failing criterion reports false', () => {
    const verdicts = judgeTrial(
      script({ checks: [{ type: 'final-text', contains: 'rain' }] }),
      context,
    );
    expect(verdicts['final-text']).toBe(false);
  });

  test('a repeated criterion stays false once it fails', () => {
    const verdicts = judgeTrial(
      script({
        checks: [
          { type: 'final-text', contains: 'Tehran' },
          { type: 'final-text', contains: 'rain' },
        ],
      }),
      context,
    );
    expect(verdicts['final-text']).toBe(false);
  });

  test('a repeated criterion stays true when both pass', () => {
    const verdicts = judgeTrial(
      script({
        checks: [
          { type: 'final-text', contains: 'Tehran' },
          { type: 'final-text', contains: 'sunny' },
        ],
      }),
      context,
    );
    expect(verdicts['final-text']).toBe(true);
  });
});

describe('withNoise', () => {
  test('is deterministic for the same inputs', () => {
    const judge = withNoise(7, 8);
    const s = script({ checks: [{ type: 'final-text', contains: 'Tehran' }] });
    const first = judge(s, context);
    const second = judge(s, context);
    expect(first).toEqual(second);
  });

  test('only downgrades passing verdicts, never upgrades failures', () => {
    const judge = withNoise(12345, 3);
    const s = script({
      checks: [
        { type: 'final-text', contains: 'missing needle' },
        { type: 'tool-sequence', names: ['weather.lookup'] },
      ],
    });
    for (let seed = 0; seed < 32; seed++) {
      const verdicts = judge(s, { ...context, seed });
      expect(verdicts['final-text']).toBe(false);
    }
  });

  test('a failing verdict can never be noised back to true', () => {
    const judge = withNoise(1, 2);
    const s = script({ checks: [{ type: 'final-text', contains: 'rain' }] });
    for (let seed = 0; seed < 24; seed++) {
      expect(judge(s, { ...context, seed })['final-text']).toBe(false);
    }
  });

  test('mod 1 kills every passing verdict', () => {
    const judge = withNoise(0, 1);
    const s = script({ checks: [{ type: 'final-text', contains: 'Tehran' }] });
    expect(judge(s, context)).toEqual({ 'final-text': false });
  });

  test('a large modulus leaves passing verdicts intact', () => {
    const judge = withNoise(0, 1 << 30);
    const s = script({ checks: [{ type: 'final-text', contains: 'Tehran' }] });
    expect(judge(s, context)).toEqual({ 'final-text': true });
  });

  test('noise depends on the closure seed, task and criterion', () => {
    const s = script({ checks: [{ type: 'final-text', contains: 'Tehran' }] });
    const outcomes = new Set<boolean>();
    for (let seed = 0; seed < 64; seed++) {
      const judge = withNoise(seed, 8);
      outcomes.add(judge(s, context)['final-text'] ?? false);
    }
    expect(outcomes.size).toBe(2);
  });

  test('the same noise seed never changes its verdict between judges', () => {
    const s = script({ checks: [{ type: 'final-text', contains: 'Tehran' }] });
    for (let seed = 0; seed < 16; seed++) {
      expect(withNoise(seed, 8)(s, context)).toEqual(withNoise(seed, 8)(s, context));
    }
  });
});

describe('createLiveLlmJudge', () => {
  test('fails without an API key in the environment', () => {
    const saved = process.env.AGENT_EVAL_GATE_LLM_KEY;
    delete process.env.AGENT_EVAL_GATE_LLM_KEY;
    const outcome = createLiveLlmJudge();
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBe(
        'AGENT_EVAL_GATE_LLM_KEY is not set: live LLM judge requires an API key',
      );
    }
    if (saved !== undefined) process.env.AGENT_EVAL_GATE_LLM_KEY = saved;
  });

  test('returns a judge that documents the integration point when a key exists', () => {
    process.env.AGENT_EVAL_GATE_LLM_KEY = 'test-key';
    const outcome = createLiveLlmJudge();
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      const s = script({ checks: [{ type: 'final-text', contains: 'Tehran' }] });
      expect(() => outcome.value(s, context)).toThrow(
        'live LLM judge is an integration point, no network calls in this harness',
      );
    }
    delete process.env.AGENT_EVAL_GATE_LLM_KEY;
  });
});
