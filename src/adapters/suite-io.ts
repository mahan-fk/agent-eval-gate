import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  CalibrationLabel,
  Check,
  Language,
  Result,
  SuiteResults,
  TaskSpec,
} from '../core/types.ts';
import { err, ok } from '../core/types.ts';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateTurn(turn: unknown, where: string): string[] {
  if (!isObject(turn)) return [`${where} must be an object`];
  const problems: string[] = [];
  if (!isObject(turn.call)) problems.push(`${where}.call must be an object`);
  else {
    if (typeof turn.call.name !== 'string' || turn.call.name.length === 0) {
      problems.push(`${where}.call.name must be a non-empty string`);
    }
    if (!isObject(turn.call.args)) problems.push(`${where}.call.args must be an object`);
  }
  if (typeof turn.output !== 'string') problems.push(`${where}.output must be a string`);
  if (
    typeof turn.durationMs !== 'number' ||
    !Number.isFinite(turn.durationMs) ||
    turn.durationMs < 0
  ) {
    problems.push(`${where}.durationMs must be a non-negative finite number`);
  }
  return problems;
}

function validateCheck(check: unknown, where: string): string[] {
  if (!isObject(check)) return [`${where} must be an object`];
  const problems: string[] = [];
  if (check.type === 'tool-args') {
    if (!Array.isArray(check.calls)) problems.push(`${where}.calls must be an array`);
    else {
      check.calls.forEach((call, i) => {
        if (
          !isObject(call) ||
          typeof call.name !== 'string' ||
          call.name.length === 0 ||
          !isObject(call.args)
        ) {
          problems.push(`${where}.calls[${i}] must have a non-empty name and an args object`);
        }
      });
    }
  } else if (check.type === 'tool-sequence') {
    if (
      !Array.isArray(check.names) ||
      check.names.some((name) => typeof name !== 'string' || name.length === 0)
    ) {
      problems.push(`${where}.names must be an array of non-empty strings`);
    }
  } else if (check.type === 'final-text') {
    if (typeof check.contains !== 'string' || check.contains.length === 0) {
      problems.push(`${where}.contains must be a non-empty string`);
    }
  } else if (check.type === 'structured-output') {
    const shape = check.shape;
    if (!isObject(shape) || shape.type !== 'object' || !Array.isArray(shape.required)) {
      problems.push(`${where}.shape must be an object shape with a required array`);
    }
  } else {
    problems.push(`${where}.type must be a known check type`);
  }
  return problems;
}

function validateVariant(variant: unknown, where: string): string[] {
  if (!isObject(variant)) return [`${where} must be an object`];
  const problems: string[] = [];
  if (typeof variant.label !== 'string' || variant.label.length === 0) {
    problems.push(`${where}.label must be a non-empty string`);
  }
  if (variant.finalText !== undefined && typeof variant.finalText !== 'string') {
    problems.push(`${where}.finalText must be a string when present`);
  }
  if (variant.structuredOutput !== undefined && typeof variant.structuredOutput !== 'string') {
    problems.push(`${where}.structuredOutput must be a string when present`);
  }
  return problems;
}

export function validateTaskSpec(task: unknown): string[] {
  if (!isObject(task)) return ['task must be an object'];
  const problems: string[] = [];
  if (typeof task.id !== 'string' || task.id.length === 0) {
    problems.push('id must be a non-empty string');
  }
  if (task.language !== 'en' && task.language !== 'fa') {
    problems.push('language must be "en" or "fa"');
  }
  if (typeof task.prompt !== 'string' || task.prompt.length === 0) {
    problems.push('prompt must be a non-empty string');
  }
  if (!isObject(task.toolScript)) {
    problems.push('toolScript must be an object');
    return problems;
  }
  const script = task.toolScript;
  if (!Array.isArray(script.turns)) problems.push('toolScript.turns must be an array');
  else {
    script.turns.forEach((turn, index) => {
      problems.push(...validateTurn(turn, `toolScript.turns[${index}]`));
    });
  }
  if (typeof script.finalText !== 'string') problems.push('toolScript.finalText must be a string');
  if (script.structuredOutput !== undefined && typeof script.structuredOutput !== 'string') {
    problems.push('toolScript.structuredOutput must be a string when present');
  }
  if (!Array.isArray(script.checks)) problems.push('toolScript.checks must be an array');
  else {
    script.checks.forEach((check, index) => {
      problems.push(...validateCheck(check, `toolScript.checks[${index}]`));
    });
  }
  if (!Array.isArray(task.variants)) problems.push('variants must be an array');
  else {
    task.variants.forEach((variant, index) => {
      problems.push(...validateVariant(variant, `variants[${index}]`));
    });
  }
  return problems;
}

