// Generates every fixture under fixtures/ from the core modules so that the
// recorded token, cost and time totals are exact and self verifying.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseTasks, writeResults } from '../src/adapters/suite-io.ts';
import { agreementStats, emitPolicy } from '../src/core/calibration.ts';
import { detectFlips, gateResults } from '../src/core/metrics.ts';
import {
  applyVariant,
  estimateTokens,
  recordedMsFor,
  runSuite,
  serializeTrialInputs,
  serializeTrialOutputs,
} from '../src/core/replay.ts';
import type {
  CalibrationLabel,
  Check,
  TaskSpec,
  TaskVariant,
  ToolScript,
  TrialResult,
} from '../src/core/types.ts';
import { DEFAULT_GATE_POLICY } from '../src/core/types.ts';

const ROOT = path.resolve(import.meta.dir, '..');
const FIXTURES = path.join(ROOT, 'fixtures');

// Suite level targets at k=4 with the default base seed 1:
// 1632 input tokens, 2744 output tokens, 4376 total tokens, 0.001891 USD, 12072 ms.
const INPUT_TOKEN_TOTAL = 408;
const OUTPUT_TOKEN_TOTAL = 686;
const MS_TARGETS: Record<string, number> = {
  'task-01': 377,
  'task-02': 377,
  'task-03': 377,
  'task-04': 378,
  'task-05': 377,
  'task-06': 377,
  'task-07': 378,
  'task-08': 377,
};

function turn(
  name: string,
  args: Record<string, unknown>,
  output: string,
  durationMs: number,
): ToolScript['turns'][number] {
  return { call: { name, args }, output, durationMs };
}

function task(
  id: string,
  language: 'en' | 'fa',
  prompt: string,
  toolScript: ToolScript,
  variants: TaskVariant[],
): TaskSpec {
  return { id, language, prompt, toolScript, variants };
}

function script(
  turns: ToolScript['turns'],
  finalText: string,
  checks: Check[],
  structuredOutput?: string,
): ToolScript {
  return structuredOutput === undefined
    ? { turns, finalText, checks }
    : { turns, finalText, structuredOutput, checks };
}

