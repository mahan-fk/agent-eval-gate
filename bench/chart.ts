// Renders bench/results/throughput.svg from the recorded benchmark results and
// the deterministic replay of the regressed fixture suite. No dependencies,
// no dates: identical inputs render byte identical SVG.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadTasks } from '../src/adapters/suite-io.ts';
import { runSuite } from '../src/core/replay.ts';

const ROOT = path.resolve(import.meta.dir, '..');
const RESULTS_DIR = path.join(ROOT, 'bench', 'results');
const RESULTS_JSON = path.join(RESULTS_DIR, 'results.json');
const OUTPUT = path.join(RESULTS_DIR, 'throughput.svg');

const GREEN = '#1a7f37';
const RED = '#cf222e';
const BLUE = '#1f77b4';

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

interface Operation {
  name: string;
  medianMs: number;
}

function verdictBars(): { taskId: string; passed: number; trials: number }[] {
  const loaded = loadTasks(path.join(ROOT, 'fixtures', 'suites', 'regressed'));
  if (!loaded.ok) throw new Error(loaded.error);
  const run = runSuite('fixtures/suites/regressed', loaded.value, { trials: 8, baseSeed: 1 });
  if (!run.ok) throw new Error(run.error);
  const byTask = new Map<string, number>();
  for (const trial of run.value.results) {
    byTask.set(trial.taskId, (byTask.get(trial.taskId) ?? 0) + (trial.passed ? 1 : 0));
  }
  return [...byTask.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([taskId, passed]) => ({ taskId, passed, trials: 8 }));
}

function render(): string {
  const bars = verdictBars();
  if (bars.length !== 8)
    throw new Error(`expected 8 tasks in the regressed suite, got ${bars.length}`);

  const raw = fs.readFileSync(RESULTS_JSON, 'utf8');
  const operations = (JSON.parse(raw) as { operations: Operation[] }).operations;

  const parts: string[] = [];
  parts.push(
    '<svg xmlns="http://www.w3.org/2000/svg" width="760" height="520" viewBox="0 0 760 520">',
  );
  parts.push('<rect width="760" height="520" fill="#ffffff"/>');
  parts.push('<style>text{font-family:sans-serif;fill:#222222}</style>');

  // Panel 1: n=1 vs pass^8 verdict distribution for the regressed suite at k=8.
  parts.push(
    `<text x="10" y="22" font-size="15" font-weight="bold">${escapeXml(
      'n=1 vs pass^8: regressed suite verdict distribution (k=8)',
    )}</text>`,
  );
  const plotTop = 44;
  const plotBottom = 224;
  const plotHeight = plotBottom - plotTop;
  const plotLeft = 60;
  const plotRight = 750;
  for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
    const y = plotBottom - fraction * plotHeight;
    parts.push(
      `<line x1="${plotLeft - 6}" y1="${y.toFixed(1)}" x2="${plotRight}" y2="${y.toFixed(1)}" stroke="#dddddd" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="${plotLeft - 10}" y="${(y + 4).toFixed(1)}" font-size="11" text-anchor="end">${escapeXml(
        `${Math.round(fraction * 8)}/8`,
      )}</text>`,
    );
  }
  const slot = (plotRight - plotLeft) / bars.length;
  const barWidth = slot * 0.62;
  bars.forEach((bar, index) => {
    const x = plotLeft + index * slot + (slot - barWidth) / 2;
    const barHeight = (bar.passed / bar.trials) * plotHeight;
    const y = plotBottom - barHeight;
    const color = bar.passed === bar.trials ? GREEN : RED;
    parts.push(
      `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" fill="${color}"/>`,
    );
    parts.push(
      `<text x="${(x + barWidth / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" font-size="11" text-anchor="middle">${escapeXml(
        `${bar.passed}/${bar.trials}`,
      )}</text>`,
    );
    parts.push(
      `<text x="${(x + barWidth / 2).toFixed(1)}" y="${plotBottom + 16}" font-size="11" text-anchor="middle">${escapeXml(
        bar.taskId,
      )}</text>`,
    );
  });
  parts.push(
    `<text x="10" y="${plotBottom + 36}" font-size="11">${escapeXml(
      'one bar per task: passing trials out of 8; a single n=1 sample can miss task-05 failures entirely',
    )}</text>`,
  );

  // Panel 2: operation median bars.
  parts.push(
    `<text x="10" y="288" font-size="15" font-weight="bold">${escapeXml(
      'core operation medians (ms, 30 runs)',
    )}</text>`,
  );
  const maxMedian = Math.max(...operations.map((op) => op.medianMs), 0.001);
  const barAreaLeft = 260;
  const barAreaWidth = 420;
  operations.forEach((op, index) => {
    const y = 306 + index * 34;
    const width = (op.medianMs / maxMedian) * barAreaWidth;
    parts.push(
      `<text x="10" y="${y + 15}" font-size="11" text-anchor="end">${escapeXml(op.name)}</text>`,
    );
    parts.push(
      `<rect x="${barAreaLeft}" y="${y}" width="${Math.max(width, 1).toFixed(1)}" height="22" fill="${BLUE}"/>`,
    );
    parts.push(
      `<text x="${(barAreaLeft + Math.max(width, 1) + 6).toFixed(1)}" y="${y + 15}" font-size="11">${escapeXml(
        op.medianMs.toFixed(3),
      )}</text>`,
    );
  });
  parts.push(
    `<text x="10" y="${306 + operations.length * 34 + 4}" font-size="10" fill="#666666">${escapeXml(
      'source: bench/results/results.json',
    )}</text>`,
  );
  parts.push('</svg>');
  return parts.join('\n');
}

function main(): void {
  if (!fs.existsSync(RESULTS_JSON)) {
    throw new Error(`missing ${RESULTS_JSON}: run "bun run bench" first`);
  }
  fs.writeFileSync(OUTPUT, render(), 'utf8');
  console.log(`wrote ${OUTPUT}`);
}

main();