export function parseTasks(text: string): Result<TaskSpec[]> {
  const tasks: TaskSpec[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      problems.push(`line ${i + 1}: invalid JSON (${(error as Error).message})`);
      continue;
    }
    const specProblems = validateTaskSpec(parsed);
    for (const problem of specProblems) problems.push(`line ${i + 1}: ${problem}`);
    if (specProblems.length === 0) {
      const task = parsed as TaskSpec;
      if (seen.has(task.id)) problems.push(`line ${i + 1}: duplicate task id ${task.id}`);
      else {
        seen.add(task.id);
        tasks.push(task);
      }
    }
  }
  if (problems.length > 0) return err(problems.join('; '));
  return ok(tasks);
}

export function loadTasks(suiteDir: string): Result<TaskSpec[]> {
  const file = path.join(suiteDir, 'tasks.jsonl');
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return err(`cannot read suite ${file}: ${(error as Error).message}`);
  }
  const parsed = parseTasks(text);
  if (!parsed.ok) return err(`invalid suite ${file}: ${parsed.error}`);
  return parsed;
}

function validateTrialResult(trial: unknown, where: string): string[] {
  if (!isObject(trial)) return [`${where} must be an object`];
  const problems: string[] = [];
  if (typeof trial.taskId !== 'string' || trial.taskId.length === 0) {
    problems.push(`${where}.taskId must be a non-empty string`);
  }
  if (trial.language !== 'en' && trial.language !== 'fa') {
    problems.push(`${where}.language must be "en" or "fa"`);
  }
  if (!Number.isInteger(trial.trialIndex) || (trial.trialIndex as number) < 0) {
    problems.push(`${where}.trialIndex must be a non-negative integer`);
  }
  if (!Number.isInteger(trial.seed) || (trial.seed as number) < 0) {
    problems.push(`${where}.seed must be a non-negative integer`);
  }
  if (!Number.isInteger(trial.variantIndex) || (trial.variantIndex as number) < 0) {
    problems.push(`${where}.variantIndex must be a non-negative integer`);
  }
  if (typeof trial.variantLabel !== 'string') {
    problems.push(`${where}.variantLabel must be a string`);
  }
  if (
    !isObject(trial.verdicts) ||
    !Object.values(trial.verdicts).every((v) => typeof v === 'boolean')
  ) {
    problems.push(`${where}.verdicts must be an object of booleans`);
  }
  if (typeof trial.passed !== 'boolean') problems.push(`${where}.passed must be a boolean`);
  if (!isObject(trial.usage)) problems.push(`${where}.usage must be an object`);
  else {
    const usage = trial.usage as Record<string, unknown>;
    for (const field of ['inputTokens', 'outputTokens', 'totalTokens']) {
      const value = usage[field];
      if (!Number.isInteger(value) || (value as number) < 1) {
        problems.push(`${where}.usage.${field} must be a positive integer`);
      }
    }
  }
  if (typeof trial.costUsd !== 'number' || !Number.isFinite(trial.costUsd) || trial.costUsd < 0) {
    problems.push(`${where}.costUsd must be a non-negative finite number`);
  }
  if (
    typeof trial.recordedMs !== 'number' ||
    !Number.isFinite(trial.recordedMs) ||
    trial.recordedMs < 0
  ) {
    problems.push(`${where}.recordedMs must be a non-negative finite number`);
  }
  return problems;
}

function validateFlip(flip: unknown, where: string): string[] {
  if (!isObject(flip)) return [`${where} must be an object`];
  const problems: string[] = [];
  if (typeof flip.taskId !== 'string' || flip.taskId.length === 0) {
    problems.push(`${where}.taskId must be a non-empty string`);
  }
  if (!Number.isInteger(flip.seed) || (flip.seed as number) < 0) {
    problems.push(`${where}.seed must be a non-negative integer`);
  }
  if (typeof flip.criterion !== 'string' || flip.criterion.length === 0) {
    problems.push(`${where}.criterion must be a non-empty string`);
  }
  if (typeof flip.first !== 'boolean') problems.push(`${where}.first must be a boolean`);
  if (typeof flip.second !== 'boolean') problems.push(`${where}.second must be a boolean`);
  if (typeof flip.line !== 'string') problems.push(`${where}.line must be a string`);
  return problems;
}

