# Goal probe, goal critic and model profile

Cheap models meet the Goal's shape checks but rarely think of the questions that make a Goal deep. AEL asks them in code.

## Goal probe (T1, T2)

`npx ai-engineering-loop goal probe --run <id> [--json]` writes `RUN_DIR/probe.json`: rows built from repository data for the files the task points at.

| Row kind | Source |
|---|---|
| `caller` | files that import or require a focus file |
| `guard` | nearby validators, permissions, policy, audit, format, schema or migration files |
| `history` | fix or revert commits on the focus files in the last 90 days |
| `lesson`, `past-finding` | `lessons.md` lines and BLOCKER/HIGH findings of earlier Runs on those paths |
| `test` | existing tests in the area |

Caps: T0 0, T1 12, T2 25 rows (half with `model_profile: lean`). Rows hold paths and one-line summaries, never file contents.

Every row needs an answer in the draft's `probeAnswers`, or `goal draft` refuses with `PROBE_UNANSWERED`:

```json
"probeAnswers": {
  "P-1": { "kind": "ac", "ac": "AC-2" },
  "P-2": { "kind": "out_of_scope", "reason": "read-only path, not touched" },
  "P-3": { "kind": "unknown", "question": "Keep the old column order?" }
}
```

`unknown` rows are shown to the human with the freeze question. `ael step` runs the probe first.

## Goal critic

Before the freeze question (T2 always; T1 with `model_profile: guided`), `step` asks for a fresh `goal-critic` subagent with only the draft Goal, `probe.json` and the impact preview. It returns at most 5 items (missing edge case, weak probe answer, unchecked assumption, sunny-path AC, untestable AC). Save its output to a file and run `goal critic --run <id> --file <output> --unavailable|--input <n> --output <n> --json`: one call writes `RUN_DIR/goal-critic.json` bound to the draft revision, records the critic's usage, and returns the freeze question as `next`. The items are shown with Freeze/Revise; the human decides.

## Model profile

In `.ai-engineering-loop/workflow.md`:

- `**model_profile**: guided` (default) or `lean`. No gate changes with either.
- `**effort_goal**`, `**effort_review**`, `**effort_maker**`: `low|medium|high|xhigh|max` or `none`. `step` adds `effort` to the matching step; hosts without per-subagent effort ignore it.
