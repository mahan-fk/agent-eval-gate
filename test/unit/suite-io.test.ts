import { describe, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  loadLabels,
  loadTasks,
  parseLabels,
  parseTasks,
  readResults,
  validateSuiteResults,
  writeResults,
} from '../../src/adapters/suite-io.ts';
import type { SuiteResults, TaskSpec } from '../../src/core/types.ts';

const FIXTURES = path.resolve(import.meta.dir, '../../fixtures');

function validTaskLine(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: 'task-01',
    language: 'en',
    prompt: 'Time in UTC now?',
    toolScript: {
      turns: [
        { call: { name: 'clock.now', args: { zone: 'utc' } }, output: '10:32', durationMs: 100 },
      ],
      finalText: 'It is 10:32 UTC.',
      checks: [{ type: 'final-text', contains: '10:32' }],
    },
    variants: [],
    ...overrides,
  });
}

function validSuiteResults(): SuiteResults {
  return {
    suite: 'demo',
    trials: 1,
    baseSeed: 1,
    results: [
      {
        taskId: 'task-01',
        language: 'en',
        trialIndex: 0,
        seed: 7,
        variantIndex: 0,
        variantLabel: 'base',
        verdicts: { 'final-text': true },
        passed: true,
        usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
        costUsd: 0.0000135,
        recordedMs: 115,
      },
    ],
    flips: [],
    totals: {
      tasks: 1,
      passAtK: 1,
      failingTasks: [],
      totalInputTokens: 10,
      totalOutputTokens: 20,
      totalTokens: 30,
      totalCostUsd: 0.0000135,
      totalRecordedMs: 115,
    },
  };
}

