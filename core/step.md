# Step: one next action

`npx ai-engineering-loop step [--run <id>] [--json]` reads the Run's state and artifacts and returns exactly one next action. Every stage command's `--json` output carries the same step as `next`: `run`, `gate` (pass or fail), `goal probe|draft|freeze`, `impact confirm|skip`, `verify` (and `--final`), `review ingest` and `deliver`. The skill loop is: `run --json`, do its `next`, repeat. Call `step --json` only when the last output had no `next` (a new session, or after writing an artifact or spawning a subagent). Each skipped `step` call is one model turn less.

| kind | Meaning | Fields |
|---|---|---|
| `artifact` | write a file, then run the command | `artifact`, `command`, `docs` |
| `command` | run the command | `command`, `docs` |
| `do` | agent work (tests, implementation, spawn a reviewer), then the command | `text`, `command`, `then`, `fix` |
| `ask_human` | ask the human; never answer it yourself | `question`, `buttons`, `onYes`, `onNo` |
| `done` | the Run is delivered, reported, escalated or cancelled | `text` |

`ask_human` appears only for the Goal freeze, the blast-radius confirm and the delivery approval, never in UNATTENDED mode. `onYes` carries `--by "<their name>"`: the agent puts the human's own name there, never its own. A failed gate becomes the step until the Run moves on: its `fix` is the gate's own fix, redacted, from `gate-failures.jsonl`.

A step may name `docs` (a reference to read with `docs <name>`) and `skills` (an on-demand skill, `docs skills-on-demand`). Read those, nothing broader.