function buildStableTasks(): TaskSpec[] {
  return [
    task(
      'task-01',
      'en',
      'Time in UTC now?',
      script(
        [
          turn('clock.now', { zone: 'utc' }, '2026-12-17T10:32:00Z', 173),
          turn('format.time', { iso: 'T' }, '10:32 UTC', 174),
        ],
        'It is 10:32 UTC right now. Reading taken from the UTC clock source.',
        [
          { type: 'tool-sequence', names: ['clock.now', 'format.time'] },
          { type: 'final-text', contains: '10:32 UTC' },
        ],
      ),
      [
        {
          label: 'alt-phrasing',
          finalText: 'The current time is 10:32 UTC. The value came from the UTC clock.',
        },
      ],
    ),
    task(
      'task-02',
      'fa',
      'هوای تهران امروز چقدر است؟',
      script(
        [
          turn('weather.lookup', { city: 'Tehran' }, 'Tehran: 22C sunny', 110),
          turn('convert.c', { c: 22, to: 'f' }, '72F', 111),
          turn('translate.to', { text: 't', to: 'fa' }, 'تهران: ۲۲ درجه آفتابی', 111),
        ],
        'هوای تهران امروز ۲۲ درجه و آفتابی است. احتمال بارش صفر است.',
        [
          {
            type: 'tool-args',
            calls: [
              { name: 'weather.lookup', args: { city: 'Tehran' } },
              { name: 'convert.c', args: { c: 22, to: 'f' } },
              { name: 'translate.to', args: { text: 't', to: 'fa' } },
            ],
          },
          { type: 'final-text', contains: 'تهران' },
        ],
      ),
      [
        {
          label: 'fa-alt',
          finalText: 'امروز در تهران هوا آفتابی و ۲۲ درجه است. باد ملایمی می‌وزد.',
        },
      ],
    ),
    task(
      'task-03',
      'en',
      'Convert 72 kg and 180 cm.',
      script(
        [
          turn('convert.mass', { kg: 72, to: 'lb' }, '158.73 lb', 173),
          turn('convert.length', { cm: 180, to: 'ft' }, '5.91 ft', 174),
        ],
        '72 kilograms is 158.73 pounds and 180 centimeters is 5.91 feet.',
        [
          {
            type: 'tool-args',
            calls: [
              { name: 'convert.mass', args: { kg: 72, to: 'lb' } },
              { name: 'convert.length', args: { cm: 180, to: 'ft' } },
            ],
          },
        ],
      ),
      [
        {
          label: 'alt-order-text',
          finalText: 'Converted: 158.73 pounds for 72 kilograms, 5.91 feet for 180 centimeters.',
        },
      ],
    ),
    task(
      'task-04',
      'en',
      'Sum Acme Q3 invoices.',
      script(
        [
          turn('db.connect', { dsn: 'db' }, 'session 84 open', 79),
          turn('db.query', { sql: 'sum q3', params: ['A'] }, 'total 4120.50', 80),
          turn('db.query', { sql: 'count', params: ['A'] }, 'count 3', 79),
          turn('db.close', {}, 'session 84 closed', 80),
        ],
        'Acme Q3 invoices total 4120.50 USD across 3 invoices. The session was closed.',
        [{ type: 'tool-sequence', names: ['db.connect', 'db.query', 'db.query', 'db.close'] }],
      ),
      [],
    ),
    task(
      'task-05',
      'en',
      'Weather in Paris today?',
      script(
        [
          turn('weather.lookup', { city: 'Paris' }, 'Paris: 18C light rain', 100),
          turn('convert.c', { c: 18, to: 'f' }, '64F', 116),
          turn('translate.to', { text: 'P', to: 'fr' }, 'Paris 18C pluie legere', 116),
        ],
        'Weather in Paris today: 18C with light rain. Wind 9 km/h, humidity 78 percent.',
        [{ type: 'final-text', contains: 'Paris' }],
      ),
      [],
    ),
    task(
      'task-06',
      'fa',
      'قیمت دلار آمریکا امروز چقدر است؟',
      script(
        [
          turn('rates.fetch', { base: 'USD', quote: 'IRR' }, 'USD/IRR 845000', 167),
          turn('translate.to', { text: 'r', to: 'fa' }, 'دلار ۸۴۵۰۰۰ تومان', 180),
        ],
        'قیمت دلار امروز ۸۴۵۰۰۰ تومان است و بازار آرام بود.',
        [
          { type: 'final-text', contains: 'دلار' },
          {
            type: 'tool-args',
            calls: [
              { name: 'rates.fetch', args: { base: 'USD', quote: 'IRR' } },
              { name: 'translate.to', args: { text: 'r', to: 'fa' } },
            ],
          },
        ],
      ),
      [],
    ),
    task(
      'task-07',
      'en',
      'Extract invoice id and total.',
      script(
        [
          turn('docs.extract', { doc: 'rcpt-2043' }, 'INV-2043 total 128.50', 111),
          turn('json.build', { f: ['a', 'b'] }, 'built 2 fields', 111),
          turn('validate.shape', { s: 'v1' }, 'ok', 111),
        ],
        'Invoice INV-2043 totals 128.50 USD. Fields match schema invoice-v1.',
        [
          {
            type: 'structured-output',
            shape: { type: 'object', required: ['invoiceId', 'total'] },
          },
        ],
        '{"invoiceId":"INV-2043","total":128.5,"currency":"USD"}',
      ),
      [],
    ),
    task(
      'task-08',
      'fa',
      'رسید فروشگاه را استخراج کن.',
      script(
        [
          turn('docs.extract', { doc: 'rsd-8891' }, 'shop مرکزی total 940000', 110),
          turn('json.build', { f: ['a', 'b'] }, 'built 2 fields', 110),
          turn('validate.shape', { s: 'v1' }, 'ok', 112),
        ],
        'رسید کتابفروشی مرکزی استخراج شد. مبلغ کل ۹۴۰۰۰۰ تومان است.',
        [
          {
            type: 'structured-output',
            shape: { type: 'object', required: ['shop', 'total'] },
          },
          { type: 'final-text', contains: 'رسید' },
        ],
        '{"shop":"کتابفروشی مرکزی","total":940000,"currency":"IRR"}',
      ),
      [],
    ),
  ];
}

