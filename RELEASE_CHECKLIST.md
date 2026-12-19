# RELEASE_CHECKLIST.md — agent-eval-gate

Pre-publication checklist. Items marked AUTHOR need a decision only the repository owner can make.

## 1. Pre-publish repository state (verified 2026-12-18)

- [x] `bun test`: 241 pass / 0 fail / 1,434 expect() calls, 8 files
- [x] `bun run gate`: 8/8 checks, `GATE PASSED — all checks green.`
- [x] Git: 7 commits, tag `v0.1.0`, clean working tree at packaging time
- [x] LICENSE: MIT file added at campaign packaging, `Copyright (c) 2026 Mahan` (matches the other five repositories) — holder line confirmed by the author (2026-12-19); package.json `license` field set to MIT at packaging
- [x] SECURITY.md, CHANGELOG.md, DECISIONS.md, LIMITATIONS.md, FAILURES.md, BENCHMARKS.md, docs/architecture.md present
- [x] GitHub username confirmed: `mahan-fk` (2026-12-19); release notes will be posted under it

## 2. Repository description and topics (paste-ready)

Description (136 chars):

```
Deterministic record/replay gate harness for tool-calling agents: pass^k gating, verdict-flip detection, per-language judge calibration.
```

Topics (10):

```
agent-evals  llm-agents  pass-at-k  evaluation  llm-as-judge  flaky-tests  ci  typescript  bun  testing
```

## 3. Repository-URL check (already applied 2026-12-19)

All `[GITHUB_REPOSITORY_URL]` placeholders in this repository were replaced with `https://github.com/mahan-fk/agent-eval-gate`. Verify before pushing (expect no output):

```bash
grep -rn "GITHUB_REPOSITORY_URL" README.md LINKEDIN_POST.md RELEASE_CHECKLIST.md   # no matches expected
```

## 4. After first push

- [ ] Push, then watch the first CI run (`.github/workflows/ci.yml`, ubuntu + macos, Bun 1.3.14).
- [ ] After the first green run, add the CI badge to the README status line:

```markdown
[![CI](https://github.com/mahan-fk/agent-eval-gate/actions/workflows/ci.yml/badge.svg)](https://github.com/mahan-fk/agent-eval-gate/actions/workflows/ci.yml)
```

- [ ] Verify the workflow filename in the Actions URL before pasting.
- [ ] Optional npm publish (deferred by the author, 2026-12-19; README keeps "not yet published to npm; install from source"). If published, update the README status line ("Not yet published to npm") and consider the npm badge `https://img.shields.io/npm/v/agent-eval-gate`.

## 5. Release v0.1.0

Tag exists locally and ships in the pushed history. GitHub release:

- Title: `v0.1.0 — pass^k, flips, and judge calibration`
- Notes draft (paste-ready):

```
First tagged release.

- Deterministic record/replay of tool traffic: only the model's nondeterminism is under test.
- pass^k gating: a task passes only when all k seeded trials pass; failing reasons name the task and trial counts.
- Flip detection across identical replays (zero-tolerance default).
- Budget assertions on tokens, cost (integer micro-cents), and recorded time.
- Per-(criterion, language) judge calibration with exact-rational Cohen's kappa; shipped corpus demonstrates an English-ALLOWED, Persian-BLOCKED judge.
- 241 tests, 8-check release gate green, benchmarks committed, bilingual (en/fa) fixture corpus.
```

## 6. Security and hygiene

- [x] SECURITY.md present
- [ ] Run `git log -p | grep -iE "api[_-]?key|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|github_pat_|sk-[A-Za-z0-9]{20}|PRIVATE KEY|Bearer [A-Za-z0-9._-]{20}" | head` once before pushing (expected: no hits; note `AGENT_EVAL_GATE_LLM_KEY` is a documented *name* of an unimplemented integration point, not a secret)
- [x] .gitignore excludes node_modules; no local paths in committed files
- [x] Actions permissions: read-only contents; no secrets required (verified in ci.yml)

## 7. Manual verification (fresh clone)

```bash
git clone https://github.com/mahan-fk/agent-eval-gate && cd agent-eval-gate
bun install
bun test                                                          # expect: 241 pass, 0 fail
bun run gate                                                      # expect: GATE PASSED
bun src/cli/index.ts run fixtures/suites/regressed --trials 4 --out /tmp/r.json   # task-05 en 2/4 0.5000, pass^k 0.8750
bun src/cli/index.ts gate /tmp/r.json                             # FAIL: pass^k 0.8750 below minimum 1, exit 1
```

Then open the README on github.com and check: the Mermaid pipeline renders, the calibrate transcript's two blocks align as code, the comparison table is not overflowing on mobile, and every relative link resolves.

## 8. LinkedIn launch

This repository is post #3 in the campaign order (see the campaign PUBLICATION_PLAN). The final post is `LINKEDIN_POST.md` in this repo (the repository URL is already in the post body); do one human editorial pass, and keep the two reserved reply facts (Anthropic's correlated-failure anecdote; the en-0.628-ALLOWED vs fa-0.333-BLOCKED kappa pair) for comments.
