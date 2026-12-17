// Core types for the deterministic record/replay gate harness.

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function err(error: string): Result<never> {
  return { ok: false, error };
}

export type Language = 'en' | 'fa';

export type Criterion = 'tool-args' | 'tool-sequence' | 'final-text' | 'structured-output';

export type Verdicts = Record<string, boolean>;

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface StructuredShape {
  type: 'object';
  required: string[];
}

export type Check =
  | { type: 'tool-args'; calls: ToolCall[] }
  | { type: 'tool-sequence'; names: string[] }
  | { type: 'final-text'; contains: string }
  | { type: 'structured-output'; shape: StructuredShape };

export interface Turn {
  call: ToolCall;
  output: string;
  durationMs: number;
}

export interface ToolScript {
  turns: Turn[];
  finalText: string;
  structuredOutput?: string;
  checks: Check[];
}

export interface TaskVariant {
  label: string;
  finalText?: string;
  structuredOutput?: string;
}

export interface TaskSpec {
  id: string;
  language: Language;
  prompt: string;
  toolScript: ToolScript;
  variants: TaskVariant[];
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface TrialResult {
  taskId: string;
  language: Language;
  trialIndex: number;
  seed: number;
  variantIndex: number;
  variantLabel: string;
  verdicts: Verdicts;
  passed: boolean;
  usage: Usage;
  costUsd: number;
  recordedMs: number;
}

export interface FailingTask {
  taskId: string;
  passed: number;
  trials: number;
}

export interface SuiteTotals {
  tasks: number;
  passAtK: number;
  failingTasks: FailingTask[];
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  totalRecordedMs: number;
}

export interface Flip {
  taskId: string;
  seed: number;
  criterion: string;
  first: boolean;
  second: boolean;
  line: string;
}

export interface SuiteResults {
  suite: string;
  trials: number;
  baseSeed: number;
  results: TrialResult[];
  flips: Flip[];
  totals: SuiteTotals;
}

export interface Budget {
  maxTotalTokens: number;
  maxTotalCostUsd: number;
  maxTotalRecordedMs: number;
}

export interface CalibrationPolicy {
  minKappa: number;
  minSamples: number;
}

export interface GatePolicy {
  minPassAtK: number;
  maxFlips: number;
  maxBudgetBreaches: number;
  budget: Budget;
  calibration: CalibrationPolicy;
}

export const DEFAULT_BUDGET: Budget = {
  maxTotalTokens: 100000,
  maxTotalCostUsd: 1,
  maxTotalRecordedMs: 600000,
};

// The policy fields are advisory for suite authors but the evaluator never relaxes
// them: gateResults applies the policy it is given exactly as written.
export const DEFAULT_GATE_POLICY: GatePolicy = {
  minPassAtK: 1,
  maxFlips: 0,
  maxBudgetBreaches: 0,
  budget: DEFAULT_BUDGET,
  calibration: { minKappa: 0.6, minSamples: 20 },
};

export interface GateStats {
  passAtK: number;
  flips: Flip[];
  budgetBreaches: number;
  failingTasks: FailingTask[];
}

export interface GateResult {
  ok: boolean;
  reasons: string[];
  stats: GateStats;
}

export interface CalibrationLabel {
  taskId: string;
  language: Language;
  criterion: string;
  judgeVerdict: boolean;
  referenceVerdict: boolean;
}

export interface Rational {
  num: number;
  den: number;
  value: number;
  text: string;
}

export interface AgreementStats {
  criterion: string;
  language: Language;
  n: number;
  agreements: number;
  agreementRate: Rational;
  kappa: Rational;
}

export type CellVerdict = 'ALLOWED' | 'BLOCKED';

export interface CellPolicy {
  criterion: string;
  language: Language;
  verdict: CellVerdict;
  reason: string;
}
