# Step: one next action

`npx ai-engineering-loop step [--run <id>] [--json]` reads the Run's state and artifacts and returns exactly one next action. The skill loop is: `run --json`, then repeat `step --json`, do it, call `step` again. `run --json` and `gate --json` (pass or fail) carry the same step as `next`.

| kind | Meaning | Fields |
|---|---|---|
| `artifact` | write a file, then run the command | `artifact`, `command`, `docs` |
| `command` | run the command | `command`, `docs` |
| `do` | agent work (tests, implementation, spawn a reviewer), then the command | `text`, `command`, `then`, `fix` |
| `ask_human` | ask the human; never answer it yourself | `question`, `buttons`, `onYes`, `onNo` |
| `done` | the Run is delivered, reported, escalated or cancelled | `text` |

`ask_human` appears only for the Goal freeze, the blast-radius confirm and the delivery approval, never in UNATTENDED mode. `onYes` carries `--by "<their name>"`: the agent puts the human's own name there, never its own. A failed gate becomes the step until the Run moves on: its `fix` is the gate's own fix, redacted, from `gate-failures.jsonl`.

A step may name `docs` (a reference to read with `docs <name>`) and `skills` (an on-demand skill, `docs skills-on-demand`). Read those, nothing broader.
