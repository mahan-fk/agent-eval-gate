import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '../..');
const CLI = path.join(ROOT, 'src', 'cli', 'index.ts');
const FIXTURES = path.join(ROOT, 'fixtures');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'aeg-cli-'));
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});

interface CliOutcome {
  status: number;
  stdout: string;
  stderr: string;
}

function runCli(...args: string[]): CliOutcome {
  const spawned = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    cwd: ROOT,
    env: { ...process.env, AGENT_EVAL_GATE_LLM_KEY: '' },
  });
  return {
    status: spawned.status ?? -1,
    stdout: spawned.stdout ?? '',
    stderr: spawned.stderr ?? '',
  };
}

describe('CLI exit codes', () => {
  test('a green run exits 0', () => {
    const outcome = runCli('run', 'fixtures/suites/stable', '--trials', '4');
    expect(outcome.status).toBe(0);
    expect(outcome.stderr).toBe('');
  });

  test('--help exits 0 with usage text', () => {
    const outcome = runCli('--help');
    expect(outcome.status).toBe(0);
    expect(outcome.stdout).toContain('agent-eval-gate');
    expect(outcome.stdout).toContain('run');
    expect(outcome.stdout).toContain('gate');
  });

  test('--version exits 0 with the package version', () => {
    const outcome = runCli('--version');
    expect(outcome.status).toBe(0);
    expect(outcome.stdout.trim()).toBe('0.1.0');
  });

  test('an unreadable suite exits 2 with a stderr message', () => {
    const outcome = runCli('run', path.join(FIXTURES, 'does-not-exist'));
    expect(outcome.status).toBe(2);
    expect(outcome.stderr).toContain('cannot read suite');
  });

  test('an invalid trials option exits 2', () => {
    const outcome = runCli('run', 'fixtures/suites/stable', '--trials', '-1');
    expect(outcome.status).toBe(2);
    expect(outcome.stderr.length).toBeGreaterThan(0);
  });

  test('a non-numeric trials option exits 2', () => {
    const outcome = runCli('run', 'fixtures/suites/stable', '--trials', 'abc');
    expect(outcome.status).toBe(2);
  });

  test('an unknown command exits 2', () => {
    const outcome = runCli('teleport');
    expect(outcome.status).toBe(2);
  });

  test('a missing results file exits 2', () => {
    const outcome = runCli('gate', path.join(FIXTURES, 'nope.json'));
    expect(outcome.status).toBe(2);
    expect(outcome.stderr).toContain('cannot read results');
  });

  test('a malformed results file exits 2', () => {
    const file = path.join(TMP, 'bad-results.json');
    fs.writeFileSync(file, '{"suite": 1}', 'utf8');
    const outcome = runCli('gate', file);
    expect(outcome.status).toBe(2);
    expect(outcome.stderr).toContain('invalid results');
  });

  test('a malformed suite file exits 2 with line details', () => {
    const dir = path.join(TMP, 'bad-suite');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'tasks.jsonl'), '{bad json}\n', 'utf8');
    const outcome = runCli('run', dir);
    expect(outcome.status).toBe(2);
    expect(outcome.stderr).toContain('line 1: invalid JSON');
  });
});

describe('two-suite acceptance through the CLI', () => {
  test('the stable suite runs green and prints the exact totals', () => {
    const outcome = runCli('run', 'fixtures/suites/stable', '--trials', '4');
    expect(outcome.status).toBe(0);
    expect(outcome.stdout).toContain('suite fixtures/suites/stable trials 4 baseSeed 1');
    expect(outcome.stdout).toContain('task-01 en 4/4 1.0000');
    expect(outcome.stdout).toContain('task-08 fa 4/4 1.0000');
    expect(outcome.stdout).toContain('pass^k 1.0000');
    expect(outcome.stdout).toContain('tasks 8');
    expect(outcome.stdout).toContain('tokens 4376');
    expect(outcome.stdout).toContain('cost 0.001891 USD');
    expect(outcome.stdout).toContain('recorded 12072 ms');
  });

  test('the stable suite also passes at k=8', () => {
    const outcome = runCli('run', 'fixtures/suites/stable', '--trials', '8');
    expect(outcome.status).toBe(0);
    expect(outcome.stdout).toContain('pass^k 1.0000');
    expect(outcome.stdout).toContain('tokens 8752');
  });

  test('gate accepts the stable suite with exit 0', () => {
    const out = path.join(TMP, 'stable4.json');
    const run = runCli('run', 'fixtures/suites/stable', '--trials', '4', '--out', out);
    expect(run.status).toBe(0);
    expect(fs.existsSync(out)).toBe(true);
    const gate = runCli('gate', out);
    expect(gate.status).toBe(0);
    expect(gate.stdout).toContain('GATE OK pass^k 1.0000 flips 0 budget-breaches 0');
  });

  test('the regressed suite reports task-05 at 2/4', () => {
    const outcome = runCli('run', 'fixtures/suites/regressed', '--trials', '4');
    expect(outcome.status).toBe(0);
    expect(outcome.stdout).toContain('task-05 en 2/4 0.5000');
    expect(outcome.stdout).toContain('pass^k 0.8750');
  });

  test('gate rejects the regressed suite with exit 1 and both FAIL lines', () => {
    const out = path.join(TMP, 'regressed4.json');
    const run = runCli('run', 'fixtures/suites/regressed', '--trials', '4', '--out', out);
    expect(run.status).toBe(0);
    const gate = runCli('gate', out);
    expect(gate.status).toBe(1);
    expect(gate.stdout).toContain('FAIL: pass^k 0.8750 below minimum 1');
    expect(gate.stdout).toContain('FAIL: failing tasks: task-05 (2/4 trials)');
  });

  test('the regressed suite stays at pass^k 0.8750 at k=8', () => {
    const outcome = runCli('run', 'fixtures/suites/regressed', '--trials', '8');
    expect(outcome.status).toBe(0);
    expect(outcome.stdout).toContain('pass^k 0.8750');
    expect(outcome.stdout).toContain('task-05 en 4/8 0.5000');
  });

  test('report names the failing task', () => {
    const out = path.join(TMP, 'regressed-report.json');
    expect(runCli('run', 'fixtures/suites/regressed', '--trials', '4', '--out', out).status).toBe(
      0,
    );
    const report = runCli('report', out);
    expect(report.status).toBe(0);
    expect(report.stdout).toContain('report for suite fixtures/suites/regressed');
    expect(report.stdout).toContain('task-05 en 2/4 0.5000 fail');
    expect(report.stdout).toContain('failing tasks: task-05 (2/4 trials)');
    expect(report.stdout).toContain('pass^k 0.8750');
  });

  test('report on a green suite lists every task as pass', () => {
    const out = path.join(TMP, 'stable-report.json');
    expect(runCli('run', 'fixtures/suites/stable', '--trials', '4', '--out', out).status).toBe(0);
    const report = runCli('report', out);
    expect(report.status).toBe(0);
    expect(report.stdout).toContain('task-01 en 4/4 1.0000 pass');
    expect(report.stdout).not.toContain('failing tasks');
  });
});

