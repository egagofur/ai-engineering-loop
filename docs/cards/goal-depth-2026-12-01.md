# Goal depth for cheap models — 2026-12-01

Observed by the owner: with the same AEL, Opus 5.5 (medium) digs past the rules before freeze, while Gemini Hydrogen (medium) runs every stage but writes a shallow Goal and stops after its answer. Behaviour matches, results do not.

Cause: Stage 1 checks shape, not depth. `goal draft` requires a restatement, a failure table and `path:line` facts; a model can meet all of it minimally. Cheap models answer specific questions well but rarely generate the questions. Depth is the questions.

Principle: **move depth from the model's head into tools and gates.** Code generates the questions from the repo; the model answers each one; the gate checks every one is answered. Proactivity is handled in `agent-native-2026-12-01.md` (A-01/A-02, incl. the follow-ups artifact).

## Fixed decisions

- Evidence over prose: probe rows come from repo data (callers, tests, git history, lessons, past findings), never from a model's list.
- Answers are one of three kinds: `ac` (names the AC or failure case it became), `out_of_scope` (with a reason), `unknown` (becomes a question for the human). No free-text "considered".
- The tier stays about task risk. The new `model_profile` is about model capability. Neither lowers the other.
- Strong models are not slowed down more than today: the lean profile keeps probe output short.
- No new runtime dependencies.

## Cards

| ID | Card | Done when |
|---|---|---|
| G-01 | **Goal-depth bench**: scenario field `hiddenEdgeCases[]` (id, description, match keywords or path) seeded in the scenario repo (a sibling caller, an existing validator, a past revert in git history, a permission check). Bench scores `goalDepth` = share of hidden cases present in the frozen Goal's AC or failure cases, and reports it per host+model next to compliance. 3 new scenarios (T1 feature, T1 bugfix, T2). | Schema updated; scoring tested on canned frozen Goals (0/3, 2/3, 3/3); `bench compare` shows the delta; baseline recorded for the owner's Opus and Gemini runs in the PR. |
| G-02 | **`ael goal probe --run <id> [--json]`**: from the task text and the first impact guess, builds a worksheet: callers and siblings (`context related`), tests touching those paths, `git log` hits for fix/revert on those files (last 90 days), `lessons.md` and past `findings.json` for the same paths, nearby validators/permissions/migrations (reuse `verification-lanes` risk patterns). Writes `RUN_DIR/probe.json` bound to the Goal revision. Caps rows by tier (T0 0, T1 ≤ 12, T2 ≤ 25). | Tests on fixture repos per source; caps hold; no source excerpt beyond `path:line` and a one-line summary; flags allowlisted. |
| G-03 | **Probe gate in `goal draft`**: when `probe.json` exists for the Run, every row needs an answer (`ac`/`out_of_scope`/`unknown`) in the draft (`probeAnswers`). Missing rows → `gateError` with `why` naming the row ids and `fix` naming `goal probe --run <id> --json` and the draft field. `unknown` rows are listed at the freeze question. `loop-goal` gets one line: run `goal probe` before drafting (T1/T2). | Gate tests: unanswered row fails, `ac` pointing to a missing AC fails, all answered passes; every new `gateError` has `{ why, fix }`; `check:skills` and `measure` in budget. |
| G-04 | **Goal critic**: before the freeze question at T1 (guided profile) and T2 (always), spawn a fresh subagent with only the draft Goal, `probe.json` and the impact preview. It returns at most 5 items: missing edge case, unchecked assumption, sunny-path AC, AC not testable. Items are shown with the Freeze/Revise buttons; a human may freeze anyway. Prompt body in `agents/shared/goal-critic.body.md`, mirrored per host like DA/Judge. | Body identical across hosts (existing test pattern); bench G-01 shows `goalDepth` change with critic on vs off (`bench --without goal-critic`). |
| G-05 | **`model_profile`** in `workflow.md`: `guided` (default) or `lean`. Guided: full probe caps, critic at T1+T2, explicit checklists in `loop-goal`. Lean: probe caps halved, critic only at T2. Optional per-stage effort hint (`effort_goal`, `effort_review`, `effort_maker`) passed to hosts that support it (Claude subagent effort); others ignore it and the run report says so. `generate-workflow` writes the keys with comments. | Tests for both profiles; `generate-workflow --write` output; G-01 bench rerun shows lean does not lower `goalDepth` for Opus and guided raises it for Gemini (numbers in the PR). |

## Order

G-01 first (baseline), then G-02 + G-03 (one PR), G-04, then G-05 once G-01 numbers exist. Can run alongside the A-cards; A-02's follow-ups artifact covers the "stops after its answer" half of the observation.

## Out of scope

- Picking or routing models for the user.
- Lowering any gate for the lean profile.
- A probe that reads whole files or sends code anywhere.