function naturalOutputTokens(spec: TaskSpec): number {
  const values = [
    estimateTokens(serializeTrialOutputs(spec.toolScript)),
    ...spec.variants.map((variant) =>
      estimateTokens(serializeTrialOutputs(applyVariant(spec.toolScript, variant))),
    ),
  ];
  return Math.max(...values);
}

function padRecording(spec: TaskSpec, target: number): void {
  const padBase = (recording: ToolScript) => {
    const current = estimateTokens(serializeTrialOutputs(recording));
    if (current > target) {
      throw new Error(`${spec.id} output tokens ${current} over target ${target}`);
    }
    recording.finalText += '.'.repeat(4 * (target - current));
  };
  padBase(spec.toolScript);
  for (const variant of spec.variants) {
    if (variant.finalText === undefined) continue;
    const applied = applyVariant(spec.toolScript, variant);
    const current = estimateTokens(serializeTrialOutputs(applied));
    if (current > target) {
      throw new Error(`${spec.id} variant tokens ${current} over target ${target}`);
    }
    variant.finalText += '.'.repeat(4 * (target - current));
  }
}

function balanceInputs(tasks: TaskSpec[]): void {
  let sum = 0;
  for (const spec of tasks) sum += estimateTokens(serializeTrialInputs(spec, spec.toolScript));
  if (sum > INPUT_TOKEN_TOTAL) {
    throw new Error(`natural input tokens ${sum} exceed the suite budget ${INPUT_TOKEN_TOTAL}`);
  }
  let index = 0;
  while (sum < INPUT_TOKEN_TOTAL) {
    tasks[index % tasks.length].prompt += '....';
    sum++;
    index++;
  }
  let check = 0;
  for (const spec of tasks) check += estimateTokens(serializeTrialInputs(spec, spec.toolScript));
  if (check !== INPUT_TOKEN_TOTAL) {
    throw new Error(`input tokens landed at ${check}, wanted ${INPUT_TOKEN_TOTAL}`);
  }
}

function balanceOutputs(tasks: TaskSpec[]): number[] {
  const targets = tasks.map((spec) => naturalOutputTokens(spec));
  let sum = targets.reduce((a, b) => a + b, 0);
  if (sum > OUTPUT_TOKEN_TOTAL) {
    throw new Error(`natural output tokens ${sum} exceed the suite budget ${OUTPUT_TOKEN_TOTAL}`);
  }
  let index = 0;
  while (sum < OUTPUT_TOKEN_TOTAL) {
    targets[index % tasks.length]++;
    sum++;
    index++;
  }
  tasks.forEach((spec, taskIndex) => {
    padRecording(spec, targets[taskIndex]);
  });
  return targets;
}

