{{frontmatter}}

# AI Engineering Loop

{{refLine}} Specs and references: `npx ai-engineering-loop docs <name> [--section <h>]`; never read whole spec dirs.

## Host rules

{{hostRules}}

## Commands

`init|status|refresh|sync-hosts|generate-*|stats|calibrate|skills`: run `npx ai-engineering-loop <command>` (`loop-commands`); do not commit unless asked. No task: offer `workflow interview` or a task; no Run. Otherwise: the loop. Upset at a repeat or wants a rule: `learn --transcripts`, offer its `try:`.

## Loop

`run --json [--mode report-only|assisted|unattended]` (`RUN_DIR` = `.ai-engineering-loop/runs/<runId>/`), then loop: do exactly the output's `next` step, repeat; `step --json` only when an output has no `next`. `ask_human`: ask its `question` with its `buttons` (`loop-hosts`); on yes run `onYes` with their name; otherwise `onNo`. Read the `docs` and `skills` a step names, nothing broader. Gate failures override prose. Never edit `state.json`/`current.json`.

Tier (from `run --json`; it only rises). Do not skip Goal Contract, verification, Devil's Advocate, or Judge gates; the tier only decides who fills them.
- **T0** trivial (docs/typo/lint): `quick start "<task>"` (run + `gate goal`), edit, `quick finish`; no subagents.
- **T1** normal: frozen Goal, red test, `verify --related`, lean DA, `review ingest`; Judge only on `judgeRequired`.
- **T2** risky (HIGH_RISK_PATH, DOT business logic, >10 files): add `loop-risky` (blast radius, Judge on STRONG_MODEL). Unseen risk: `run --new --tier T2 --tier-reason <why>`.

Before the first step: confirm the git toplevel is the project the human named; read `.ai-engineering-loop/glossary.md`, plus `lessons.md`/`workflow.md` if present; heed `learnings`. Do not run `sync-hosts` per run; if `hostSkills.stale`, ask the user.

Invariants (every tier):
- AC is a failure table. Do not freeze sunny-path-only. Chat agreement is not freeze.
- One red test per AC row (bugs: red repro) before the fix.
- Write claimed-vs-reality.md after `gate verification` passes. Do not spawn Devil's Advocate if the file is missing or any Claimed row lacks Reality.
- ITERATE to iteration 3 (or the recipe cap), each with a **new** DA.
- Never infer human approval; ask with host buttons (`loop-hosts`). A cancelled or unanswered question: stop and wait; never freeze yourself, and never set `AEL_GOAL_FREEZE_OK`.
- After each child `budget record` real usage or `--unavailable`; never invent.
- No secrets or hidden reasoning in activity text.

## Report header

The final report starts with `loop-deliver`'s execution-mode block; never claim independent execution without a subagent result. Unused AVAILABLE tool: add `(reason: <why>)`.
