// Release gate for agent-eval-gate. Self-contained: only node:child_process
// spawnSync, node:fs, node:path and the project's own modules. Every check
// prints [PASS] or [FAIL] with details; the exit code is 0 only when all
// checks are green.
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadLabels } from '../src/adapters/suite-io.ts';
import { agreementStats, emitPolicy } from '../src/core/calibration.ts';
import { DEFAULT_GATE_POLICY } from '../src/core/types.ts';

const ROOT = path.resolve(import.meta.dir, '..');
const GATE_TMP = path.join(ROOT, '.gate-tmp');
const MIN_TESTS = 190;
const MIN_COVERAGE = 85;

interface CommandOutcome {
  status: number;
  output: string;
}

function run(args: string[], options: { cwd?: string } = {}): CommandOutcome {
  const spawned = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    cwd: options.cwd ?? ROOT,
    timeout: 180000,
  });
  return {
    status: spawned.status ?? -1,
    output: `${spawned.stdout ?? ''}${spawned.stderr ?? ''}`,
  };
}

function runBunScript(script: string, args: string[] = []): CommandOutcome {
  return run(['run', script, ...args]);
}

const failures: string[] = [];

function report(index: number, name: string, ok: boolean, details: string): void {
  const tag = ok ? '[PASS]' : '[FAIL]';
  console.log(`${tag} ${index}. ${name}`);
  for (const line of details.split('\n').filter((entry) => entry.length > 0)) {
    console.log(`       ${line}`);
  }
  if (!ok) failures.push(`${index}. ${name}`);
}

function walk(dir: string, suffix: string): string[] {
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full, suffix));
    else if (entry.name.endsWith(suffix)) found.push(full);
  }
  return found;
}

function checkOne(): boolean {
  const outcome = runBunScript('lint');
  if (outcome.status === 0) {
    report(1, 'biome check', true, 'bun run lint exited 0');
    return true;
  }
  report(1, 'biome check', false, `bun run lint exited ${outcome.status}`);
  return false;
}

function checkTwo(): boolean {
  const outcome = runBunScript('typecheck');
  if (outcome.status === 0) {
    report(2, 'typescript --noEmit', true, 'bun run typecheck exited 0');
    return true;
  }
  report(2, 'typescript --noEmit', false, `bun run typecheck exited ${outcome.status}`);
  return false;
}

function checkThree(): boolean {
  const outcome = run(['test']);
  const ranMatch = outcome.output.match(/Ran (\d+) tests/);
  const failMatch = outcome.output.match(/\s(\d+) fail\b/);
  const ran = ranMatch ? Number.parseInt(ranMatch[1], 10) : -1;
  const failed = failMatch ? Number.parseInt(failMatch[1], 10) : -1;
  if (outcome.status === 0 && ran >= MIN_TESTS && failed === 0) {
    report(
      3,
      `bun test >= ${MIN_TESTS} and 0 fail`,
      true,
      `Ran ${ran} tests, ${failed} fail, exit 0`,
    );
    return true;
  }
  report(
    3,
    `bun test >= ${MIN_TESTS} and 0 fail`,
    false,
    `exit ${outcome.status}, Ran ${ran} tests, ${failed} fail (need >= ${MIN_TESTS} tests and 0 fail)`,
  );
  return false;
}