describe('flaky pair through the CLI', () => {
  const first = 'fixtures/flaky/first-run.json';
  const second = 'fixtures/flaky/second-run.json';

  test('neither run alone reports a flip', () => {
    const firstAlone = runCli('gate', first);
    expect(firstAlone.status).toBe(0);
    expect(firstAlone.stdout).toContain('GATE OK');
    expect(firstAlone.stdout).not.toContain('flip:');

    const secondAlone = runCli('gate', second);
    expect(secondAlone.status).toBe(1);
    expect(secondAlone.stdout).toContain('FAIL: pass^k 0.5000 below minimum 1');
    expect(secondAlone.stdout).not.toContain('flip:');
  });

  test('gate first.json --flaky-run second.json exits 1 with the flip line', () => {
    const outcome = runCli('gate', first, '--flaky-run', second);
    expect(outcome.status).toBe(1);
    expect(outcome.stdout).toContain('FAIL: flips: 1 over maximum 0');
    expect(outcome.stdout).toContain(
      'FAIL: flip: task task-01 seed 7 criterion tool-args: true then false',
    );
  });

  test('a missing flaky run file exits 2', () => {
    const outcome = runCli('gate', first, '--flaky-run', path.join(FIXTURES, 'nope.json'));
    expect(outcome.status).toBe(2);
    expect(outcome.stderr).toContain('cannot read results');
  });
});

describe('calibrate through the CLI', () => {
  test('prints the calibration table with the blocked cell', () => {
    const outcome = runCli('calibrate', 'fixtures/calibration/labels.jsonl');
    expect(outcome.status).toBe(0);
    expect(outcome.stdout).toContain('criterion language n agreement kappa verdict');
    expect(outcome.stdout).toContain('tool-args fa 24 0.6667 0.3333 BLOCKED');
    expect(outcome.stdout).toContain('tool-args en 24 0.8333 0.6279 ALLOWED');
    expect(outcome.stdout).toContain('final-text en 24 0.9583 0.9091 ALLOWED');
    expect(outcome.stdout).toContain('final-text fa 24 0.9167 0.8222 ALLOWED');
  });

  test('prints the exact rational kappa summary', () => {
    const outcome = runCli('calibrate', 'fixtures/calibration/labels.jsonl');
    expect(outcome.status).toBe(0);
    expect(outcome.stdout).toContain('tool-args fa agreements 16/24 kappa 1/3 BLOCKED');
    expect(outcome.stdout).toContain('tool-args en agreements 20/24 kappa 27/43 ALLOWED');
    expect(outcome.stdout).toContain('final-text en agreements 23/24 kappa 10/11 ALLOWED');
    expect(outcome.stdout).toContain('final-text fa agreements 22/24 kappa 37/45 ALLOWED');
  });

  test('rejects a missing labels file with exit 2', () => {
    const outcome = runCli('calibrate', path.join(FIXTURES, 'nope.jsonl'));
    expect(outcome.status).toBe(2);
    expect(outcome.stderr).toContain('cannot read labels');
  });

  test('rejects malformed label lines with exit 2', () => {
    const file = path.join(TMP, 'bad-labels.jsonl');
    fs.writeFileSync(file, 'garbage\n', 'utf8');
    const outcome = runCli('calibrate', file);
    expect(outcome.status).toBe(2);
    expect(outcome.stderr).toContain('line 1: invalid JSON');
  });
});
