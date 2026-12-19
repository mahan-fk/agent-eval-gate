# LINKEDIN_POST.md — agent-eval-gate launch post (final)

Standalone launch post for `agent-eval-gate`. Angle: one green eval run proves almost nothing. All numbers below were captured from real runs of the repo on 2026-12-18 (see `PROJECT_REVIEW.md`, Evidence Inventory).

## 1. POST (paste-ready)

My agent suite passed 8 of 8 tasks on a single run. The same suite replayed 4 times: task-05 failed half its trials.

One green eval run proves almost nothing.

A marginal agent that fails half its trials still prints 1/1 on a lucky sample. So I built a CI gate that refuses single samples:

- Record/replay of tool traffic. Only the model's nondeterminism is under test — not HTTP flakiness, not environment drift.
- pass^k: a task passes only when all k trials pass, so the metric falls as k grows. That is the point.
- Flip detection: replay the same suite twice. If one seed flips its verdict, the nondeterminism is in your harness, not your model.
- Budget assertions on tokens, cost, and recorded time.
- Per-language judge calibration with exact-rational Cohen's kappa.

The flaky fixture is the one I keep showing people: run one looks fine, run two looks fine, and only comparing them surfaces "task-01, seed 7, tool-args: true then false." Two green runs, one hidden defect.

The demo corpus is 8 synthetic tasks (5 English, 3 Persian), not production traffic — and kappa measures a judge's stability against human labels, not its correctness.

Reproduce the flip, or point pass^k at your own suite: https://github.com/mahan-fk/agent-eval-gate

#AIEvals #AgentEvals

## 2. POSTING NOTES

- **Character count:** 1,275 characters including hashtags and the repository link (re-measured by code after the 2026-12-19 reconciliation edits; target band 1,200–2,000).
- **Hook rationale (first ~140 chars):** "My agent suite passed 8 of 8 tasks on a single run. The same suite replayed 4 times: task-05 failed half its trials." First-person declaration plus a hard, checkable number (8/8, then 2/4 on task-05 at k=4 — the replay count in the hook is the k=4 run); no near-ship dramatization, and the post states the corpus is synthetic. Campaign research (within-person data, 116K posts) measured question openers at −17% and "you"-addressed openers at −10%; the first-person concrete-number shape avoids both. The number is reproducible by anyone who clones the repo, which invites the verification click. Both replays verified by execution on 2026-12-19: k=4 → task-05 2/4 (gate exit 1), k=8 → task-05 4/8 (gate exit 1); the README and BENCHMARKS.md document both.
- **Link placement:** the repo link sits in the post body per the campaign research decision (first-comment links cost clicks; body links cost ~13% of reactions on personal profiles but convert better). If reach matters more than clicks for this post, use the fallback below.
- **First-comment fallback (if you move the link out of the body):**

  > Repo: https://github.com/mahan-fk/agent-eval-gate
  >
  > Reproduce the regressed-suite gate in two commands:
  >
  > ```bash
  > bun src/cli/index.ts run fixtures/suites/regressed --trials 4 --out /tmp/r.json
  > bun src/cli/index.ts gate /tmp/r.json
  > ```
  >
  > Expected: `FAIL: pass^k 0.8750 below minimum 1` and `FAIL: failing tasks: task-05 (2/4 trials)`, exit code 1.

- **Hashtags:** two narrow tags only (#AIEvals, #AgentEvals); campaign data shows 3–5 hashtags underperform. Both are searchable keywords already present in the copy.
- **Reserved fact 1 (for replies about "just retry flaky tests"):** Anthropic's "Demystifying evals for AI agents" (Jan 2026) documents a correlated-failure case where Claude read the git history of earlier trials — trials sharing state fail together, and pass^k alone cannot untangle that. Their guidance: isolate environments first; gating on flakiness comes after. That is why this harness replays recorded tool traffic instead of hitting live services.
- **Reserved fact 2 (for replies about LLM-as-judge):** in the shipped calibration corpus, the judge measures kappa 27/43 ≈ 0.628 (ALLOWED) on English tool-args but exactly 1/3 ≈ 0.333 (BLOCKED) on Persian tool-args, with n=24 per cell. A judge that is calibrated in English is not thereby calibrated in Persian — which is why the calibration table splits by language and the gate refuses to let the weak cell certify.

## 3. BANNED-WORD CHECK

Passed: no "excited", "thrilled", "game changer", "revolutionary", "cutting-edge", "seamless", "next-generation", and no engagement bait.