function checkFour(): boolean {
  const outcome = run(['test', '--coverage']);
  const rowPattern = /^ (src\/\S+)\s*\|\s*(\d+(?:\.\d+)?)\s*\|\s*(\d+(?:\.\d+)?)/gm;
  const table = new Map<string, { funcs: number; lines: number }>();
  for (const match of outcome.output.matchAll(rowPattern)) {
    table.set(match[1], { funcs: Number.parseFloat(match[2]), lines: Number.parseFloat(match[3]) });
  }
  if (table.size === 0) {
    report(
      4,
      'coverage >= 85% lines and funcs on every src/ file',
      false,
      'no coverage table rows parsed',
    );
    return false;
  }
  const srcFiles = walk(path.join(ROOT, 'src'), '.ts').map((file) =>
    path.relative(ROOT, file).replaceAll(path.sep, '/'),
  );
  const details: string[] = [];
  let ok = true;
  const testSources = walk(path.join(ROOT, 'test'), '.ts').map((file) =>
    fs.readFileSync(file, 'utf8'),
  );
  const spawnedCliExercised = testSources.some((source) => source.includes('spawnSync'));
  for (const file of srcFiles) {
    const row = table.get(file);
    if (!row) {
      const exercisedBySpawns = file.startsWith('src/cli/') && spawnedCliExercised;
      if (exercisedBySpawns) {
        details.push(`${file}: absent from in-process table, exercised via spawned CLI tests`);
      } else {
        ok = false;
        details.push(
          `${file}: absent from the coverage table and not exercised via spawned CLI tests`,
        );
      }
      continue;
    }
    if (row.lines < MIN_COVERAGE || row.funcs < MIN_COVERAGE) {
      ok = false;
      details.push(
        `${file}: funcs ${row.funcs.toFixed(2)}%, lines ${row.lines.toFixed(2)}% (need >= ${MIN_COVERAGE}% both)`,
      );
    } else {
      details.push(`${file}: funcs ${row.funcs.toFixed(2)}%, lines ${row.lines.toFixed(2)}%`);
    }
  }
  report(
    4,
    `coverage >= ${MIN_COVERAGE}% lines and funcs on every src/ file`,
    ok,
    details.join('\n'),
  );
  return ok;
}

function checkFive(): boolean {
  const details: string[] = [];
  let ok = true;
  fs.rmSync(GATE_TMP, { recursive: true, force: true });
  fs.mkdirSync(GATE_TMP, { recursive: true });
  const cli = ['run', 'src/cli/index.ts'];

  const stableRun = run([
    ...cli,
    'run',
    'fixtures/suites/stable',
    '--trials',
    '4',
    '--out',
    path.join(GATE_TMP, 'stable4.json'),
  ]);
  if (stableRun.status !== 0) {
    ok = false;
    details.push(`stable run exited ${stableRun.status}`);
  } else {
    const stableGate = run([...cli, 'gate', path.join(GATE_TMP, 'stable4.json')]);
    if (stableGate.status === 0 && stableGate.output.includes('GATE OK')) {
      details.push('stable: run exit 0, gate exit 0 (GATE OK)');
    } else {
      ok = false;
      details.push(`stable gate exited ${stableGate.status}: ${stableGate.output.trim()}`);
    }
  }

  const regressedRun = run([
    ...cli,
    'run',
    'fixtures/suites/regressed',
    '--trials',
    '4',
    '--out',
    path.join(GATE_TMP, 'regressed4.json'),
  ]);
  if (regressedRun.status !== 0) {
    ok = false;
    details.push(`regressed run exited ${regressedRun.status}`);
  } else {
    const regressedGate = run([...cli, 'gate', path.join(GATE_TMP, 'regressed4.json')]);
    if (
      regressedGate.status === 1 &&
      regressedGate.output.includes('task-05') &&
      regressedGate.output.includes('pass^k 0.8750 below minimum 1')
    ) {
      details.push('regressed: run exit 0, gate exit 1 naming task-05');
    } else {
      ok = false;
      details.push(
        `regressed gate: exit ${regressedGate.status}, output: ${regressedGate.output.trim()}`,
      );
    }
  }

  const calibrate = run([...cli, 'calibrate', 'fixtures/calibration/labels.jsonl']);
  if (calibrate.status === 0 && /tool-args fa 24 0\.6667 0\.3333 BLOCKED/.test(calibrate.output)) {
    details.push('calibrate: exit 0 with tool-args fa 24 0.6667 0.3333 BLOCKED');
  } else {
    ok = false;
    details.push(`calibrate: exit ${calibrate.status}, output: ${calibrate.output.trim()}`);
  }

  report(5, 'two-suite acceptance via the real CLI', ok, details.join('\n'));
  return ok;
}

