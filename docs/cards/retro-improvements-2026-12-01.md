# Retro improvements — 2026-12-01

Cards for the "Improve" and "Drop or freeze" lists in `docs/retro-2026-12-01.md`. Items already carded elsewhere: usage roles (S-01), shallow Goals (G-01..G-05), proactivity and outcomes (A-01..A-06).

## Fixed decisions

- Measure before changing: R-01 lands first so every later card can show its effect in `stats` and bench.
- Freezing is not deleting. A frozen feature keeps its code and tests, leaves the agent skill, stays reachable through `ael docs` and the CLI, and gets no new work. Removal waits for a major release and another look at the data.
- Every new `gateError` has `{ why, fix }`; `fix` names the next command (for R-02, the `step` call).
- A change ships only if bench shows the cheap model improves and the strong model does not regress.
- No new runtime dependencies.

## Cards

| ID | Card | Done when |
|---|---|---|
| R-01 | **Gate-failure log**: every failed `gate <name>` appends to `RUN_DIR/gate-failures.jsonl` (separate from the hash-chained `events.jsonl`): `at`, gate, error code, host, model if known, attempt number. `ael stats` shows top failure codes per host+model; bench reports them per scenario. No messages or excerpts stored, codes only. | Test: failing gate writes one line, passing writes none; stats groups by code and host; file excluded from receipts and package audit. |
| R-02 | **`ael step --run <id> [--json]`**: computes the one next action from Run state and artifacts: `{ kind: do\|command\|artifact\|ask_human\|done, text, command?, artifact?, question?, buttons?, docs? }`. Gate failures return the failing gate's `fix` as the step. Every stage command's JSON gains the same `next` field. | Table tests: one fixture Run per state (STARTED → DELIVERED, plus ITERATE, reopened, cancelled) returns the expected step; `ask_human` only for freeze, impact confirm, delivery approval and `unknown` probe rows; flags allowlisted. |
| R-03 | **Skill rewrite around `step`**: SKILL.md loop becomes "call `step`, do it, repeat; ask the human only on `ask_human`; never skip a gate". Stage references stay for the detail `step` links to. Target: T1 parent context ≤ 50% of today's measured T1 budget. | `npm run check:skills`; `npm run measure` shows the cut; bench on one cheap and one strong model: compliance not lower, cheap model fewer gate failures (R-01). |
| R-04 | **Strict Run directory**: stage gates refuse files in `RUN_DIR` that look like stage artifacts but are not the expected names (`da-*.json`, `*findings*.json`, `goal*.md` other than generated ones), with a fix naming the right file and command. `deliver` deletes leftover `*.template.json`. | Gate test per pattern; generated files still accepted; templates gone after deliver. |
| R-05 | **Cancel reasons in history**: `run --abandon` already requires `--reason`. Copy a reason category (`wrong_task`, `superseded`, `blocked`, `too_big`, `other`, picked by keyword or given with `--category`) into `workflow-history.jsonl` and show it in `ael stats` and Studio Reports. | Test: abandoned Run's history line has the category; stats lists categories with counts. |
| R-06 | **Impact drift as one question**: outside-map files are collected silently during the Run and asked once at Deliver ("these N files were outside the map: accept / revise"). Accepting widens the map with `--by`. G-02 probe output seeds the initial map. | Test: no per-file warnings mid-Run; Deliver step (R-02) is `ask_human` when drift exists; accepted drift recorded in the receipt. |
| R-07 | **Four visible states**: `ael status --json` and the run report header carry `state: working\|waiting_on_you\|blocked\|done`, plus the one question when waiting and the blocking gate code when blocked. | Tests per Run state; skill report header uses it; Studio Live tab shows the same label. |
| R-08 | **Freeze list**: remove from agent skill text, keep in CLI + `core/`: T0 `quick start/finish` (skill says direct edit instead), recipe/node/workflow authoring, `learn` (until A-01 consumes it), UNATTENDED/overnight, `specbook`, `timeline`, `feature-map`/`next`/`debt`, `driver`, `spike`, `sandbox`, `measurement`, `safety`, `escalation`, `handoff`, `projects`. README "For people who want the controls" lists them as frozen. CHANGELOG notes the freeze. | `check:skills`; `measure` lower; a test asserts the skill does not name frozen commands; all existing tests still pass (code untouched). |

## Order

R-01 → R-02 → R-03 (one PR, T2 because R-02 drives gates). Then R-04 + R-05, R-06 (after G-02), R-07, R-08 together with R-03 or right after.
