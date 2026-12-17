import type { Judge, JudgeContextParams } from '../adapters/judge.ts';
import { judgeTrial } from '../adapters/judge.ts';
import { computeTotals } from './metrics.ts';
import type { Result, SuiteResults, TaskSpec, TaskVariant, ToolScript, Usage } from './types.ts';
import { err, ok } from './types.ts';

export const PRICE_TABLE = {
  model: 'demo-model',
  inputUsdPerMillion: 0.15,
  outputUsdPerMillion: 0.6,
} as const;

export const MODULUS = 2147483648; // 2^31
export const TURN_OVERHEAD_MS = 15;
const TRIAL_STRIDE = 1000003;

export function djb2(input: string): number {
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = (h * 33 + input.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function seedFor(taskId: string, trialIndex: number, baseSeed: number): number {
  return (djb2(taskId) + trialIndex * TRIAL_STRIDE + baseSeed) % MODULUS;
}

export function variantIndexFor(seed: number, variantCount: number): number {
  return seed % (1 + variantCount);
}

const encoder = new TextEncoder();

export function byteLength(text: string): number {
  return encoder.encode(text).length;
}

// Token estimate: JSON bytes divided by 4, floored, minimum 1.
// This is a documented size based estimate, NOT a real tokenizer.
export function estimateTokens(json: string): number {
  return Math.max(1, Math.floor(byteLength(json) / 4));
}

export function serializeTrialInputs(task: TaskSpec, script: ToolScript): string {
  return JSON.stringify({
    prompt: task.prompt,
    calls: script.turns.map((turn) => ({ name: turn.call.name, args: turn.call.args })),
  });
}

export function serializeTrialOutputs(script: ToolScript): string {
  return JSON.stringify({
    outputs: script.turns.map((turn) => turn.output),
    finalText: script.finalText,
    structuredOutput: script.structuredOutput,
  });
}

export function usageFor(task: TaskSpec, script: ToolScript): Usage {
  const inputTokens = estimateTokens(serializeTrialInputs(task, script));
  const outputTokens = estimateTokens(serializeTrialOutputs(script));
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
}

// Exact integer arithmetic for the PRICE_TABLE rates 0.15 and 0.60 USD per million
// tokens: 0.15 per million is 15 hundredths of a micro dollar per token.
export function costUsdFor(usage: Usage): number {
  const microCents = usage.inputTokens * 15 + usage.outputTokens * 60;
  return microCents / 100000000;
}

export function applyVariant(script: ToolScript, variant: TaskVariant | undefined): ToolScript {
  if (!variant) return script;
  return {
    turns: script.turns,
    finalText: variant.finalText ?? script.finalText,
    structuredOutput: variant.structuredOutput ?? script.structuredOutput,
    checks: script.checks,
  };
}

export function recordedMsFor(script: ToolScript): number {
  let total = 0;
  for (const turn of script.turns) total += turn.durationMs;
  return total + TURN_OVERHEAD_MS * script.turns.length;
}

export interface RunSuiteOptions {
  trials: number;
  baseSeed: number;
  judge?: Judge;
}

export function runSuite(
  suite: string,
  tasks: TaskSpec[],
  options: RunSuiteOptions,
): Result<SuiteResults> {
  if (!Number.isInteger(options.trials) || options.trials < 1) {
    return err(`trials must be an integer of at least 1, got ${options.trials}`);
  }
  if (!Number.isInteger(options.baseSeed) || options.baseSeed < 0) {
    return err(`baseSeed must be a non-negative integer, got ${options.baseSeed}`);
  }
  const judge = options.judge ?? judgeTrial;
  const results = [];
  for (const task of tasks) {
    for (let trialIndex = 0; trialIndex < options.trials; trialIndex++) {
      const seed = seedFor(task.id, trialIndex, options.baseSeed);
      const variantIndex = variantIndexFor(seed, task.variants.length);
      const variant = variantIndex === 0 ? undefined : task.variants[variantIndex - 1];
      const script = applyVariant(task.toolScript, variant);
      const context: JudgeContextParams = {
        taskId: task.id,
        seed,
        trialIndex,
        variantIndex,
      };
      const verdicts = judge(script, context);
      const usage = usageFor(task, script);
      results.push({
        taskId: task.id,
        language: task.language,
        trialIndex,
        seed,
        variantIndex,
        variantLabel: variant ? variant.label : 'base',
        verdicts,
        passed: Object.values(verdicts).every((value) => value === true),
        usage,
        costUsd: costUsdFor(usage),
        recordedMs: recordedMsFor(script),
      });
    }
  }
  return ok({
    suite,
    trials: options.trials,
    baseSeed: options.baseSeed,
    results,
    flips: [],
    totals: computeTotals(results, options.trials),
  });
}