function checkSix(): boolean {
  const details: string[] = [];
  const labels = loadLabels(path.join(ROOT, 'fixtures', 'calibration', 'labels.jsonl'));
  if (!labels.ok) {
    report(6, 'calibration oracle matches expected.json', false, labels.error);
    return false;
  }
  const expected = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'fixtures', 'calibration', 'expected.json'), 'utf8'),
  ) as {
    cells: {
      criterion: string;
      language: string;
      n: number;
      agreements: number;
      agreementRateValue: number;
      kappaValue: number;
      verdict: string;
    }[];
  };
  const stats = agreementStats(labels.value);
  const policies = emitPolicy(stats, DEFAULT_GATE_POLICY.calibration);
  let ok = stats.length === expected.cells.length;
  if (!ok) details.push(`cell count ${stats.length}, expected ${expected.cells.length}`);
  for (let i = 0; i < expected.cells.length; i++) {
    const want = expected.cells[i];
    const cell = stats[i];
    const policy = policies[i];
    if (!cell || !policy) {
      ok = false;
      details.push(`missing cell ${want.criterion}/${want.language}`);
      continue;
    }
    const cellOk =
      cell.criterion === want.criterion &&
      cell.language === want.language &&
      cell.n === want.n &&
      cell.agreements === want.agreements &&
      Math.abs(cell.agreementRate.value - want.agreementRateValue) < 1e-9 &&
      Math.abs(cell.kappa.value - want.kappaValue) < 1e-9 &&
      policy.verdict === want.verdict;
    if (!cellOk) {
      ok = false;
      details.push(
        `${want.criterion}/${want.language}: got kappa ${cell.kappa.value}, n ${cell.n}, verdict ${policy.verdict}`,
      );
    } else {
      details.push(
        `${cell.criterion}/${cell.language} kappa ${cell.kappa.value.toFixed(10)} matches`,
      );
    }
  }
  report(6, 'calibration oracle matches expected.json', ok, details.join('\n'));
  return ok;
}

function checkSeven(): boolean {
  const details: string[] = [];
  const bench = runBunScript('bench');
  if (bench.status !== 0) {
    report(7, 'chart renders deterministic SVG', false, `bun run bench exited ${bench.status}`);
    return false;
  }
  details.push('bench: refreshed bench/results/results.json');
  const first = runBunScript('chart');
  const svgPath = path.join(ROOT, 'bench', 'results', 'throughput.svg');
  if (first.status !== 0 || !fs.existsSync(svgPath)) {
    report(7, 'chart renders deterministic SVG', false, `bun run chart exited ${first.status}`);
    return false;
  }
  const firstBytes = fs.readFileSync(svgPath, 'utf8');
  const second = runBunScript('chart');
  const secondBytes = second.status === 0 ? fs.readFileSync(svgPath, 'utf8') : '';
  const starts = firstBytes.startsWith('<svg');
  const ends = firstBytes.endsWith('</svg>');
  const identical = firstBytes === secondBytes;
  const ok = starts && ends && identical;
  if (starts) details.push('starts with <svg');
  else details.push('does not start with <svg');
  if (ends) details.push('ends with </svg>');
  else details.push('does not end with </svg>');
  if (identical) details.push('two renders are byte identical');
  else details.push('two renders differ');
  report(7, 'chart renders deterministic SVG', ok, details.join('\n'));
  return ok;
}

function checkEight(): boolean {
  const pattern = /\b(TODO|FIXME|XXX|PLACEHOLDER)\b/i;
  const details: string[] = [];
  let ok = true;
  for (const dir of ['src', 'test']) {
    for (const file of walk(path.join(ROOT, dir), '.ts')) {
      const text = fs.readFileSync(file, 'utf8');
      if (pattern.test(text) || text.includes('待补充')) {
        ok = false;
        details.push(`${path.relative(ROOT, file)} contains a TODO/FIXME/XXX/PLACEHOLDER marker`);
      }
    }
  }
  if (ok) details.push('no TODO/FIXME/XXX/PLACEHOLDER markers under src/ or test/');
  report(8, 'no leftover TODO/FIXME/XXX/PLACEHOLDER markers', ok, details.join('\n'));
  return ok;
}

function main(): void {
  console.log('agent-eval-gate release gate');
  checkOne();
  checkTwo();
  checkThree();
  checkFour();
  checkFive();
  checkSix();
  checkSeven();
  checkEight();
  if (failures.length === 0) {
    console.log('GATE PASSED — all checks green.');
    process.exit(0);
  }
  console.log(`GATE FAILED — ${failures.length} check(s) red: ${failures.join('; ')}`);
  process.exit(1);
}

main();
