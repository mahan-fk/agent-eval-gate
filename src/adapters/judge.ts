import type { Check, Result as JsonResult, Result, ToolScript, Verdicts } from '../core/types.ts';
import { err, ok } from '../core/types.ts';

export interface JudgeContextParams {
  taskId: string;
  seed: number;
  trialIndex: number;
  variantIndex: number;
}

export type Judge = (script: ToolScript, context: JudgeContextParams) => Verdicts;

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!deepEqual(left[key], right[key])) return false;
  }
  return true;
}

// One directional quirk: dropped trailing calls still pass because only the
// executed prefix is compared. The tool-sequence check catches drops instead.
function checkToolArgs(script: ToolScript, calls: Check): boolean {
  if (calls.type !== 'tool-args') return false;
  const executed = script.turns.map((turn) => turn.call);
  const expected = calls.calls;
  if (executed.length > expected.length) return false;
  for (let i = 0; i < executed.length; i++) {
    if (executed[i].name !== expected[i].name) return false;
    if (!deepEqual(executed[i].args, expected[i].args)) return false;
  }
  return true;
}

function checkToolSequence(script: ToolScript, check: Check): boolean {
  if (check.type !== 'tool-sequence') return false;
  if (script.turns.length !== check.names.length) return false;
  for (let i = 0; i < script.turns.length; i++) {
    if (script.turns[i].call.name !== check.names[i]) return false;
  }
  return true;
}

function checkFinalText(script: ToolScript, check: Check): boolean {
  if (check.type !== 'final-text') return false;
  return script.finalText.includes(check.contains);
}

function checkStructuredOutput(script: ToolScript, check: Check): boolean {
  if (check.type !== 'structured-output') return false;
  if (typeof script.structuredOutput !== 'string') return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(script.structuredOutput);
  } catch {
    return false;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
  const record = parsed as Record<string, unknown>;
  return check.shape.required.every((key) => record[key] !== undefined);
}

export function judgeTrial(script: ToolScript, _context?: JudgeContextParams): Verdicts {
  const verdicts: Verdicts = {};
  for (const check of script.checks) {
    let pass = false;
    if (check.type === 'tool-args') pass = checkToolArgs(script, check);
    else if (check.type === 'tool-sequence') pass = checkToolSequence(script, check);
    else if (check.type === 'final-text') pass = checkFinalText(script, check);
    else if (check.type === 'structured-output') pass = checkStructuredOutput(script, check);
    verdicts[check.type] = verdicts[check.type] === false ? false : pass;
  }
  return verdicts;
}

// Local hash to avoid a circular import with core/replay.
function hash32(text: string): number {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = (h * 33 + text.charCodeAt(i)) >>> 0;
  }
  return h;
}

// Seeded noise that only turns passing verdicts into failures, never the reverse.
export function withNoise(seed: number, mod = 8): Judge {
  return (script, context) => {
    const verdicts = judgeTrial(script, context);
    const noisy: Verdicts = {};
    for (const [criterion, verdict] of Object.entries(verdicts)) {
      if (!verdict) {
        noisy[criterion] = false;
        continue;
      }
      const h = hash32(`${seed}|${context.taskId}|${criterion}`);
      noisy[criterion] = h % mod !== 0;
    }
    return noisy;
  };
}

// Documented integration point for a live LLM judge. The environment variable is
// only read when this factory is constructed, and this harness never networks.
export function createLiveLlmJudge(): Result<Judge> {
  const key = process.env.AGENT_EVAL_GATE_LLM_KEY;
  if (!key) {
    return err('AGENT_EVAL_GATE_LLM_KEY is not set: live LLM judge requires an API key');
  }
  return ok(() => {
    throw new Error('live LLM judge is an integration point, no network calls in this harness');
  });
}

export type { JsonResult };
