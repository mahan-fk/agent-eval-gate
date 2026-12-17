# LINKEDIN — agent-eval-gate launch post

Paste-ready content. Post body carries no links (LinkedIn reach practice); the repo link goes in the first comment. Post draft: 207 words excluding hashtags.

## 1. POST DRAFT

Your eval is green because your agent got lucky.

I ran my own demo suite both ways. One trial: green, all 8 tasks pass. Eight trials: 7 of 8 tasks pass every trial, task-05 does not, and pass^8 lands at 0.875. At k=4, task-05 passes 2 of 4 times. The regression was already there; the single run just rolled the right verdict. Replaying the full suite at k=8 costs about 0.3 ms, so a single-trial gate is a choice, not a constraint.

The gate also watches for verdict flips across identical replays: if the same seed produces different verdicts, the nondeterminism is in your harness, not your model, and nothing downstream can be trusted.

And it calibrates its judge per criterion and per language with Cohen's kappa. In my corpus, en/tool-args measures 0.628 and is allowed to gate; fa/tool-args measures 0.333 and is blocked. The judge is fine in English and uncalibrated in Persian, so it does not gate that criterion in that language.

The repo is a CI-gate harness for tool-calling agents: record/replay tool fixtures so only model nondeterminism is exercised, pass^k across k trials, flip detection across identical replays, budget assertions, and per-language kappa calibration. The corpus is 8 tasks, 5 English and 3 Persian.

Link in comments.

#AIEvals #AIagents

Hashtags optional (max-3 rule): #AIEvals is a small exact-interest tag, #AIagents is a high-volume discovery tag. Cutting both affects nothing else.

## 2. FIRST COMMENT

Post within a minute or two of publishing.

Repo: [REPO_URL]

Reproduce the demo with two commands:

```bash
agent-eval-gate run fixtures/suites/regressed --trials 4 --out /tmp/results.json
agent-eval-gate gate /tmp/results.json
```

The first replays the 8-task suite 4 times deterministically; the second applies the gate: pass^k, flip detection across identical replays, budget assertions, and the per-language calibration policy.

Reserve facts for comment replies (ecosystem audit findings from research, not repo output; keep provenance in mind when quoting publicly):

- "Doesn't agent-evals already do this?" — It ships pass^k and kappa (niche adoption); evalshift-cli ships replay and budgets. No audited tool combines replay isolation, pass^k, flip-across-identical-replays as the gate signal, and per-language judge calibration.
- "Isn't this overkill?" — LangChain's Feb 2026 report: ~89% of agent teams cite observability, only ~52% run offline evals; Stack Overflow 2026: ~46% distrust AI output. The gap between watching and gating is the point.
- "Won't this slow CI down?" — Full 8-task suite at k=8 runs in ~0.27 ms; flip detection in ~0.06 ms. Cost is not the constraint.

## 3. VISUAL SPEC

Chart to attach: "Same suite. One trial vs eight."

Fastest path: crop panel 1 of `bench/results/throughput.svg` (760x520) — it already shows exactly this distribution. Rebuild spec for a standalone 1200x627 (LinkedIn 1.91:1) PNG at 2x:

- Canvas 1200x627, white background.
- Title, top left, 40-48px sans-serif (Inter or DejaVu Sans): "Same suite. One trial vs eight."
- Two horizontal bars of equal width, stacked, 24px apart, small label left of each:
  - Bar A, label "n = 1": one solid green segment across the full width. Caption below: "8/8 tasks pass. The suite looks green."
  - Bar B, label "k = 8": eight equal segments with 2px white gaps, task-01 through task-08 left to right; seven green, the fifth (task-05) red with a small "task-05" tag above it. Caption below: "7/8 pass every trial. pass^8 = 0.875."
- Optional callout on the red segment: "task-05: 2/4 passes at k=4".
- Colors, sampled from the actual chart: pass green #1a7f37, fail red #cf222e, label gray #222222.
- Alt text when uploading: "Two bars comparing the same 8-task suite: at one trial all tasks pass; at eight trials task-05 fails and pass^8 is 0.875."

## 4. TIMING PLAN

- When: Tuesday-Thursday, 8:00-10:00am ET. That window catches engineering leads and practitioners during their morning LinkedIn check, before their first meetings. The first two hours of engagement decide how far the post distributes (Monday is inbox catch-up, Friday attention decays).
- Engagement: reply to the first 5 comments within an hour of posting; replies keep the thread active and push it into commenters' networks. Pre-write two replies: (a) "isn't this just retrying flaky tests" — no, replay isolates harness noise, and flips across identical replays are a different, worse signal; (b) "we just use LLM-as-judge" — the kappa table: a judge fine in English and uncalibrated in Persian.
- Follow-up arc, 1-2 weeks apart, link post 1 in a comment under each:
  - Post 2, flip-across-identical-replays deep dive: the task-01 seed 7 story. Same seed, identical replays, different verdicts. The nondeterminism is in the harness, and it invalidates the gate rather than the model. The fixture pair is `fixtures/flaky/first-run.json` vs `second-run.json`; the flip line is `FAIL: flip: task task-01 seed 7 criterion tool-args: true then false`.
  - Post 3, the bilingual judge-calibration angle: the kappa table (en/tool-args 0.628 allowed; fa/tool-args 0.333 blocked; en/final-text 0.909; fa/final-text 0.822) and the point nobody in the ecosystem is making: per-language calibration as a gating condition.

## 5. METRICS TO WATCH

Check at 48 hours:

- Impressions (LinkedIn post analytics): whether the hook cleared the feed; watch the first-3-hours slope, not just the total.
- Profile clicks and follows from the post: whether readers wanted more of the author, not just the content.
- Repo clones and unique cloners (GitHub Insights > Traffic): the real conversion. 10 clones beat 10,000 impressions.
- Read on the arc: high impressions with near-zero clones means post 2 should open with the reproduction commands, not the story.
