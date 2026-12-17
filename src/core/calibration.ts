import type {
  AgreementStats,
  CalibrationLabel,
  CalibrationPolicy,
  CellPolicy,
  Rational,
} from './types.ts';

export function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const rest = x % y;
    x = y;
    y = rest;
  }
  return x;
}

export function rational(num: number, den: number): Rational {
  if (den === 0) {
    return { num: 0, den: 1, value: 0, text: '0/1' };
  }
  const divisor = gcd(num, den) || 1;
  const reducedNum = num / divisor;
  const reducedDen = den / divisor;
  return {
    num: reducedNum,
    den: reducedDen,
    value: num / den,
    text: `${reducedNum}/${reducedDen}`,
  };
}

export function cellKey(criterion: string, language: string): string {
  return `${criterion}|${language}`;
}

// Per criterion and language cell Cohen's kappa as an exact rational.
export function agreementStats(labels: CalibrationLabel[]): AgreementStats[] {
  const cells = new Map<string, CalibrationLabel[]>();
  for (const label of labels) {
    const key = cellKey(label.criterion, label.language);
    const list = cells.get(key);
    if (list) list.push(label);
    else cells.set(key, [label]);
  }
  const stats: AgreementStats[] = [];
  for (const [key, rows] of cells) {
    const [criterion, language] = key.split('|') as [string, 'en' | 'fa'];
    const n = rows.length;
    const agreements = rows.filter((row) => row.judgeVerdict === row.referenceVerdict).length;
    const judgePass = rows.filter((row) => row.judgeVerdict).length;
    const referencePass = rows.filter((row) => row.referenceVerdict).length;
    const judgeFail = n - judgePass;
    const referenceFail = n - referencePass;
    const expectedNum = judgePass * referencePass + judgeFail * referenceFail;
    const observedNum = agreements * n;
    const kappaNum = observedNum - expectedNum;
    const kappaDen = n * n - expectedNum;
    let kappa: Rational;
    if (kappaDen === 0) {
      // Degenerate marginals: perfect agreement is credited, anything else is zero.
      kappa = agreements === n ? rational(1, 1) : rational(0, 1);
    } else {
      kappa = rational(kappaNum, kappaDen);
    }
    stats.push({
      criterion,
      language,
      n,
      agreements,
      agreementRate: rational(agreements, n),
      kappa,
    });
  }
  stats.sort((a, b) => {
    if (a.criterion !== b.criterion) return a.criterion.localeCompare(b.criterion);
    return a.language.localeCompare(b.language);
  });
  return stats;
}

export function emitPolicy(stats: AgreementStats[], policy: CalibrationPolicy): CellPolicy[] {
  return stats.map((cell) => {
    if (cell.n < policy.minSamples) {
      return {
        criterion: cell.criterion,
        language: cell.language,
        verdict: 'BLOCKED',
        reason: `n ${cell.n} below minimum samples ${policy.minSamples}`,
      };
    }
    if (cell.kappa.value < policy.minKappa) {
      return {
        criterion: cell.criterion,
        language: cell.language,
        verdict: 'BLOCKED',
        reason: `kappa ${cell.kappa.value.toFixed(4)} below minimum ${policy.minKappa}`,
      };
    }
    return {
      criterion: cell.criterion,
      language: cell.language,
      verdict: 'ALLOWED',
      reason: `kappa ${cell.kappa.value.toFixed(4)} with n ${cell.n}`,
    };
  });
}
