import { describe, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { agreementStats, cellKey, emitPolicy, gcd, rational } from '../../src/core/calibration.ts';
import type { CalibrationLabel } from '../../src/core/types.ts';
import { DEFAULT_GATE_POLICY } from '../../src/core/types.ts';

const FIXTURES = path.resolve(import.meta.dir, '../../fixtures');

function label(
  taskId: string,
  criterion: string,
  language: 'en' | 'fa',
  judge: boolean,
  reference: boolean,
): CalibrationLabel {
  return {
    taskId,
    language,
    criterion,
    judgeVerdict: judge,
    referenceVerdict: reference,
  };
}

describe('gcd', () => {
  test('computes the greatest common divisor', () => {
    expect(gcd(12, 8)).toBe(4);
    expect(gcd(7, 13)).toBe(1);
    expect(gcd(100, 100)).toBe(100);
  });

  test('handles zero operands', () => {
    expect(gcd(0, 0)).toBe(0);
    expect(gcd(0, 5)).toBe(5);
    expect(gcd(5, 0)).toBe(5);
  });

  test('works with negative operands via absolute values', () => {
    expect(gcd(-12, 8)).toBe(4);
    expect(gcd(-3, -9)).toBe(3);
  });
});

describe('rational', () => {
  test('reduces fractions to lowest terms', () => {
    const r = rational(6, 8);
    expect(r.num).toBe(3);
    expect(r.den).toBe(4);
    expect(r.text).toBe('3/4');
    expect(r.value).toBeCloseTo(0.75, 15);
  });

  test('keeps already reduced fractions', () => {
    expect(rational(27, 43)).toMatchObject({ num: 27, den: 43, text: '27/43' });
  });

  test('a zero denominator collapses to 0/1 instead of NaN', () => {
    const r = rational(5, 0);
    expect(r.num).toBe(0);
    expect(r.den).toBe(1);
    expect(r.value).toBe(0);
    expect(r.text).toBe('0/1');
  });

  test('supports negative numerators', () => {
    const r = rational(-10, 4);
    expect(r.text).toBe('-5/2');
    expect(r.value).toBe(-2.5);
  });

  test('never returns NaN for a non-zero denominator', () => {
    const r = rational(7, 13);
    expect(Number.isNaN(r.value)).toBe(false);
  });
});

describe('cellKey', () => {
  test('joins criterion and language with a pipe', () => {
    expect(cellKey('tool-args', 'fa')).toBe('tool-args|fa');
  });
});

describe('agreementStats', () => {
  test('returns an empty list for no labels', () => {
    expect(agreementStats([])).toEqual([]);
  });

  test('computes exact rational kappa for a simple cell', () => {
    const labels = [
      label('t1', 'tool-args', 'en', true, true),
      label('t2', 'tool-args', 'en', false, false),
    ];
    const stats = agreementStats(labels);
    expect(stats).toHaveLength(1);
    const cell = stats[0];
    expect(cell.n).toBe(2);
    expect(cell.agreements).toBe(2);
    expect(cell.kappa.text).toBe('1/1');
    expect(cell.kappa.value).toBe(1);
    expect(cell.agreementRate.text).toBe('1/1');
  });

  test('computes kappa 1/3 for the 16/24 agreement cell', () => {
    const labels: CalibrationLabel[] = [];
    for (let i = 0; i < 8; i++) labels.push(label(`t${i}`, 'tool-args', 'fa', true, true));
    for (let i = 0; i < 4; i++) labels.push(label(`t${i}`, 'tool-args', 'fa', true, false));
    for (let i = 0; i < 4; i++) labels.push(label(`t${i}`, 'tool-args', 'fa', false, true));
    for (let i = 0; i < 8; i++) labels.push(label(`t${i}`, 'tool-args', 'fa', false, false));
    const stats = agreementStats(labels);
    expect(stats[0].n).toBe(24);
    expect(stats[0].agreements).toBe(16);
    expect(stats[0].agreementRate.text).toBe('2/3');
    expect(stats[0].kappa.text).toBe('1/3');
    expect(stats[0].kappa.value).toBeCloseTo(0.3333333333, 10);
  });

  test('computes kappa 27/43 for the 20/24 agreement cell', () => {
    const labels: CalibrationLabel[] = [];
    for (let i = 0; i < 6; i++) labels.push(label(`t${i}`, 'tool-args', 'en', true, true));
    for (let i = 0; i < 3; i++) labels.push(label(`t${i}`, 'tool-args', 'en', true, false));
    for (let i = 0; i < 1; i++) labels.push(label(`t${i}`, 'tool-args', 'en', false, true));
    for (let i = 0; i < 14; i++) labels.push(label(`t${i}`, 'tool-args', 'en', false, false));
    const cell = agreementStats(labels)[0];
    expect(cell.agreements).toBe(20);
    expect(cell.agreementRate.text).toBe('5/6');
    expect(cell.kappa.text).toBe('27/43');
    expect(cell.kappa.value).toBeCloseTo(0.6279069767, 10);
  });

  test('degenerate marginals with full agreement credit kappa 1', () => {
    const labels = [
      label('t1', 'final-text', 'en', true, true),
      label('t2', 'final-text', 'en', true, true),
    ];
    expect(agreementStats(labels)[0].kappa.text).toBe('1/1');
  });

  test('degenerate marginals with disagreement credit kappa 0', () => {
    const labels = [
      label('t1', 'final-text', 'en', true, true),
      label('t2', 'final-text', 'en', true, false),
    ];
    const cell = agreementStats(labels)[0];
    expect(cell.kappa.text).toBe('0/1');
    expect(cell.kappa.value).toBe(0);
  });

  test('splits cells by criterion and language', () => {
    const labels = [
      label('t1', 'tool-args', 'en', true, true),
      label('t2', 'tool-args', 'fa', true, true),
      label('t3', 'final-text', 'en', false, false),
    ];
    const stats = agreementStats(labels);
    expect(stats).toHaveLength(3);
    expect(stats.map((cell) => cellKey(cell.criterion, cell.language)).sort()).toEqual([
      'final-text|en',
      'tool-args|en',
      'tool-args|fa',
    ]);
  });

  test('sorts cells by criterion then language', () => {
    const labels = [
      label('t1', 'tool-args', 'fa', true, true),
      label('t2', 'final-text', 'en', true, true),
      label('t3', 'tool-args', 'en', true, true),
      label('t4', 'final-text', 'fa', true, true),
    ];
    const keys = agreementStats(labels).map((cell) => cellKey(cell.criterion, cell.language));
    expect(keys).toEqual(['final-text|en', 'final-text|fa', 'tool-args|en', 'tool-args|fa']);
  });

  test('matches the shipped expected.json cell for cell', () => {
    const text = fs.readFileSync(path.join(FIXTURES, 'calibration', 'expected.json'), 'utf8');
    interface ExpectedCell {
      criterion: string;
      language: 'en' | 'fa';
      n: number;
      agreements: number;
      agreementRate: string;
      agreementRateValue: number;
      kappa: string;
      kappaValue: number;
      verdict: 'ALLOWED' | 'BLOCKED';
    }
    const expected = (JSON.parse(text) as { cells: ExpectedCell[] }).cells;
    const labelsText = fs.readFileSync(path.join(FIXTURES, 'calibration', 'labels.jsonl'), 'utf8');
    const labels = labelsText
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as CalibrationLabel);
    const stats = agreementStats(labels);
    const policies = emitPolicy(stats, DEFAULT_GATE_POLICY.calibration);
    expect(labels).toHaveLength(96);
    expect(stats).toHaveLength(4);
    for (let i = 0; i < expected.length; i++) {
      const want = expected[i];
      const cell = stats[i];
      expect(cell.criterion).toBe(want.criterion);
      expect(cell.language).toBe(want.language);
      expect(cell.n).toBe(want.n);
      expect(cell.agreements).toBe(want.agreements);
      expect(cell.agreementRate.text).toBe(want.agreementRate);
      expect(Math.abs(cell.agreementRate.value - want.agreementRateValue)).toBeLessThan(1e-9);
      expect(cell.kappa.text).toBe(want.kappa);
      expect(Math.abs(cell.kappa.value - want.kappaValue)).toBeLessThan(1e-9);
      expect(policies[i].verdict).toBe(want.verdict);
    }
  });
});