function validateTotals(totals: Record<string, unknown>, where: string): string[] {
  const problems: string[] = [];
  if (!Number.isInteger(totals.tasks) || (totals.tasks as number) < 0) {
    problems.push(`${where}.tasks must be a non-negative integer`);
  }
  if (
    typeof totals.passAtK !== 'number' ||
    !Number.isFinite(totals.passAtK) ||
    totals.passAtK < 0 ||
    totals.passAtK > 1
  ) {
    problems.push(`${where}.passAtK must be a number between 0 and 1`);
  }
  if (!Array.isArray(totals.failingTasks)) problems.push(`${where}.failingTasks must be an array`);
  else {
    totals.failingTasks.forEach((entry) => {
      if (
        !isObject(entry) ||
        typeof entry.taskId !== 'string' ||
        !Number.isInteger(entry.passed) ||
        !Number.isInteger(entry.trials)
      ) {
        problems.push(`${where}.failingTasks entries must have taskId, passed and trials`);
      }
    });
  }
  for (const field of ['totalInputTokens', 'totalOutputTokens', 'totalTokens', 'totalRecordedMs']) {
    const value = totals[field];
    if (!Number.isInteger(value) || (value as number) < 0) {
      problems.push(`${where}.${field} must be a non-negative integer`);
    }
  }
  if (
    typeof totals.totalCostUsd !== 'number' ||
    !Number.isFinite(totals.totalCostUsd) ||
    totals.totalCostUsd < 0
  ) {
    problems.push(`${where}.totalCostUsd must be a non-negative finite number`);
  }
  return problems;
}

export function validateSuiteResults(input: unknown): string[] {
  if (!isObject(input)) return ['results must be an object'];
  const problems: string[] = [];
  if (typeof input.suite !== 'string' || input.suite.length === 0) {
    problems.push('suite must be a non-empty string');
  }
  if (!Number.isInteger(input.trials) || (input.trials as number) < 1) {
    problems.push('trials must be an integer of at least 1');
  }
  if (!Number.isInteger(input.baseSeed) || (input.baseSeed as number) < 0) {
    problems.push('baseSeed must be a non-negative integer');
  }
  if (!Array.isArray(input.results)) problems.push('results must be an array');
  else {
    input.results.forEach((trial, index) => {
      problems.push(...validateTrialResult(trial, `results[${index}]`));
    });
  }
  if (!Array.isArray(input.flips)) problems.push('flips must be an array');
  else {
    input.flips.forEach((flip, index) => {
      problems.push(...validateFlip(flip, `flips[${index}]`));
    });
  }
  if (!isObject(input.totals)) problems.push('totals must be an object');
  else problems.push(...validateTotals(input.totals, 'totals'));
  return problems;
}

export function readResults(filePath: string): Result<SuiteResults> {
  let text: string;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    return err(`cannot read results ${filePath}: ${(error as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return err(`invalid JSON in ${filePath}: ${(error as Error).message}`);
  }
  const problems = validateSuiteResults(parsed);
  if (problems.length > 0) return err(`invalid results ${filePath}: ${problems.join('; ')}`);
  return ok(parsed as SuiteResults);
}

export function writeResults(filePath: string, results: SuiteResults): Result<true> {
  try {
    fs.writeFileSync(filePath, `${JSON.stringify(results, null, 2)}\n`, 'utf8');
  } catch (error) {
    return err(`cannot write results ${filePath}: ${(error as Error).message}`);
  }
  return ok(true);
}

function validateLabel(label: unknown, where: string): string[] {
  if (!isObject(label)) return [`${where} must be an object`];
  const problems: string[] = [];
  if (typeof label.taskId !== 'string' || label.taskId.length === 0) {
    problems.push(`${where}.taskId must be a non-empty string`);
  }
  if (label.language !== 'en' && label.language !== 'fa') {
    problems.push(`${where}.language must be "en" or "fa"`);
  }
  if (typeof label.criterion !== 'string' || label.criterion.length === 0) {
    problems.push(`${where}.criterion must be a non-empty string`);
  }
  if (typeof label.judgeVerdict !== 'boolean') {
    problems.push(`${where}.judgeVerdict must be a boolean`);
  }
  if (typeof label.referenceVerdict !== 'boolean') {
    problems.push(`${where}.referenceVerdict must be a boolean`);
  }
  return problems;
}

export function parseLabels(text: string): Result<CalibrationLabel[]> {
  const labels: CalibrationLabel[] = [];
  const problems: string[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      problems.push(`line ${i + 1}: invalid JSON (${(error as Error).message})`);
      continue;
    }
    const labelProblems = validateLabel(parsed, `line ${i + 1}`);
    problems.push(...labelProblems);
    if (labelProblems.length === 0) labels.push(parsed as CalibrationLabel);
  }
  if (problems.length > 0) return err(problems.join('; '));
  return ok(labels);
}

export function loadLabels(filePath: string): Result<CalibrationLabel[]> {
  let text: string;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    return err(`cannot read labels ${filePath}: ${(error as Error).message}`);
  }
  const parsed = parseLabels(text);
  if (!parsed.ok) return err(`invalid labels ${filePath}: ${parsed.error}`);
  return parsed;
}

export type { Check, Language };