function main(): void {
  const stable = buildStableTasks();
  balanceInputs(stable);
  balanceOutputs(stable);
  for (const spec of stable) {
    const actual = recordedMsFor(spec.toolScript);
    if (actual !== MS_TARGETS[spec.id]) {
      throw new Error(
        `${spec.id} recordedMs ${actual} does not match target ${MS_TARGETS[spec.id]}`,
      );
    }
  }

  const stable4 = runSuite('fixtures/suites/stable', stable, { trials: 4, baseSeed: 1 });
  if (!stable4.ok) throw new Error(stable4.error);
  if (stable4.value.totals.passAtK !== 1) {
    const failed = stable4.value.results
      .filter((t) => !t.passed)
      .map((t) => `${t.taskId}/${t.variantLabel}`);
    throw new Error(`stable suite must pass all trials, failing: ${failed.join(', ')}`);
  }
  if (stable4.value.totals.totalTokens !== 4376) {
    throw new Error(`stable tokens ${stable4.value.totals.totalTokens}, wanted 4376`);
  }
  if (stable4.value.totals.totalInputTokens !== 1632) {
    throw new Error('stable input tokens must be 1632');
  }
  if (stable4.value.totals.totalOutputTokens !== 2744) {
    throw new Error('stable output tokens must be 2744');
  }
  if (Math.abs(stable4.value.totals.totalCostUsd - 0.0018912) > 1e-12) {
    throw new Error(`stable cost ${stable4.value.totals.totalCostUsd}, wanted 0.0018912`);
  }
  if (stable4.value.totals.totalRecordedMs !== 12072) {
    throw new Error(`stable ms ${stable4.value.totals.totalRecordedMs}, wanted 12072`);
  }
  const stable8 = runSuite('fixtures/suites/stable', stable, { trials: 8, baseSeed: 1 });
  if (!stable8.ok) throw new Error(stable8.error);
  if (stable8.value.totals.passAtK !== 1) throw new Error('stable k=8 must pass all trials');
  if (stable8.value.totals.totalTokens !== 8752) throw new Error('stable k=8 tokens must be 8752');
  if (stable8.value.totals.totalRecordedMs !== 24144) {
    throw new Error('stable k=8 ms must be 24144');
  }

  const regressed = structuredClone(stable);
  const task05 = regressed.find((spec) => spec.id === 'task-05');
  if (!task05) throw new Error('task-05 missing');
  task05.variants = [
    {
      label: 'wrong-city',
      finalText: 'Weather in Lyon today: 18C with light rain. Wind 9 km/h, humidity 78 percent.',
    },
  ];
  padRecording(task05, naturalOutputTokens(task05));

  const regressed4 = runSuite('fixtures/suites/regressed', regressed, { trials: 4, baseSeed: 1 });
  if (!regressed4.ok) throw new Error(regressed4.error);
  if (regressed4.value.totals.passAtK !== 0.875) {
    throw new Error(`regressed pass^k ${regressed4.value.totals.passAtK}, wanted 0.875`);
  }
  if (
    regressed4.value.totals.failingTasks.length !== 1 ||
    regressed4.value.totals.failingTasks[0].taskId !== 'task-05' ||
    regressed4.value.totals.failingTasks[0].passed !== 2
  ) {
    throw new Error('regressed must fail exactly task-05 with 2 of 4 trials');
  }
  const regressed8 = runSuite('fixtures/suites/regressed', regressed, { trials: 8, baseSeed: 1 });
  if (!regressed8.ok) throw new Error(regressed8.error);
  if (regressed8.value.totals.passAtK !== 0.875) throw new Error('regressed k=8 must be 0.875');
  const task05passing = regressed8.value.results.filter(
    (t) => t.taskId === 'task-05' && t.passed,
  ).length;
  if (task05passing !== 4) throw new Error(`task-05 k=8 passing ${task05passing}, wanted 4`);
  const labels05 = regressed4.value.results
    .filter((t) => t.taskId === 'task-05')
    .map((t) => t.variantLabel);
  if (labels05.filter((l) => l === 'wrong-city').length !== 2) {
    throw new Error(`task-05 variant labels ${labels05.join(',')}, wanted two wrong-city picks`);
  }
  if (
    regressed4.value.totals.totalTokens !== 4376 ||
    regressed4.value.totals.totalRecordedMs !== 12072
  ) {
    throw new Error('regressed totals must match the padded stable totals');
  }

  fs.mkdirSync(path.join(FIXTURES, 'suites', 'stable'), { recursive: true });
  fs.mkdirSync(path.join(FIXTURES, 'suites', 'regressed'), { recursive: true });
  fs.mkdirSync(path.join(FIXTURES, 'flaky'), { recursive: true });
  fs.mkdirSync(path.join(FIXTURES, 'calibration'), { recursive: true });
  const stableText = `${stable.map((spec) => JSON.stringify(spec)).join('\n')}\n`;
  const regressedText = `${regressed.map((spec) => JSON.stringify(spec)).join('\n')}\n`;
  fs.writeFileSync(path.join(FIXTURES, 'suites', 'stable', 'tasks.jsonl'), stableText, 'utf8');
  fs.writeFileSync(
    path.join(FIXTURES, 'suites', 'regressed', 'tasks.jsonl'),
    regressedText,
    'utf8',
  );

  for (const [name, text, expected] of [
    ['stable', stableText, stable],
    ['regressed', regressedText, regressed],
  ] as const) {
    const parsed = parseTasks(text);
    if (!parsed.ok) throw new Error(`${name} round trip failed: ${parsed.error}`);
    if (JSON.stringify(parsed.value) !== JSON.stringify(expected)) {
      throw new Error(`${name} round trip changed the suite`);
    }
  }

  // Calibration labels: 96 rows, 24 per criterion and language cell, with joint
  // counts chosen so that kappa is an exact rational per cell.
  const CELLS = [
    { criterion: 'tool-args', language: 'en' as const, pp: 6, pf: 3, fp: 1, ff: 14 },
    { criterion: 'tool-args', language: 'fa' as const, pp: 8, pf: 4, fp: 4, ff: 8 },
    { criterion: 'final-text', language: 'en' as const, pp: 15, pf: 1, fp: 0, ff: 8 },
    { criterion: 'final-text', language: 'fa' as const, pp: 14, pf: 1, fp: 1, ff: 8 },
  ];
  const queues = CELLS.map((cell) => {
    const rows: { judge: boolean; reference: boolean }[] = [];
    for (let i = 0; i < cell.pp; i++) rows.push({ judge: true, reference: true });
    for (let i = 0; i < cell.pf; i++) rows.push({ judge: true, reference: false });
    for (let i = 0; i < cell.fp; i++) rows.push({ judge: false, reference: true });
    for (let i = 0; i < cell.ff; i++) rows.push({ judge: false, reference: false });
    return rows;
  });
  const labels: CalibrationLabel[] = [];
  let counter = 1;
  for (let round = 0; round < 24; round++) {
    CELLS.forEach((cell, cellIndex) => {
      const row = queues[cellIndex][round];
      if (!row) return;
      labels.push({
        taskId: `cal-${String(counter).padStart(3, '0')}`,
        language: cell.language,
        criterion: cell.criterion,
        judgeVerdict: row.judge,
        referenceVerdict: row.reference,
      });
      counter++;
    });
  }
  if (labels.length !== 96) throw new Error(`label count ${labels.length}, wanted 96`);
  const stats = agreementStats(labels);
  const expectedFractions = new Map([
    ['tool-args|en', '27/43'],
    ['tool-args|fa', '1/3'],
    ['final-text|en', '10/11'],
    ['final-text|fa', '37/45'],
  ]);
  const expectedKappaValues = new Map([
    ['tool-args|en', 0.6279069767],
    ['tool-args|fa', 0.3333333333],
    ['final-text|en', 0.9090909091],
    ['final-text|fa', 0.8222222222],
  ]);
  const policies = emitPolicy(stats, DEFAULT_GATE_POLICY.calibration);
  for (const cell of stats) {
    const key = `${cell.criterion}|${cell.language}`;
    const fraction = expectedFractions.get(key);
    if (!fraction) throw new Error(`unexpected cell ${key}`);
    if (cell.kappa.text !== fraction) {
      throw new Error(`${key} kappa ${cell.kappa.text}, wanted ${fraction}`);
    }
    if (Math.abs(cell.kappa.value - (expectedKappaValues.get(key) ?? 0)) > 1e-9) {
      throw new Error(`${key} kappa value ${cell.kappa.value} off`);
    }
    if (cell.n !== 24) throw new Error(`${key} n ${cell.n}, wanted 24`);
  }
  const expectedCells = stats.map((cell, index) => ({
    criterion: cell.criterion,
    language: cell.language,
    n: cell.n,
    agreements: cell.agreements,
    agreementRate: cell.agreementRate.text,
    agreementRateValue: Math.round(cell.agreementRate.value * 1e10) / 1e10,
    kappa: cell.kappa.text,
    kappaValue: Math.round(cell.kappa.value * 1e10) / 1e10,
    verdict: policies[index].verdict,
  }));
  fs.writeFileSync(
    path.join(FIXTURES, 'calibration', 'labels.jsonl'),
    `${labels.map((label) => JSON.stringify(label)).join('\n')}\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(FIXTURES, 'calibration', 'expected.json'),
    `${JSON.stringify({ cells: expectedCells }, null, 2)}\n`,
    'utf8',
  );

  // Flaky pair: two result files that only show a flip when compared.
  const trialA: TrialResult = {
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
    recordedMs: 123,
  };
  const trialB: TrialResult = {
    taskId: 'task-02',
    language: 'fa',
    trialIndex: 0,
    seed: 11,
    variantIndex: 0,
    variantLabel: 'base',
    verdicts: { 'final-text': true },
    passed: true,
    usage: { inputTokens: 12, outputTokens: 24, totalTokens: 36 },
    costUsd: 0.0000162,
    recordedMs: 200,
  };
  const flippedA = structuredClone(trialA);
  flippedA.verdicts['tool-args'] = false;
  flippedA.passed = false;
  const firstRun = {
    suite: 'fixtures/flaky',
    trials: 1,
    baseSeed: 0,
    results: [trialA, trialB],
    flips: [],
    totals: {
      tasks: 2,
      passAtK: 1,
      failingTasks: [],
      totalInputTokens: 22,
      totalOutputTokens: 44,
      totalTokens: 66,
      totalCostUsd: 0.0000297,
      totalRecordedMs: 323,
    },
  };
  const secondRun = {
    suite: 'fixtures/flaky',
    trials: 1,
    baseSeed: 0,
    results: [flippedA, trialB],
    flips: [],
    totals: {
      tasks: 2,
      passAtK: 0.5,
      failingTasks: [{ taskId: 'task-01', passed: 0, trials: 1 }],
      totalInputTokens: 22,
      totalOutputTokens: 44,
      totalTokens: 66,
      totalCostUsd: 0.0000297,
      totalRecordedMs: 323,
    },
  };
  const flips = detectFlips(firstRun.results, secondRun.results);
  if (
    flips.length !== 1 ||
    flips[0].line !== 'task task-01 seed 7 criterion tool-args: true then false'
  ) {
    throw new Error(`flaky pair flip line mismatch: ${JSON.stringify(flips)}`);
  }
  if (!gateResults(firstRun, DEFAULT_GATE_POLICY).ok) {
    throw new Error('first run alone must gate clean');
  }
  const flakyVerdict = gateResults(firstRun, DEFAULT_GATE_POLICY, { flakyRun: secondRun });
  if (flakyVerdict.ok) throw new Error('flaky pair comparison must fail the gate');
  const firstWrite = writeResults(path.join(FIXTURES, 'flaky', 'first-run.json'), firstRun);
  if (!firstWrite.ok) throw new Error(firstWrite.error);
  const secondWrite = writeResults(path.join(FIXTURES, 'flaky', 'second-run.json'), secondRun);
  if (!secondWrite.ok) throw new Error(secondWrite.error);

  console.log(
    `stable k=4: tokens ${stable4.value.totals.totalTokens} cost ${stable4.value.totals.totalCostUsd.toFixed(7)} ms ${stable4.value.totals.totalRecordedMs}`,
  );
  console.log(
    `regressed k=4: tokens ${regressed4.value.totals.totalTokens} cost ${regressed4.value.totals.totalCostUsd.toFixed(7)} ms ${regressed4.value.totals.totalRecordedMs}`,
  );
  console.log(
    `labels: ${labels.length} rows, cells: ${stats.map((c) => `${c.criterion}/${c.language}=${c.kappa.text}`).join(' ')}`,
  );
  console.log('fixtures generated and verified');
}

main();
