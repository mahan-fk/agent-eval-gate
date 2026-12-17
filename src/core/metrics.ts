import type {
  FailingTask,
  Flip,
  GatePolicy,
  GateResult,
  SuiteResults,
  SuiteTotals,
  TrialResult,
} from './types.ts';

export function taskTrials(results: TrialResult[]): Map<string, TrialResult[]> {
  const map = new Map<string, TrialResult[]>();
  for (const trial of results) {
    const list = map.get(trial.taskId);
    if (list) list.push(trial);
    else map.set(trial.taskId, [trial]);
  }
  return map;
}

export function inferTrials(results: TrialResult[]): number {
  let k = 0;
  for (const trial of results) k = Math.max(k, trial.trialIndex + 1);
  return k;
}

// Tasks passing all k trials divided by total tasks. Zero evidence suites yield 0.
export function passAtK(results: TrialResult[], trials?: number): number {
  const byTask = taskTrials(results);
  if (byTask.size === 0) return 0;
  const k = trials ?? inferTrials(results);
  if (k < 1) return 0;
  let passing = 0;
  for (const list of byTask.values()) {
    if (list.length >= k && list.every((trial) => trial.passed)) passing++;
  }
  return passing / byTask.size;
}

export function failingTasks(results: TrialResult[], trials: number): FailingTask[] {
  const byTask = taskTrials(results);
  const failing: FailingTask[] = [];
  for (const [taskId, list] of byTask) {
    const passed = list.filter((trial) => trial.passed).length;
    if (trials < 1 || list.length < trials || passed < trials) {
      failing.push({ taskId, passed, trials });
    }
  }
  failing.sort((a, b) => a.taskId.localeCompare(b.taskId));
  return failing;
}

export function computeTotals(results: TrialResult[], trials: number): SuiteTotals {
  const byTask = taskTrials(results);
  const failing = failingTasks(results, trials);
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;
  let totalRecordedMs = 0;
  for (const trial of results) {
    totalInputTokens += trial.usage.inputTokens;
    totalOutputTokens += trial.usage.outputTokens;
    totalCostUsd += trial.costUsd;
    totalRecordedMs += trial.recordedMs;
  }
  return {
    tasks: byTask.size,
    passAtK: byTask.size === 0 ? 0 : (byTask.size - failing.length) / byTask.size,
    failingTasks: failing,
    totalInputTokens,
    totalOutputTokens,
    totalTokens: totalInputTokens + totalOutputTokens,
    totalCostUsd,
    totalRecordedMs,
  };
}

export function detectFlips(first: TrialResult[], second: TrialResult[]): Flip[] {
  const index = new Map<string, TrialResult>();
  for (const trial of first) index.set(`${trial.taskId}|${trial.seed}`, trial);
  const flips: Flip[] = [];
  for (const trial of second) {
    const other = index.get(`${trial.taskId}|${trial.seed}`);
    if (!other) continue;
    const criteria = new Set([...Object.keys(other.verdicts), ...Object.keys(trial.verdicts)]);
    for (const criterion of criteria) {
      const before = other.verdicts[criterion];
      const after = trial.verdicts[criterion];
      if (before === undefined || after === undefined || before === after) continue;
      const line = `task ${trial.taskId} seed ${trial.seed} criterion ${criterion}: ${before} then ${after}`;
      flips.push({
        taskId: trial.taskId,
        seed: trial.seed,
        criterion,
        first: before,
        second: after,
        line,
      });
    }
  }
  return flips;
}

export function budgetBreaches(results: TrialResult[], policy: GatePolicy): string[] {
  let tokens = 0;
  let cost = 0;
  let ms = 0;
  for (const trial of results) {
    tokens += trial.usage.totalTokens;
    cost += trial.costUsd;
    ms += trial.recordedMs;
  }
  const breaches: string[] = [];
  if (tokens > policy.budget.maxTotalTokens) {
    breaches.push(`totalTokens ${tokens} over limit ${policy.budget.maxTotalTokens}`);
  }
  if (cost > policy.budget.maxTotalCostUsd) {
    breaches.push(`totalCostUsd ${cost.toFixed(6)} over limit ${policy.budget.maxTotalCostUsd}`);
  }
  if (ms > policy.budget.maxTotalRecordedMs) {
    breaches.push(`totalRecordedMs ${ms} over limit ${policy.budget.maxTotalRecordedMs}`);
  }
  return breaches;
}

export function gateResults(
  results: SuiteResults,
  policy: GatePolicy,
  options: { flakyRun?: SuiteResults } = {},
): GateResult {
  const reasons: string[] = [];
  const rate = passAtK(results.results, results.trials);
  if (rate < policy.minPassAtK) {
    reasons.push(`pass^k ${rate.toFixed(4)} below minimum ${policy.minPassAtK}`);
  }
  const failing = failingTasks(results.results, results.trials);
  if (failing.length > 0) {
    const listed = failing.map((f) => `${f.taskId} (${f.passed}/${f.trials} trials)`).join(', ');
    reasons.push(`failing tasks: ${listed}`);
  }
  const flips = options.flakyRun
    ? detectFlips(results.results, options.flakyRun.results)
    : results.flips;
  if (flips.length > policy.maxFlips) {
    reasons.push(`flips: ${flips.length} over maximum ${policy.maxFlips}`);
    for (const flip of flips) reasons.push(`flip: ${flip.line}`);
  }
  const breaches = budgetBreaches(results.results, policy);
  if (breaches.length > policy.maxBudgetBreaches) {
    reasons.push(`budget breaches: ${breaches.length} over maximum ${policy.maxBudgetBreaches}`);
    for (const breach of breaches) reasons.push(`budget breach: ${breach}`);
  }
  return {
    ok: reasons.length === 0,
    reasons,
    stats: { passAtK: rate, flips, budgetBreaches: breaches.length, failingTasks: failing },
  };
}