describe('parseTasks', () => {
  test('parses a valid task line', () => {
    const parsed = parseTasks(validTaskLine());
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value).toHaveLength(1);
      expect(parsed.value[0].id).toBe('task-01');
      expect(parsed.value[0].language).toBe('en');
    }
  });

  test('skips blank lines', () => {
    const parsed = parseTasks(`\n${validTaskLine()}\n\n`);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toHaveLength(1);
  });

  test('rejects invalid JSON with the line number', () => {
    const parsed = parseTasks(validTaskLine());
    expect(parsed.ok).toBe(true);
    const bad = parseTasks('{not json}');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain('line 1: invalid JSON');
  });

  test('rejects duplicate task ids', () => {
    const parsed = parseTasks(`${validTaskLine()}\n${validTaskLine()}`);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('duplicate task id task-01');
  });

  test('rejects a task that is not an object', () => {
    const parsed = parseTasks('42');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('task must be an object');
  });

  test('rejects an empty id', () => {
    const parsed = parseTasks(validTaskLine({ id: '' }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('id must be a non-empty string');
  });

  test('rejects an unknown language', () => {
    const parsed = parseTasks(validTaskLine({ language: 'fr' }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('language must be "en" or "fa"');
  });

  test('rejects an empty prompt', () => {
    const parsed = parseTasks(validTaskLine({ prompt: '' }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('prompt must be a non-empty string');
  });

  test('rejects turns that are not an array', () => {
    const parsed = parseTasks(
      validTaskLine({ toolScript: { turns: {}, finalText: 'x', checks: [] } }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('toolScript.turns must be an array');
  });

  test('rejects a turn without a call name', () => {
    const task = JSON.parse(validTaskLine()) as Record<string, unknown>;
    const toolScript = task.toolScript as Record<string, unknown>;
    (toolScript.turns as { call: Record<string, unknown> }[])[0].call = { name: '', args: {} };
    const parsed = parseTasks(JSON.stringify(task));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain('toolScript.turns[0].call.name must be a non-empty string');
    }
  });

  test('rejects a turn with non-object args', () => {
    const task = JSON.parse(validTaskLine()) as Record<string, unknown>;
    const toolScript = task.toolScript as Record<string, unknown>;
    (toolScript.turns as { call: Record<string, unknown> }[])[0].call = { name: 'x', args: [] };
    const parsed = parseTasks(JSON.stringify(task));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok)
      expect(parsed.error).toContain('toolScript.turns[0].call.args must be an object');
  });

  test('rejects a turn with a non-string output', () => {
    const task = JSON.parse(validTaskLine()) as Record<string, unknown>;
    const toolScript = task.toolScript as Record<string, unknown>;
    (toolScript.turns as { output: unknown }[])[0].output = 7;
    const parsed = parseTasks(JSON.stringify(task));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('toolScript.turns[0].output must be a string');
  });

  test('rejects a negative duration', () => {
    const task = JSON.parse(validTaskLine()) as Record<string, unknown>;
    const toolScript = task.toolScript as Record<string, unknown>;
    (toolScript.turns as { durationMs: unknown }[])[0].durationMs = -1;
    const parsed = parseTasks(JSON.stringify(task));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain(
        'toolScript.turns[0].durationMs must be a non-negative finite number',
      );
    }
  });

  test('rejects a missing final text', () => {
    const parsed = parseTasks(validTaskLine({ toolScript: { turns: [], checks: [] } }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('toolScript.finalText must be a string');
  });

  test('rejects a non-string structured output', () => {
    const task = JSON.parse(validTaskLine()) as Record<string, unknown>;
    const toolScript = task.toolScript as Record<string, unknown>;
    toolScript.structuredOutput = 12;
    const parsed = parseTasks(JSON.stringify(task));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain('toolScript.structuredOutput must be a string when present');
    }
  });

  test('rejects checks that are not an array', () => {
    const parsed = parseTasks(
      validTaskLine({ toolScript: { turns: [], finalText: 'x', checks: 1 } }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('toolScript.checks must be an array');
  });

  test('rejects an unknown check type', () => {
    const parsed = parseTasks(
      validTaskLine({ toolScript: { turns: [], finalText: 'x', checks: [{ type: 'magic' }] } }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('must be a known check type');
  });

  test('rejects a final-text check with an empty needle', () => {
    const parsed = parseTasks(
      validTaskLine({
        toolScript: { turns: [], finalText: 'x', checks: [{ type: 'final-text', contains: '' }] },
      }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain('toolScript.checks[0].contains must be a non-empty string');
    }
  });

  test('rejects a tool-args check with malformed calls', () => {
    const parsed = parseTasks(
      validTaskLine({
        toolScript: { turns: [], finalText: 'x', checks: [{ type: 'tool-args', calls: [{}] }] },
      }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain(
        'toolScript.checks[0].calls[0] must have a non-empty name and an args object',
      );
    }
  });

  test('rejects a tool-sequence check with non-string names', () => {
    const parsed = parseTasks(
      validTaskLine({
        toolScript: { turns: [], finalText: 'x', checks: [{ type: 'tool-sequence', names: [1] }] },
      }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain(
        'toolScript.checks[0].names must be an array of non-empty strings',
      );
    }
  });

  test('rejects a structured-output check without a shape', () => {
    const parsed = parseTasks(
      validTaskLine({
        toolScript: { turns: [], finalText: 'x', checks: [{ type: 'structured-output' }] },
      }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain(
        'toolScript.checks[0].shape must be an object shape with a required array',
      );
    }
  });

  test('rejects variants that are not an array', () => {
    const parsed = parseTasks(validTaskLine({ variants: 'no' }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('variants must be an array');
  });

  test('rejects a variant without a label', () => {
    const parsed = parseTasks(validTaskLine({ variants: [{ finalText: 'x' }] }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('variants[0].label must be a non-empty string');
  });

  test('rejects a variant with a non-string final text', () => {
    const parsed = parseTasks(validTaskLine({ variants: [{ label: 'v', finalText: 3 }] }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain('variants[0].finalText must be a string when present');
    }
  });

  test('accepts a task with a structured output variant', () => {
    const parsed = parseTasks(
      validTaskLine({
        variants: [{ label: 'alt', structuredOutput: '{"invoiceId":"INV-1"}' }],
      }),
    );
    expect(parsed.ok).toBe(true);
  });

  test('aggregates problems from multiple lines', () => {
    const parsed = parseTasks('bad json\nalso not json');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain('line 1');
      expect(parsed.error).toContain('line 2');
    }
  });
});

describe('loadTasks', () => {
  test('reads the shipped stable suite', () => {
    const parsed = loadTasks(path.join(FIXTURES, 'suites', 'stable'));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value).toHaveLength(8);
      expect(parsed.value.map((task) => task.id)).toEqual([
        'task-01',
        'task-02',
        'task-03',
        'task-04',
        'task-05',
        'task-06',
        'task-07',
        'task-08',
      ]);
      const languages = parsed.value.map((task) => task.language);
      expect(languages.filter((language) => language === 'en')).toHaveLength(5);
      expect(languages.filter((language) => language === 'fa')).toHaveLength(3);
    }
  });

  test('the stable suite contains a Persian weather task with a Persian needle', () => {
    const parsed = loadTasks(path.join(FIXTURES, 'suites', 'stable'));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const tehran = parsed.value.find((task) => task.id === 'task-02') as TaskSpec;
      expect(tehran.language).toBe('fa');
      expect(tehran.toolScript.checks).toContainEqual({ type: 'final-text', contains: 'تهران' });
    }
  });

  test('fails for a missing directory', () => {
    const parsed = loadTasks(path.join(FIXTURES, 'does-not-exist'));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('cannot read suite');
  });

  test('fails for a directory without tasks.jsonl', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeg-suite-'));
    const parsed = loadTasks(dir);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('cannot read suite');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('validateSuiteResults and readResults', () => {
  test('accepts a valid results object', () => {
    expect(validateSuiteResults(validSuiteResults())).toEqual([]);
  });

  test('rejects results that are not an object', () => {
    expect(validateSuiteResults(null)).toEqual(['results must be an object']);
  });

  test('collects every missing field', () => {
    const problems = validateSuiteResults({});
    expect(problems.some((problem) => problem.includes('suite must be a non-empty string'))).toBe(
      true,
    );
    expect(
      problems.some((problem) => problem.includes('trials must be an integer of at least 1')),
    ).toBe(true);
    expect(
      problems.some((problem) => problem.includes('baseSeed must be a non-negative integer')),
    ).toBe(true);
    expect(problems.some((problem) => problem.includes('results must be an array'))).toBe(true);
    expect(problems.some((problem) => problem.includes('flips must be an array'))).toBe(true);
    expect(problems.some((problem) => problem.includes('totals must be an object'))).toBe(true);
  });

  test('rejects a trial with non-boolean verdicts', () => {
    const suite = validSuiteResults();
    (suite.results[0].verdicts as Record<string, unknown>).final_text = 'yes';
    const problems = validateSuiteResults(suite);
    expect(
      problems.some((problem) => problem.includes('verdicts must be an object of booleans')),
    ).toBe(true);
  });

  test('rejects a trial with zero usage tokens', () => {
    const suite = validSuiteResults();
    suite.results[0].usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
    const problems = validateSuiteResults(suite);
    expect(
      problems.some((problem) => problem.includes('usage.inputTokens must be a positive integer')),
    ).toBe(true);
  });

  test('rejects out-of-range totals', () => {
    const suite = validSuiteResults();
    suite.totals.passAtK = 1.5;
    const problems = validateSuiteResults(suite);
    expect(
      problems.some((problem) => problem.includes('passAtK must be a number between 0 and 1')),
    ).toBe(true);
  });

  test('readResults reads the shipped flaky run', () => {
    const parsed = readResults(path.join(FIXTURES, 'flaky', 'first-run.json'));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.suite).toBe('fixtures/flaky');
      expect(parsed.value.results).toHaveLength(2);
    }
  });

  test('readResults rejects invalid JSON', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeg-results-'));
    const file = path.join(dir, 'bad.json');
    fs.writeFileSync(file, '{oops', 'utf8');
    const parsed = readResults(file);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('invalid JSON');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('readResults reports missing files', () => {
    const parsed = readResults(path.join(FIXTURES, 'nope.json'));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('cannot read results');
  });

  test('writeResults round trips through readResults', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeg-roundtrip-'));
    const file = path.join(dir, 'out.json');
    const suite = validSuiteResults();
    expect(writeResults(file, suite).ok).toBe(true);
    const parsed = readResults(file);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toEqual(suite);
    const text = fs.readFileSync(file, 'utf8');
    expect(text.endsWith('\n')).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('writeResults reports unwritable paths', () => {
    const outcome = writeResults('/definitely/not/a/dir/out.json', validSuiteResults());
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain('cannot write results');
  });
});

describe('parseLabels and loadLabels', () => {
  test('parses valid label lines', () => {
    const text = [
      JSON.stringify({
        taskId: 'cal-001',
        language: 'en',
        criterion: 'tool-args',
        judgeVerdict: true,
        referenceVerdict: true,
      }),
    ].join('\n');
    const parsed = parseLabels(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toHaveLength(1);
  });

  test('rejects a row with a non-boolean verdict', () => {
    const parsed = parseLabels(
      JSON.stringify({
        taskId: 'cal-001',
        language: 'en',
        criterion: 'tool-args',
        judgeVerdict: 'yes',
        referenceVerdict: true,
      }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('judgeVerdict must be a boolean');
  });

  test('rejects a row with an empty task id', () => {
    const parsed = parseLabels(
      JSON.stringify({
        taskId: '',
        language: 'fa',
        criterion: 'final-text',
        judgeVerdict: false,
        referenceVerdict: false,
      }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('taskId must be a non-empty string');
  });

  test('rejects invalid JSON lines with line numbers', () => {
    const parsed = parseLabels('not json');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('line 1: invalid JSON');
  });

  test('loads the shipped calibration labels', () => {
    const parsed = loadLabels(path.join(FIXTURES, 'calibration', 'labels.jsonl'));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toHaveLength(96);
  });

  test('fails for a missing labels file', () => {
    const parsed = loadLabels(path.join(FIXTURES, 'nope.jsonl'));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('cannot read labels');
  });
});
