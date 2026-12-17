# SECURITY.md

## Threat model

`agent-eval-gate` processes untrusted-on-paper inputs: suite JSONL, results JSON and calibration labels are files a user or CI job could receive from elsewhere. It never executes tool calls, never follows network connections, and never evaluates suite content as code.

## Guarantees

- **No network.** No module in `src/` performs any network I/O. The documented live-LLM judge integration point (`createLiveLlmJudge`) reads `AGENT_EVAL_GATE_LLM_KEY` only when the factory is constructed, and the judge it returns throws instead of calling out: this harness makes no requests.
- **No code execution from data.** Suite, results and label files are parsed with `JSON.parse` and validated field-by-field (`src/adapters/suite-io.ts`). Nothing is `eval`ed, dynamically imported, or passed to a shell. The release gate spawns only fixed commands (`bun run lint`, `bun test`, the project's own CLI) with paths it constructs itself.
- **Strict validation before use.** Every foreign file is fully validated before any derived value is computed: task ids, languages (`en`/`fa`), turn durations, check shapes, verdict booleans, usage integers, kappa-range pass^k. Malformed input exits 2 with the offending line number rather than being partially consumed.
- **No secrets in artifacts.** Fixtures, benchmarks and results files contain no credentials and no dates. The single environment variable this package reads is `AGENT_EVAL_GATE_LLM_KEY`; it is only read, never written, logged or embedded in any output.

## Supply chain

Four dev-time dependencies (`commander` at runtime; `@biomejs/biome`, `@types/bun`, `typescript`, `fast-check` at dev time) are pinned in `package.json` and locked in `bun.lock`. CI installs with `--frozen-lockfile` under a pinned Bun (1.3.14), so a build reproduces the exact dependency set.

## Reporting

Open an issue in this repository with reproduction steps. For a repo under active development, public issues are the fastest route; do not expect a private channel.
