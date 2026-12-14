# Host rules: subagent tools per host

Read only your host's section, before the first Devil's Advocate (DA) or Judge spawn. Every host shares the loop, budgets, and gates; only the spawn mechanics differ. REPORT_ONLY (`audit`) uses the same spawn tool for one `devil-advocate` report review (`loop-maker`); never report CONTEXT_ISOLATION_ONLY next to an AVAILABLE subagent tool without a reason. Modes: `TRUE_INDEPENDENT_AGENT`, `ISOLATED_AGENT_INSTANCE`, `FRESH_PROCESS_AGENT`, `CONTEXT_ISOLATION_ONLY`, `UNAVAILABLE`.

## Certification tiers

`hosts list` and `hosts doctor` show each host's tier (`lib/hosts/registry.js`). **full**: a real `default` recipe run with reviewer subagents and every gate is recorded (`certifiedBy`: recipe, AEL version, date). **experimental**: reviewer subagents install, no recorded run; follow your section below and report the mode you actually got. **instruction-only**: no subagents; run DA and Judge in-session as `CONTEXT_ISOLATION_ONLY`. The compact rules for these hosts: `npx ai-engineering-loop docs AGENTS` (≤2 KB). No host is `full` until such a run is recorded.

## Claude Code (and Kiro-backed strict proxies)

Strict proxies (including Kiro) return HTTP 400 `REQUEST_BODY_INVALID` on unknown keys:
1. Use only tools that exist in this session. Spawn subagents with **Task** (or **Agent** if that is the only one), passing only `subagent_type`, `description`, `prompt`, and `run_in_background: false` only if the schema has it. Never invent other keys.
2. `subagent_type: devil-advocate` / `judge`; `general-purpose` only if rejected. No Task/Agent tool: review in this session as `CONTEXT_ISOLATION_ONLY`.
3. Bash or Write says "cannot determine the safety" or 400: stop that tool, do not retry, use Read/Grep/Glob, and tell the user to leave auto permission mode or add a permissions.allow rule, then start a new session.
4. Models: `/models` when it exists; never type a model name.

## Grok CLI

1. `spawn_subagent` present and `GROK_SUBAGENTS` not `0`: review is **INVOCATION_AVAILABLE**; **PROVEN** only after a child returns its own `subagent_id`. Otherwise use `CONTEXT_ISOLATION_ONLY`, disclosed; never call it a subagent review.
2. Siblings only (depth limit 1): `capability_mode: "execute"`, `background: false`, `isolation: none`, no `resume_from`. Forbidden `subagent_type` for DA/Judge: `caveman:cavecrew-reviewer`, `caveman:cavecrew-builder`, `caveman:cavecrew-investigator`, `explore`, `plan`. Unregistered: `general-purpose`, agent spec prepended, `description` prefixed `[devil-advocate]`/`[judge]`.
3. Models: `grok models` (drop grok-imagine-* and video); never type a model name. Headless `grok -p` is `FRESH_PROCESS_AGENT` only once it prints a model response.
4. Alias: `NATIVE_SUBAGENT` → `TRUE_INDEPENDENT_AGENT`.

## Antigravity (IDE, 2.0, `agy` CLI)

1. If `invoke_subagent` (or Task) exists, spawn `devil-advocate` then `judge` (custom agents with `subagent: true`) as siblings, wait for each result before the next step; `general-purpose` only if the named type is rejected. Do not use `browser_subagent` (or the `browser` subagent).
2. No subagent tool: run the same budgets in this session as `CONTEXT_ISOLATION_ONLY`; do not claim independent agent execution.
3. Models: the host catalog (`/models` when it exists); never type a model name.

## Gemini CLI

1. Subagents `devil-advocate` and `judge` live in `~/.gemini/agents/` after `sync-hosts`; delegate to them by name when the session exposes them, one at a time, and wait.
2. Otherwise `CONTEXT_ISOLATION_ONLY`. Models: `/model`; never type a model name.

## Codex CLI

1. Custom agents `devil-advocate` and `judge` live in `~/.codex/agents/*.toml` after `sync-hosts`; spawn them as sibling agents when the session has a spawn tool, and wait for each result.
2. Otherwise `CONTEXT_ISOLATION_ONLY`. Models: the host catalog; never type a model name.

## Cursor, GitHub Copilot, OpenCode, Factory Droid, Augment, Qwen Code, Kiro, Junie

1. `sync-hosts` installs `devil-advocate` and `judge` in the host's own agent format. Delegate with the host's subagent tool by that name (Cursor subagents, Copilot custom agents, OpenCode `@devil-advocate`, Droid Task `subagent_type`, Auggie subagents, Qwen `/agents`, Kiro custom agents, Junie subagents), one at a time, and wait.
2. No subagent tool, or the agent is missing: `CONTEXT_ISOLATION_ONLY`.

## Other hosts (Windsurf/Devin, Amp, Zed, Goose, Cline, Roo, unknown)

1. Use a native subagent only if it can run the DA or Judge prompt with a fresh context and return its own result; read-only research subagents qualify only for DA.
2. Otherwise run DA and Judge in this session as `CONTEXT_ISOLATION_ONLY`, disclosed, with the same budgets.

## Asking the human

Every decision that is the human's (freeze the Goal, a diagram view, RUN_CONFLICT worktree/resume/abandon, fix DA findings or deliver as-is, approve delivery, keep or remove a delivered worktree, a tier change) goes through the host's structured question tool when it has one, so the human clicks instead of typing:

- Claude Code: `AskUserQuestion`. Antigravity, Cursor, Codex, Gemini and others: their native ask/options UI when the session offers one.
- One question per decision; 2-4 options; your recommendation first with "(Recommended)"; each option a short label plus one line on what happens next.
- CLI JSON that already lists choices (`conflict.options`, `diagramOptions`) maps one option per entry; keep the command each option runs.
- No such tool: a numbered list with the exact words to reply, recommendation first.
- Only the human's own answer counts. No answer, a timeout or a changed subject is not approval.
- Cancelled, unanswered, timed out, or a non-interactive "continue without an answer": stop. Ask in the user-visible message and wait for the next turn. Do not freeze and do not edit.
- Freeze (default policy `goalFreeze: host-question`): options **Freeze** / **Revise** with the goal summary; run `goal freeze` only after Freeze (`loop-goal`). No question tool: ask in chat and wait for the word "freeze". `goalFreeze: strict` (`policy show`): the human clicks Freeze in Studio or runs `goal freeze` in their own terminal and types the code; never type it, and a non-interactive call is refused. Never set `AEL_GOAL_FREEZE_OK`.