describe('emitPolicy', () => {
  test('blocks cells below the sample minimum', () => {
    const labels = [label('t1', 'tool-args', 'en', true, true)];
    const [cell] = emitPolicy(agreementStats(labels), { minKappa: 0.6, minSamples: 20 });
    expect(cell.verdict).toBe('BLOCKED');
    expect(cell.reason).toBe('n 1 below minimum samples 20');
  });

  test('blocks cells below the kappa minimum', () => {
    const labels: CalibrationLabel[] = [];
    for (let i = 0; i < 8; i++) labels.push(label(`t${i}`, 'tool-args', 'fa', true, true));
    for (let i = 0; i < 4; i++) labels.push(label(`t${i}`, 'tool-args', 'fa', true, false));
    for (let i = 0; i < 4; i++) labels.push(label(`t${i}`, 'tool-args', 'fa', false, true));
    for (let i = 0; i < 8; i++) labels.push(label(`t${i}`, 'tool-args', 'fa', false, false));
    const [cell] = emitPolicy(agreementStats(labels), { minKappa: 0.6, minSamples: 20 });
    expect(cell.verdict).toBe('BLOCKED');
    expect(cell.reason).toBe('kappa 0.3333 below minimum 0.6');
  });

  test('allows cells with enough samples and kappa', () => {
    const labels: CalibrationLabel[] = [];
    for (let i = 0; i < 15; i++) labels.push(label(`t${i}`, 'final-text', 'en', true, true));
    for (let i = 0; i < 1; i++) labels.push(label(`t${i}`, 'final-text', 'en', true, false));
    for (let i = 0; i < 8; i++) labels.push(label(`t${i}`, 'final-text', 'en', false, false));
    const [cell] = emitPolicy(agreementStats(labels), { minKappa: 0.6, minSamples: 20 });
    expect(cell.verdict).toBe('ALLOWED');
    expect(cell.reason).toBe('kappa 0.9091 with n 24');
  });

  test('keeps the cell order of the stats input', () => {
    const labels = [
      label('t1', 'tool-args', 'en', true, true),
      label('t2', 'final-text', 'fa', true, true),
    ];
    const policies = emitPolicy(agreementStats(labels), { minKappa: 0.6, minSamples: 20 });
    expect(policies.map((cell) => cellKey(cell.criterion, cell.language))).toEqual([
      'final-text|fa',
      'tool-args|en',
    ]);
  });

  test('the default calibration policy matches the shipped constants', () => {
    expect(DEFAULT_GATE_POLICY.calibration.minKappa).toBe(0.6);
    expect(DEFAULT_GATE_POLICY.calibration.minSamples).toBe(20);
  });
});
