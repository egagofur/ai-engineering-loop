# Skill telemetry and ablation — 2026-12-01

Two gaps found while comparing AEL with Uber's skill platform (`aifx` + Skill Workshop). Already covered, so not carded: gate ablation (`bench --without`, `lib/ablation.js`), clean-room eval (`npm run eval`, `ael bench` on sandboxed scenario repos, `npm run measure`), progressive loading, multi-host sync, build-from-source skills.

## Fixed decisions

- Evidence over prose: token figures come from the host's own records (transcript `usage` fields or host JSON output), never from a model's estimate. No source → `recordUsageUnavailable` as today (ASSISTED notes the gap, UNATTENDED fails closed).
- Transcript reading reuses the discovery in `lib/transcript-lessons.js` (Claude `~/.claude/projects`, Codex `~/.codex/sessions`) and the parser shape in `lib/bench-targets.js` `parseHostUsage`. Read-only; transcripts never copied into Run artifacts, only the summed counts.
- Skill-text ablation stays bench-only, same guard as gate ablation: bench env + repo marker, every removed section logged to the Run and the bench report. Never changes `skill-src/` or the shipped skill; it edits the copy installed in the sandbox host home.
- No new runtime dependencies.

## Cards

| ID | Card | Done when |
|---|---|---|
| S-01 | `ael budget record --from-transcript [--run <id>] [--host claude\|codex]`: find the host session(s) for the Run's repo and time window (Run start → now), sum `usage.input_tokens` / `output_tokens` (incl. cache read/create as separate fields) per model, attribute subagent sessions to roles (`reviewer`, `judge`, `maker`, other) from the agent name, append one ledger line per model+role. Idempotent per session id (re-running does not double count). | Tested on fixture transcripts for Claude and Codex: totals match, second call adds nothing, unknown host → `usage: unavailable`; flag allowlisted in `lib/cli-args.js`; `ael stats` shows the verification share from these lines |
| S-02 | Call S-01 automatically at stage transitions: `gate judge` and `deliver` (ASSISTED, best-effort, warning on failure) and an optional Claude Code `SubagentStop` hook installed by `ael hooks install` | gate path test: record written once per transition; hook install/uninstall/status covers the new hook; failures never block a gate in ASSISTED |
| S-03 | `ael calibrate` and Studio Reports use recorded cost per Run/role when present ("verification took 62% of tokens on T1 Runs this week"); no figure shown when only `unavailable` lines exist | calibrate test with mixed ledger; Studio report renders "unknown" not 0 |
| S-04 | Skill-text ablation: `ael bench --without-section <file>#<heading>` (repeatable; file under `skill-src/ael/`). Bench builds the host skill into the sandbox home with that section removed, runs the scenarios, and reports compliance rate, terminal-state match and tokens against a baseline run with the full skill | Unknown file/heading → `BENCH_USAGE` with the list of headings; marker + env required (real Run refuses); report lists removed sections; test with a fake host bin shows the section absent from the sandbox skill and present in `skill-src/` |
| S-05 | `ael bench --sweep-sections [--files loop-maker,loop-review]`: one ablation run per heading, ranked table "removing X changed compliance by Δ, tokens by Δ"; candidates with Δcompliance ≥ 0 and Δtokens < 0 marked "prune candidate" (advisory, a human decides) | Ranking tested on canned bench results; output has no auto-edit path |
| S-06 | Docs: `core/` entry for transcript usage and section ablation; `CHANGELOG.md` | `ael docs` serves it; `npm run measure` unchanged or lower |

## Later (not carded yet)

- Replay real trajectories: turn a Run recorded as a miss (`ael outcome record`) into a bench scenario (task, repo snapshot ref, expected terminal state). Needs a privacy design first: scenarios ship in the package, Run artifacts must not.

## Order

S-01 → S-02 → S-03 (telemetry, one PR), then S-04 → S-05 → S-06 (ablation, one PR).
