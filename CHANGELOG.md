# Changelog

All notable changes to this project are documented here. Versions follow [Semantic Versioning](https://semver.org/). Entries under **Unreleased** ship with the next version bump.

## Unreleased

### Added
- **Prove stage: formal verification as a gate.** An AC can bind a formal model with `"verify": { "formal": { "engine": "tla", "model": "formal/Refund.tla", "properties": ["NoDoubleRefund"] } }` (engines `tla`, `quint`, `lean`, `kani`, `dafny`, `lemmascript`, `rattle`, `external`). Its properties are frozen with the Goal, and the model's property files (`.cfg`/`.matrix` for TLA+, `.statements` for Lean) are sealed at freeze, so a weakened invariant shows as `CONTRACT_CHANGED`.
  - `ael prove plan|run|status` runs the adapter named by `- **prove**: \`<command with {model} {engine} {properties} {reach}>\`` in `verification.md` and writes `RUN_DIR/prove.json`, bound to the gated diff. AEL ships no formal tool and never loads adapter code: the adapter is a separate process that prints one JSON object (`schemas/prove-result.schema.json`).
  - ael recomputes each target itself: every frozen property passes, `checker`, `vacuity` and `mutations` pass, `sync`, `baseline`, `replay`, `contract` and `trace` pass or are `not_required` with a reason, no `reproduced`/`reachable` counterexample, and hand-written models (`tla`, `quint`, `lean`, `dafny`) carry an Approximations ledger whose `path:line` locations exist. A missing tool is `unavailable`, never a pass; an adapter that says complete but exits non-zero is not trusted.
  - `gate review` needs `prove.json` for the diff (`FORMAL_UNPROVEN`); `gate judge` refuses PASS until every target is complete (`FORMAL_PROPERTY`, `FORMAL_VACUOUS`, `FORMAL_MUTANT_MISSED`, `FORMAL_COUNTEREXAMPLE`, `FORMAL_LEDGER`, `FORMAL_UNAVAILABLE`, ...). The verification gate leaves formal ACs and formal proof rows to the Judge, because Prove runs after it. `ael step` names `prove run` after verification.
  - Delivery writes formal proof rows: `covers` includes the model and its property files and the new optional `formal` field names engine, model and properties, so a later change to the code or the model makes the row stale and the next Run proves it again.
  - `- **formal_tier**: T1|T2` (default off): `goal draft` and `goal freeze` refuse a Goal that names `forbiddenTransitions` but binds no formal model (`GOAL_FORMAL_MISSING`) unless it sets `formalWaiver`.
  - ACs that rely on the `formal` key or layer `LF` without `verify.formal` still work and are listed as **LF unaudited** by `prove status`.
  - Built-in adapters for Quint, Dafny and LemmaScript: `ael prove adapter <engine> <model> --properties {properties} --reach {reach} --base {base}` runs `quint verify --backend=tlc`, `dafny verify` per property, or `lsc check` plus Dafny, and reports properties, vacuity (Quint reach states, Dafny `--warn-contradictory-assumptions`), mutations (`<model>.mutations.json`), sync (`// Source read at:` header, or `lsc check` for LemmaScript), baseline against `{base}`, and an optional `--trace-cmd`. Tools stay the project's own install, and every call runs in a temporary copy so the repository is not written. TLA+, Lean 4 and Kani go through the separate `ael-prove` package.
  - Recipe node `prove` between `verification` and `devil-advocate`, completed only by `prove run`. `default` and `high-risk` run it when the Goal binds a model (`when` on the new field `run.formal`); the new `formal` recipe always runs it, so `goal freeze` refuses a Goal without a model there. `validateRecipe` refuses a misplaced prove node or one skipped on anything but `run.formal`/`run.tier` (`BACKBONE_PROVE_PLACEMENT`).
  - The receipt carries a `formal` block and hashes `prove.json`; a formal AC is `PASS` only when its models are complete for the gated diff, and `verify-receipt` fails on `FORMAL_INCOMPLETE` or `FORMAL_STALE`. Studio's Run drawer shows each model's status.
  - `goal draft` answers `formalHint` for a Goal whose `forbiddenTransitions` no bound model checks yet: one invariant per pair (`NoCancelFromShipped`, written for TLA+ and Quint over `prevState` and `lastEvent`) and one reach state for vacuity, plus a `verify.formal` block when no AC binds a model. The `GOAL_FORMAL_MISSING` refusal lists the same definitions.
  - `npm run audit:package` now also fails on GPL licence text, SPDX GPL identifiers and files from the GPL formal adapters (`ael-prove`, agent-formal-verify), so AEL stays MIT while the adapter lives in its own package. `bench --without prove` ablates the gate in bench repos. See `ael docs prove`.

### Changed
- **Studio: Usage, Health and Activity (phase 4 of the Studio revamp).** **Usage** shows the tokens your agents used, from each project's usage ledger, for 7, 30 or 90 days: the total with input, output and cache reads, a share per role, a bar per day, tables by model and project, and the Runs that used the most (counts only, no prices; `GET /api/usage`). **Health** shows live updates, watched and missing projects, the GitLab inbox and notifications, each with what to do when it is not fine (`GET /api/health`). **Activity** is one feed of Runs started and ended, waits asked and answered, cards, and what you did in Studio. The sidebar gains Activity (Work), Usage (Insight) and Health (Configure).
- **Studio: one-at-a-time Inbox and a new Home (phase 3 of the Studio revamp).** The Inbox opens on **Needs you**: each Run that waits for you (oldest first) and each unread card, one at a time, with age chips for the whole queue and one main action (`Y`: Freeze, Open Run or Open card); `J`/`K` move and `N` marks a card read. Cards and Activity are the other two views. Home opens on a greeting, the day's facts in one line and a composer that writes the `ael run "<task>"` command (shell-quoted) for you to copy into your agent host, with starters; Studio still never starts a Run. The KPI tiles give way to the facts line, the Needs you card is a plain card with a brand outline, and Runs on Home open on the Run page.
- **Studio: Runs board by loop stage and a Run page (phase 2 of the Studio revamp).** The Runs board now has a column per stage (Goal, Build, Verify, Review, Judge, Deliver) for open Runs, then Needs you, Delivered and Stopped; cards show the run id, agent host and model, a status tag, iterations, blocking findings and the card number, and `J`/`K`/`H`/`L` move between them. A Run opens on its own page (`#/run?project=&id=`): the six stages with their times, every gate the Run passed in plain words with the time since it started, and what waits for you (Freeze), the pull request, the findings (blocking first) and unconfirmed assumptions. The Run drawer gains **Open page**. The Run detail API adds `timeline` (time, gate, states and actor from the Run's history) and `findingList` (severity, location, scenario, disposition).
- **Studio: new shell and look (phase 1 of the Studio revamp).** Pages move from the top navigation island to a left sidebar grouped as Work (Home, Inbox, Runs, Tasks), Insight (Reports, Planner, Timeline), Knowledge (Specbook) and Configure (Projects). A breadcrumb bar sits above each page with a "n need you" pill that opens the oldest wait, and a status bar below lists the keys that work and shows Live, Runs running and Runs waiting. `[` folds the sidebar to a rail of icons (remembered per browser; tablets always get the rail). The look is a white canvas with hairline cards, 8 px controls, the Geist typeface (replacing Urbanist, still self-hosted, OFL) and AEL orange on the primary button (ink text, 6.6:1) and on what needs you; six `--stage-*` colours are ready for the loop stages. The dashboard page is now called Home (route unchanged). Page titles lose the highlighter mark. Layout after [Software Factory V2](https://github.com/ski043/marshal-factory-v2) (MIT); no code or images from it. `studio/DESIGN.md` describes the new shell; phones keep the tab bar.

### Fixed
- **Quint on an old Java is unavailable, not a failed check.** `ael prove adapter quint` now reads Java's `UnsupportedClassVersionError` (Apalache 0.62 needs Java 21) and a missing Java, and reports the target `unavailable` (exit 3) with the Java version found and the one needed, instead of `incomplete` with a failing checker.
- The C-44 transcript-lessons CLI test no longer fails once its fixed fixture date is more than 30 days old; the fixture is dated relative to the clock.

## 4.4.3 - 2026-12-17

### Fixed
- **Reopens that changed no code no longer burn iterations.** Runs reached the iteration ceiling mostly through `run --reopen` calls made only to record evidence or tidy the diff, so the person was asked to approve iteration 4 or more for work that was already done.
  - `verify` without `--cmd`, and `verify --related`, now also run each AC's own `verify.command`. One call proves the ACs.
  - The verification gate refuses an AC whose command never ran (`AC_NOT_PROVEN`) while evidence is still open. Before, the Judge found it after the bundle was sealed.
  - After the verification gate, `verify --cmd "<AC command>"` records into `ac-proof.json`, bound to the gated diff, instead of failing with `VERIFICATION_ALREADY_GATED`. Any other command is still refused.
  - `gate maker --from-git` re-captures the diff in the same iteration until the verification gate passes, for example after removing a flagged comment or regenerating a file. Evidence recorded for the old diff moves to `superseded/<time>/`.

## 4.4.2 - 2026-12-16

### Fixed
- **Personal workflows installed before 4.4.1 are migrated.** A recipe that accepted the `impact-confirm-t2` proposal (or used `conditionalSkip`) still carried `when: run.iteration > 0`, so that node kept asking at every tier after the 4.4.1 fix. The first read of the recipe rewrites that exact condition to `run.tier matchesAny [T2, T3]`, raises the recipe version and keeps the previous version in `workflow/.history/<version>.json`. Recipes without it are read unchanged and nothing is written.

## 4.4.1 - 2026-12-16

### Fixed
- **A git submodule no longer empties the impact map.** `git ls-files` lists a submodule as one entry (mode `160000`), and reading it as a file failed the whole repository index, so the impact map came out empty and `goal freeze --confirm-impact` still confirmed it. The index now leaves submodules out, and skips (and names in `warnings`) any other tracked entry that is not a regular file instead of failing.
- **An empty impact map is never confirmed without anyone noticing.** The map says why it is empty in `warnings`, and `goal draft` shows them in `impactPreview.warnings`. `impact confirm` refuses an empty map with `IMPACT_MAP_EMPTY` unless `--allow <glob>` names files; `goal freeze --confirm-impact` freezes the Goal and leaves the map DRAFT, and `step` asks the human which files the change may touch (or to skip the map).
- **The suggested `impact-confirm-t2` approval asks only at T2 and T3, and in the same stop as the freeze.** `workflow suggest` wrote it with `when: run.iteration > 0`, which is always true, and the agent found it only when `gate maker` returned `NODE_NOT_READY`. Workflow conditions can now read `run.tier`; the node uses `run.tier matchesAny [T2, T3]`. Confirming or skipping the map (`goal freeze --confirm-impact`, `impact confirm`, `impact skip`) approves an `impact-confirm*` node by the same person, and `step` asks any other approval node that is READY before the Maker starts.
- **`--by` takes a person's name with a space everywhere `step` asks for one.** `deliver --approve`, `node approve`, `workflow accept|reject`, `run --abandon` and `run --reopen` refused `--by "Jane Doe"` (`INVALID_APPROVER` / `INVALID_RUN_ACTOR`) while `goal freeze` and `impact confirm` accepted it.
- **`workflow propose` applies `conditionalSkip`.** The answer gave its node the always-true condition `run.iteration > 0` and was read before `extraApproval`, `headsUp` and the extra steps added their nodes, so it did nothing. The named node now runs only at T2 and T3; an unknown node (`CONDITIONAL_SKIP_UNKNOWN_NODE`) or one that already has a condition (`CONDITIONAL_SKIP_CONFLICT`) is refused instead of ignored.
- **`step` no longer sends `verify --related` to a project without a `test_related` command** (it only failed with `NO_RELATED_COMMAND`); it falls back to `verify`.

## 4.4.0 - 2026-12-15

### Added
- **The Run contract is sealed at Goal freeze (#213).** `verification.md`, `rules.json`, `workflow.md`, `runtime-policy.json` and the proof ledger rows are outside the Run diff, so an agent could weaken a check, delete a rule or drop a proof row mid-Run and still reach PASS. `goal freeze` now records their hashes; `gate verification`, `review`, `judge` and `delivery` refuse with `CONTRACT_CHANGED` and name each change. A human accepts a change with `ael contract reseal --run <id> --by "<name>" --reason "<why>"` (same approval as freeze; agent names refused). `ael contract status` shows the state. Runs frozen before this release have no seal and are not refused. See `ael docs contract-seal`.
- **Verification integrity catches weakened tests, not only deleted ones (#216).** `gate review` now flags an existing assertion whose expected value changed, a strict assertion swapped for a weaker one on the same subject (`strictEqual` → `ok`, `toThrow(Err)` → `toThrow()`), and a rewritten snapshot or approval file. These are C-11 findings: VALID HIGH (BLOCKER at T2) that only a human dismissal can downgrade. A Goal that names the test file, or states the new value, exempts the change. Works for JS/TS (expect, assert, t.*), Python (unittest and bare `assert`) and Go testify.
- **The Goal Contract is checked for wording that reads two ways (#217).** `goal draft` lints AC statements and failure cases for vague words (`properly`, `user-friendly`, `dengan benar`), speed or size words with no number (`fast`, `cepat`), bare comparatives, open lists (`etc.`, `dll`) and `and/or`, and names a rewrite for each. It warns at T0/T1 and refuses at T2 (`GOAL_AMBIGUOUS`) unless the AC carries `ambiguityAccepted: "<reason>"`. `goal show` lists the hits.
- **The goal-critic names ambiguous sentences and conflicting ACs.** New kinds `ambiguous` (with two concrete readings) and `conflict` (naming both ACs). At T2, `goal freeze` now needs the critic's output for the revision being frozen (`GOAL_CRITIC_MISSING`); T0/T1 are unchanged.
- **Human corrections inside a Run are recorded (#218).** A freeze question answered with changes, an unfrozen Goal, `run --reopen`, a cancel, a human finding dismissal and a delivery follow-up each write one redacted line to `.ai-engineering-loop/corrections.jsonl`. `ael corrections` lists them; the same correction in 2+ Runs becomes a `correction` proposal, and `ael corrections to-eval <id>` writes a draft eval case under `evals/cases/drafts/` for a human to finish.
- **Delivery runs `learn`.** ASSISTED delivery mines the Run's findings into `learnings.json`, so `learningIds` fill without a manual step. A failure is a warning in the history and never blocks delivery.
- **Skill text ablation in bench (#219).** `bench --without-section <file|file#heading|atom:id>` removes that text from the sandbox skill copy only; `bench --list-atoms` names files, headings and stable atom ids; `bench audit-static` lists atoms in sections no recorded violation names (no host run); `bench --sweep-sections` runs a staged, cached sweep (file, then section, then atom) with early stop and ranks prune candidates. Advice only: nothing edits `skill-src/`. A real `ael run` refuses `--without-section` and `--without` with `BENCH_ONLY`.
- **Token receipt (#220).** `receipt.json` gains a `usage` block (input, output, cache reads, total and per role) read from the usage ledger, and `receipt.md` and `deliver` print one line such as `Tokens: 182k (maker 120k · reviewer 50k · judge 12k)`. A Run with nothing recorded says `Tokens: not recorded`, never zero. The digest covers the block as it stood at delivery; older receipts still verify.
- **Public with/without-ael benchmark protocol (#221).** `docs/benchmark.md` fixes the scenarios (the four with hidden checks), host and model pinning, at least 3 repeats per arm, the pass definition (hidden checks only, never the agent's claim), the token source and one-command reproduction. `npm run bench:public -- run --host <id> --model <id>` runs both arms and writes `bench/results/<date>-<host>-<model>.json` (`schemas/bench-public-result.schema.json`) with the table beside it; `table --readme` writes the README table between markers from the newest published file; `check` validates every file and that the README table matches, and runs in CI. The whole pipeline runs on the fake host in tests with zero tokens; no published run is included.
- **`ael try` (#222).** A scripted Run in a throwaway temp repo, about three seconds, no model and no tokens. A canned agent skips the test for its acceptance criterion and claims it passed; the real integrity scan and Judge gate refuse it; the fixed second iteration delivers with a receipt that `verify-receipt` checks. `--keep` leaves the repo, `--json` prints the stages. The README quick start mentions it first.
- `ael bench certify --host <id> --model <m>` measures how far a host gets through the loop on three certification scenarios: started, Goal frozen before edits, verify, review, Judge, delivery with a verified receipt. The record (`schemas/host-certification.schema.json`) goes to `lib/hosts/certification/<host>.json` with `--write`; fixture runs and hosts that could not start are never recorded. The README host table gains a **Measured** column (Certified, Partial at a named stage, or Untested) and `ael doctor` prints the measured level of each detected host as information (#223).
- **Property checks with counterexamples (#224).** A failing `property` (or `fuzz`) command now carries its shrunk input: `verify` prints `- counterexample:` and `--json` has `commands[].counterexample`, read from fast-check, Hypothesis, proptest and Go fuzz output. New `- **property_checks**: off|T0|T1|T2` in `verification.md` (default `off`): at or above that tier `goal draft` refuses a Goal with no AC bound to `"verify": { "key": "property" }` or `fuzz` (`GOAL_PROPERTY_MISSING`), unless the Goal sets `propertyWaiver`. Left off, a T2 draft answers `propertyHint` with the ACs that read like pure functions. Examples per language in `ael docs verification-loop`.

### Changed
- **README first screen (#226).** Headline, `ael try`, a with/without table and install now come first; the comparison states no number until the public benchmark (#221) has results ("pending benchmark"). The problem framing moved below the quick start.

### Fixed
- **No unbound AC at T1 (#215).** An AC with no `verify.command`, `key` or `layer` had status `unbound`, which `AC_NOT_PROVEN` ignored, so at T1 (where `fail_once` is off by default) an AC could reach Judge PASS with nothing checked. `ael init` now writes `- **ac_binding**: T1`: every AC at that tier and up needs a check, a `rubric`, or a written waiver (`verify.waiveBinding`, or `verify.waiveFailOnce`). `goal draft` and `goal freeze` refuse with `GOAL_AC_UNBOUND`; the rule is recorded at freeze and `gate judge` refuses PASS with `AC_UNBOUND`. Existing projects without the line, and Runs frozen before it, are unchanged. `scaffold goal` now includes a `verify.command` slot. See `ael docs ac_binding`.
- **`proofs.json` is shared by default (#214).** `core/proof-ledger.md` said the proof ledger is tracked, but `ael init` ignored the whole `.ai-engineering-loop/` folder, so teammates, CI and fresh clones never got a row and `PROOF_STALE` never fired for them. New projects get `.ai-engineering-loop/*` plus `!.ai-engineering-loop/proofs.json`. `ael doctor` warns when git ignores `proofs.json`, and `ael proofs track` rewrites an older ignore line in place (other lines untouched, symlinked `.gitignore` refused).
- **Ledger write failures at delivery are no longer silent.** A failed write to `proofs.json`, `features.json` or `debt.json` still delivers the Run, but it is kept in the Run history (`ledgerWarnings`) and printed by `deliver` and `gate delivery`.

## 4.3.1 - 2026-12-14

### Fixed
- **`refresh` no longer writes `verification.md.ael-new`.** Discovery guesses commands (`npm test` for a Gradle app, dropping custom `dbml`/`e2e` lines), so a `.ael-new` beside an edited `verification.md` proposed worse commands. Refresh now merges in place: your command section, every `**key**: value` setting you changed (such as `fail_once`) and sections only you wrote are kept, the protocol text is updated, and the old file is copied to `.ai-engineering-loop/.ael-backup/`. `refresh --json` lists it under `merged`.

## 4.3.0 - 2026-12-14

Fewer model turns per Run. A T1 Run on the step path now needs no `step` call, one human stop less, and two fewer bookkeeping calls; `npm run measure` counts the path the skill really prescribes.

### Changed
- **Every stage command returns the next step.** `goal probe|draft|freeze|critic`, `impact confirm|skip`, `verify` (and `--final`), `review ingest`, `deliver` and `quick start` (T1/T2) carry `next`, the same object `ael step` returns. The skill follows `next` and calls `step --json` only when an output has none. `review ingest` no longer points past `verify --final` straight to delivery.
- **Goal and blast radius in one question.** The freeze question from `step` shows the Goal with its `impactPreview` and runs `goal freeze ... --confirm-impact`. If that confirm fails, the Goal stays frozen and `step` asks the separate impact question.
- **Child usage recorded with its output.** `review ingest` takes `--unavailable` or `--input <n> --output <n> [--model <id>]`; new `goal critic --run <id> --file <output>` writes `goal-critic.json` bound to the draft revision and records the critic's usage in one call. No separate `budget record` for these children.
- **`review-pack` refuses an unready claimed-vs-reality.md** (`CLAIMED_VS_REALITY_INCOMPLETE`, rows to fix in `details`), and the `step` for an unready file names those problems and leads straight to `review-pack`.
- **A recorded delivery approval is not asked again.** After `deliver --approve --by <name>`, `next` (and `step`) is the finish command for that person; a delivered Run whose `deliver --no-follow-ups`/`--follow-up` already recorded follow-ups is done without a second follow-ups file.
- **Measurement.** `npm run measure` drives the real step path (probe, goal critic, follow `next`), and reports `step` calls, CLI output characters and host-specific `loop-hosts` reads (outside the 50% skill budget). `ael bench` records model turns when the host reports them (`num_turns`, "Turns p50/p90"); `budget record --from-transcript` stores `turns` per session. `bench --without critic` ablates the goal critic.
- **Skill text.** The loop follows `next`; `loop-hosts` drops two rules already in the always-loaded skill; delivery long form and `pr babysit` moved to `loop-commands`.

## 4.2.0 - 2026-12-14

Less looping for low-reasoning models: the fail_once gate now catches a missing proof binding at `goal draft`, and gate errors name the next command.

### Fixed
- **`fail_once` no longer passes an AC with no proof.** With `fail_once` on, `gate judge` used to pass when no AC had `verify.command`/`key`/`layer`: no binding meant nothing was checked. It now refuses with `FAIL_ONCE_UNBOUND`, also when a bound command never passed on the gated diff.
- **`goal draft` checks the binding before the freeze.** At the `fail_once` tier it refuses an AC with no `verify.command` (or key/layer) and no waiver (`GOAL_PROOF_UNBOUND`), while the Goal can still change. Before, this surfaced only at `verify mutate`, and the fix was a new Run.
- **`verify mutate` respects waivers.** A command whose ACs all waive fail_once skips its revert run (often a slow e2e suite), so the CLI exit code matches the gate. Planted mutants try the fastest covering command first. `NO_AC_COMMAND` now says when the frozen Goal has no binding, instead of suggesting another `verify` run.

### Changed
- **Judge PASS previews the receipt.** `gate judge` lists the ACs (`crossComponent` or `rubric`) that need `--evidence AC-n=<https-url>` at deliver (`receiptNeeds` in `--json`), before the receipt marks them MISSING.
- **Clearer next steps.** A recipe approval node in front of a stage (e.g. `impact-confirm-t2`) names its `node approve` command in `NODE_NOT_READY`. `ael docs fail-once`, `fail_once`, `mutate` and `mutation` open `proof-ledger`; an unknown doc name suggests close matches.
- **Skill text.** `loop-goal`: per-AC `verify.command` or waiver is required at the fail_once tier. `loop-verify`: L3 means any cross-boundary test, not only a browser; ask before a slow browser suite. Subagent rule: wait for each result (async-only hosts such as Factory included).

## 4.1.0 - 2026-12-13

Proofs outlive the Run and a check counts only after it was seen to fail. Bench can now compare the same host and model with and without AEL. Also in this release: a hard stop at the loop's iteration ceiling, less gate friction, and Studio layout and motion fixes.

### Proofs and bench
- **Proof ledger.** `gate delivery` records each AC proven by a command in `.ai-engineering-loop/proofs.json` (tracked) with the git blob hash of the files it covers (AC `covers` globs, else the non-test files of the diff). `ael proofs status [--check]`, `ael proofs cover <path>` (`NO RULE` when nothing covers it), `ael proofs retire <row> --reason`. See `ael docs proof-ledger`.
- **Stale proofs block the gate.** A diff touching code an earlier proof covers must re-run that proof: default `verify` adds it, and `gate verification` (backstop `gate judge`) refuses with `PROOF_STALE` until it passed. Delivery re-hashes the row.
- **`ael verify mutate`.** Fail-once proof for a Run: each AC command must fail with the change reverted, and small operator mutants on the changed lines must be caught. Crash-safe in-place edits, result in `RUN_DIR/mutation.json` bound to the gated diff; `--equivalent <id> --reason` records a mutant that cannot change behaviour.
- **`fail_once` gate.** `- **fail_once**: T2` in `verification.md` makes Judge PASS at that tier and above require the fail-once proof (`FAIL_ONCE_UNPROVEN`, `MUTANT_SURVIVED`); `verify.waiveFailOnce` covers behaviour-preserving ACs. `ael init` writes it for new projects; existing projects are unchanged until they add it. `ael step` names `verify mutate` when it is missing.
- **Bench with and without AEL.** Scenarios can carry `hiddenChecks` (files the agent never sees, run after the host exits); `ael bench --control` runs the same scenarios with no AEL in the repo; `ael bench headline <aelBenchId> <controlBenchId>` prints the one-line comparison. The T1/T2 scenarios carry hidden checks. Bench ablation gains `ledger` and `mutation`.

### Loop
- `run --reopen` is refused once the iteration reaches the loop ceiling; only `--by <person> --human-approved` continues. Agents were reading the `ITERATION_CEILING` tier as permission and reached iteration 8 to 11 on comment nits.
- `escalation approve --run <id> --by <person>` records a human approval (`human-approval.json`); a HUMAN-tier PASS needs it, so `verdict.humanApproved` can no longer be self-written.
- `gate maker --from-git` reports every added comment `file:line` (`commentWarnings`); `NOCOMMENT-*` findings carry the full `lines` list.
- Claimed-vs-reality: an `L3 waived: <reason>` reason may contain `;` and `,`.
- AC `verify.command` matching ignores secret redaction and `--shell` quoting, so an AC with an env secret in its command can be proven.

### Studio
- Pages no longer jump after their data loads: Projects waits for the run log and specbooks before ranking and sizing its cards (layout shift 0.54 → 0), Runs waits for pins before picking its default scope, Inbox keeps "Mark all read" in place (disabled when nothing is unread), KPI footers reserve the chip height, and off-screen list rows reserve their real height (`contain-intrinsic-size` 62px → 37px content box).
- Motion: icon buttons scale on press like buttons; hover lifts on cards, bars and the logo blink run only with a fine pointer; a tooltip opened right after another appears at once.
- Motion: the page entrance (rising title, tilting tiles, counters) plays once per visit; switching pages keeps only the short slide. Modals grow from their centre (0.95 → 1, no bounce), every exit eases out, and the nav pill settles in 0.3s instead of 0.55s. `studio/DESIGN.md` §6 matches.
- Long and extreme data: text cut off with an ellipsis shows its full value in a tooltip; long project paths wrap instead of running under the pin; a long specbook name truncates instead of widening the page on phones; unread badges cap at `99+` (the full count stays in the label); the Projects page computes each project's health once instead of filtering the whole run log per card.
- Contributors: `npm run dev:studio` serves Studio from source with hot reload and a dev-only data toggle (`?data=worst|empty|one|huge`, `?delay=ms`) for edge-case and loading-state checks. Not shipped.

## 4.0.0 - 2026-12-02

AEL becomes agent-first: the human only prompts, the agent follows `ael step`, loads skills on demand, digs before the Goal freeze, and proposes improvements from recorded data. Evidence per acceptance criterion: `docs/v4-claimed-vs-reality.md`.

**Breaking (4.0):**

- The skill loop is now driven by **`ael step`**: one next action per call (`artifact`, `command`, `do`, `ask_human` with buttons, or `done`), computed from Run state. `run --json` and `gate --json` carry the same step as `next`; a failed gate's fix becomes the step. See `ael docs step`.
- Skill text no longer names frozen commands (`specbook`, `timeline`, `feature-map scaffold`, `debt`, `learn promote`, `measurement`, `driver`, `spike`). They keep working from the CLI and `ael docs`; new work on them is frozen.
- `sync-hosts` installs only the loop skill, the Devil's Advocate and Judge agents, and `generate-adapter`/`generate-workflow` (52 KB per host, down from 147 KB across 7 skills). `ael-spec`, `task-impact-inquiry`, `project-onboarding`, `ael-code-simplifier`, the backend skill and the design/animation skills are served on demand: `ael skills list|find|show`. `skills find` matches the Run's files, task words and `adapter_type` from data in `adapters/skills-catalog.json`. Upgrading removes the former default skills when unedited; `sync-hosts --pack spec,quality` installs them again. See `ael docs skills-on-demand`.


- **Goal depth for cheap models**: `ael goal probe` builds a worksheet from repo data (callers, nearby validators/permissions/audit/migrations, recent fix/revert commits, lessons, past findings, tests). `goal draft` refuses until every row is answered as `ac`, `out_of_scope` (with a reason) or `unknown` (a question for the human). A new `goal-critic` agent reviews the draft before the freeze question (T2, and T1 with the default `model_profile: guided`). `workflow.md` gains `model_profile` (`guided`/`lean`) and per-stage effort hints. See `ael docs goal-probe`.
- **Proactive agent**: `ael proposals` ranks improvement proposals from recorded data (missing `init`, stale host skills, Devil's Advocate misses from `calibrate`, a gate rule failed in 3+ Runs, repeated transcript corrections, workflow suggestions, a skill loaded on demand in 3+ Runs). Each item has `apply`, `undo` and an evidence fingerprint; `proposals accept|decline|mute --id <id> --by <name>` records the human answer (refused in UNATTENDED and for agent names). After Deliver, `step` asks for `RUN_DIR/follow-ups.json`, then offers at most one proposal.
- `ael status --json` and `ael step` show one visible state: `working`, `waiting_on_you` (with the question), `blocked` (the same gate failed 3 times) or `done`.
- A bugfix Run whose gated diff touches files a Run delivered in the last 14 days records a `bug` outcome on that Run (`by: ael-auto`), so `calibrate` sees misses without a human typing them.
- Delivery requires follow-ups (`RUN_DIR/follow-ups.json`, or `deliver --follow-up "<title>: <evidence>"` / `--no-follow-ups "<reason>"`). The receipt names out-of-map files a human accepted, with who and when.
- `ael hooks install` also adds a Claude Code `SubagentStop` hook that records transcript usage after each subagent (best effort, never blocks).
- **Token usage from host records**: `ael budget record --from-transcript [--run <id>] [--host claude|codex]` sums Claude Code (parent = maker; subagents by agent type: Devil's Advocate and goal critic = reviewer, Judge = judge) and Codex usage inside the Run's time window, per model and role, with cache tokens separate. Session ids are hashed; re-running adds nothing. `gate judge` and `gate delivery` record it automatically (best effort). A new proposal suggests the lean review profile when checking takes over 60% of role-labelled tokens across 5+ Runs.
- Cancelled Runs carry a reason category (`wrong_task`, `superseded`, `blocked`, `too_big`, `other`) in history and `ael stats`.
- Gates warn about invented stage-artifact names in `RUN_DIR` (for example `da-iter2.json`) and name the real file; delivery removes leftover `*.template.json`.
- Changes outside the confirmed impact map are asked once at Deliver (`step`: Accept widens the map with `impact confirm --allow`).
- README "Get started" is one install line and the prompts you give your agent.
- Every failed gate now appends one line to `RUN_DIR/gate-failures.jsonl` (gate, rule key, host, model, attempt; no message text). `ael stats` lists the top failure rules overall and per host+model, and bench reports them per scenario.
- `ael bench` scores **goal depth**: `bench --suite depth` runs three new scenarios (`evals/depth/`) that seed edge cases (permission check, CSV escaping, sibling caller, over-refund, audit log) and report the share the frozen Goal names. Scenarios may declare `hiddenEdgeCases`.
- `ael bench --host antigravity-cli` runs `agy --print` (experimental).
- Tests no longer detect agent CLIs installed in node's global bin dir.

## 3.7.1 - 2026-12-01

The no-comments check stops flagging `//` inside regexes and URLs, and a dismissal that lost its `source` no longer comes back as a duplicate (#204).

- **Fixed:** the no-comments check no longer reads `//` inside a regex literal (`/^https?:\/\//`), a URL scheme such as `https:` or prose with an apostrophe in a multi-line template as a comment, so it stops raising false NOCOMMENT findings on those lines. Real comments after code, division or JSX still count.
- **Fixed:** a comment or no-comments dismissal that lost its `source` field is no longer ignored. The review gate matches it by its `COMMENT-`/`NOCOMMENT-` id and location, writes the missing `source` back, and does not add a fresh VALID HIGH duplicate at the same line; a downgrade without `dismissal.evidence` still fails the gate.

## 3.7.0 - 2026-12-01

An upset human who asks for a rule gets one offered at once: `learn --transcripts` makes a rule request a candidate after one session, ranks it by frustration, and Run lessons get the same ready `--forbid-api`/`--prove` command (#202).

- **Added:** `learn --transcripts` hears an upset human. A turn asking for a rule ("jadiin rule", "biar gak kejadian lagi", "make it a lint rule") marks its correction `requested`, and a requested correction is a candidate after one session instead of two; a request that names no code joins the correction just before it. Each candidate gets an `intensity` 0-3 (all-caps words, `!!`, frustration words, "berapa kali"/"how many times") that only orders the list; promotion still needs `--by` and `--prove`. More corrections count (`berapa kali`, `gak usah`, `how many times`), and a long message keeps its correction sentences instead of being skipped.
- **Added:** the agent offers the rule in the session: when the human is upset by a repeat or asks for a rule, it runs `learn --transcripts`, shows the ready `learn promote` command, and runs it only on their yes.
- **Changed:** `learn` promote candidates (lessons from 3+ Runs) get the same suggestion: a lesson that names code prints a ready `--forbid-api` command, with `--prove <commit>` when git finds it, instead of a `--check "<command>"` template. `--json` adds `suggestedFix` to each candidate.

## 3.6.0 - 2026-11-30

Worktree Runs keep their data: `deliver` copies `runs/<id>/` to the main checkout and keeps the worktree, offering removal; new `worktree remove` (#200).

- **Changed:** Worktree Runs: `deliver` no longer removes the worktree. It copies `runs/<id>/` to the main checkout (per file, idempotent, never over a main-checkout Run with the same id and later activity), then keeps the worktree. A terminal gets a `[y/N]` prompt; `--json` and agents get `cleanup.removeCommand`. `deliver --remove-worktree` removes a clean worktree at once; `--keep-worktree` skips the prompt.
- **Added:** `worktree remove [--run <id>] [--include-scratch]` removes one AEL worktree after copying its Run home; changed tracked files are never removed.

## 3.5.1 - 2026-11-30

Studio works on phones and tablets (every page reachable, 44 px touch targets), recovers from "offline" on the next good response, scans the project registry once per poll, and every Tasks card sits in a real column from its GitLab labels (#198).

- **Fixed:** Studio's Tasks board no longer puts cards in "No column". A card shows in its GitLab board list (matched without caring about case, so "Ready to review" is the "Ready to Review" list), else its workflow scoped label (`workflow::`, `status::`, `stage::`, `state::`, or the scope most cards share), else a label that is a board list in another project or a common workflow step ("Ready to Test"), else "Open" or "Closed". Column headers show the GitLab label colour, read through `glab` with the board lists. "Open" and "Closed" are not drop targets. Moving a card removes its old label as the card spells it.
- **Fixed:** Studio on phones and tablets. Specbook, Timeline, Reports and Projects were unreachable from the phone tab bar; it now shows four pages and a **More** menu for the rest. Run log rows keep the time beside the title instead of on a line of its own that pushed the title right, the Planner's project column is narrower and stays put while the hours scroll, and small icon buttons are 44 px on touch screens.
- **Fixed:** Studio stayed "offline" after one failed request even when the server answered again; the next successful fetch or event-stream message now marks it live. Studio also scans the project registry once per poll tick (a registry write or a freeze, cancel or init starts a new scan) instead of up to six times per request, and reuses the inbox's Run list within the same window.

## 3.5.0 - 2026-11-30

Studio navigates smoothly (route changes and entrances on the Web Animations API, only what is on screen animates, no re-render for unchanged data) and its database diagram is tidy by default with tables you can drag (#196).

- **Changed:** Studio's database diagram is tidy by default and its tables can be dragged. Tables are laid out left to right by their foreign keys (a referenced table sits left of the tables that point at it), each column is ordered so lines cross less, the drawing takes the screen's shape instead of a long strip (102 tables went from 12140x2014 to 6190x3484 px), and tables with no reference wait below. Drag a table by its card (Alt+arrows from the keyboard); its lines follow, the position is kept per project and schema file, and **Tidy** puts every table back.
- **Fixed:** Studio navigation and page motion stuttered. Every row and card animated on arrival, on screen or not (122 Runs meant 122 GSAP tweens for six seconds), the old page played a 180 ms per-card exit before the new one mounted, and all of it ran on the main thread while the new page rendered and refetched. Now the route change is one 110 ms fade out and one slide-in on the Web Animations API, entrances run on WAAPI too and only for what is on screen, a list lands within about 0.4 s, the run log refresh waits until the entrance has played, a tab clicked during a transition is no longer dropped, a refresh that brings the same projects, Runs or inbox no longer re-renders the page, long Run and Inbox lists skip layout and paint for rows far off screen, the nav pill fits its item after a late web font, writes its clip once per frame, and the "Needs you" button no longer has a CSS transform transition fighting its magnetic lean.

## 3.4.0 - 2026-11-30

Studio reads finished Runs as finished, fits its top bar on any laptop, shows each fact once and gains Linear-style charts; PR/MR receipts accept a formatted AC id (#193, #194).

- **Fixed:** Studio kept counting a delivered Run as the project's current Run ("1 h 39 min so far", "24 d 21 h so far"), because `current.json` still points at it. A finished Run now says how and when it ended ("Delivered 1 h ago · took 36 min") on Home and Projects, and its duration stops at the end.
- **Fixed:** the Studio top bar spilled over the logo and the search pill on screens around 1280-1600 px, worst when "Needs you" appeared. The nav now measures whether its labels fit and switches to icons when they do not, and the active pill stays aligned. The unused avatar is gone.
- **Changed:** Studio shows each fact once. Home drops the repeated "nothing waits for you" and lists only projects with a Run; Runs rows no longer repeat the outcome and duration their chips show; Tasks shows "Worked" only on worked cards; Projects hides a zero "Worktree Runs"; Reports drops the "in short" lines that repeated the tiles and hides metrics that are zero every week; Inbox shows a host-wide sync error once with the projects it hit; the Planner no longer stretches its axis back to midnight for a Run carried over from an earlier day.
- **Added:** Linear-style charts in Studio. Reports: a cycle-time scatter with P50/P85 lines (click a dot for its log), time in stage per week, and a weekday-by-hour map of when agents waited for you with your median answer time. Tasks: a card burn-up (assigned, worked, delivered). Projects: a health label (Needs you, Working, On track, Inactive), runs per week and the 30-day delivered rate, with projects idle for 14 days folded away. Inbox activity: one row per card per day.
- **Fixed:** Studio Planner showed a delivered Run as a plain black bar, the same as one with no outcome. Finished Runs now read as ended: delivered is green with a check, and reported, cancelled and escalated each carry their own icon and colour. The bar stops at the terminal gate, the tooltip says when the Run ended (for example "Delivered 10:48"), and the legend's running key is orange like the running bars.
- **Fixed:** the PR/MR receipt marked an AC ❌ "no claimed-vs-reality row with a Reality cell" when the AC cell in `claimed-vs-reality.md` had markdown around the id (`**AC-1**`, `` `AC-1` ``, `AC-1: …`), although the review gate accepted the same row. The receipt now reads the AC id the same way the review gate does.

## 3.3.0 - 2026-11-30

AEL Studio becomes a local workspace: GitLab tasks, run log, specbook, planner, reports, timeline and diagrams, in a new light design (#185-#191).

- **Added:** Studio pinned projects: a pin on each project card lists that project first everywhere; Tasks and Runs default to pinned projects.
- **Added:** Studio Drawings: a project's Excalidraw files and diagram images (and Excalidraw files beside the project) in one gallery, drawn by Studio and opened on a pan/zoom canvas.
- **Changed:** Studio's database diagram is a pan/pinch-zoom canvas with table search and a "connected only" view; charts show their values on hover; the Live status chip has no dot; Studio fits tablets (768-1100 px).
- **Fixed:** a `.dbml` file whose header comment contains `/*` (for example `// source: src/*.ts`) showed "No database schema found".
- **Added:** Studio diagrams: what a Run changed (from `diff.patch`, against its impact map), a database ERD from the project's `.dbml` files, and a specbook map with an agent-written overview cached by index hash (`ael specbook overview [--write <file>]`).
- **Added:** `ael timeline import <plan.xlsx|.csv>` and `ael timeline show`: import the project plan (no dependencies; the .xlsx is read with zlib) and compare it with the Runs that did the work. Studio's Timeline page shows plan and actual bars, days late and rows matched only by title.
- **Added:** Studio Reports page: lead time, cycle time, waiting on you, first-pass rate, iterations and blocking findings per Run, rework and throughput for the last 7 days against the weeks before, as sentences with sparklines; download as Markdown or CSV.
- **Added:** Studio Tasks page: your GitLab cards as a board with filters; drag a card (or Alt+←/→) to get the move preview, then confirm. Columns fall back to the project's or its group's GitLab board lists.
- **Added:** Studio Planner page: one day as lanes per project, a bar per Run on an hour axis, waits striped, and how many Runs ran in parallel.
- **Added:** Cancel a Run from Studio's Needs you card or the Run drawer, with the same rules as `ael run --abandon`, recorded in the audit log.
- **Added:** Runs page views: List, Board (by outcome) and Timeline (day lanes).
- **Added:** Specbook per project: filter the Specbook page by project, link a specbook to a project, see it on the project card. Specbook folder paths are no longer sent to the browser.
- **Changed:** Studio's brand mark and favicon are the AEL bot.
- **Added:** Specbook. Register a folder of Markdown specs once (`ael specbook add <folder>`, or from Studio) and read it in Studio's Specbook page: documents by kind, search by words, Feature ID, `TS-` or `GAP-` id, a reader with contents, tables and links, the GitLab cards that match each document, and the specs for each card. Indexed without AI and only when files change. Agents use `ael specbook find` and `ael specbook show --section` to read only what they need.
- **Changed:** Studio is now a workspace with five pages (Studio, Inbox, Runs, Projects, plus a Run and a card drawer), rebuilt in the visual language of `studio/DESIGN.md`: paper and ink cards on a warm grey ground, pill navigation with a sliding active pill, the Urbanist typeface served by Studio, AEL orange only for things that need you, light and dark themes with a circular reveal, `⌘K` search and `g`+letter shortcuts. Motion runs on GSAP and is skipped entirely under `prefers-reduced-motion`.
- **Removed:** the 3D restaurant kitchen, its bot and diners, and the vendored three.js. The Run's stage, waits and history now show as stage dots, the loop board and the Run drawer.
- **Added:** `ael run --issue <n|#n|issue url>` links a Run to its GitLab or GitHub card. Studio matches older Runs from `#n` in the task, the branch name or the delivery summary and marks them inferred.
- **Added:** Studio run log: one readable record per Run (start and end, time per stage, time waiting for you, iterations, verdict, findings, merge request, host). `GET /api/runs`.
- **Added:** Studio GitLab inbox: the cards assigned to you, polled every 2 minutes through `glab`, with an OS notification for new cards and cards moved into a watched column, and one catch-up summary after Studio was off.
- **Added:** Studio card actions (comment, move column, assign me, link MR), each previewed and confirmed, and written to an audit log. Studio never edits or closes a card.
- **Added:** add a project from Studio: scan your development folder for git repositories and run `ael init` in the background.

## 3.2.0 - 2026-11-24

Studio rewritten in Svelte 5 with a smoother 3D kitchen (#182, #183).

- **Changed:** Studio's interface is rewritten in Svelte 5, compiled with Vite into `studio/app/` (committed and shipped; Svelte and Vite are devDependencies, the CLI still has no runtime dependencies). A projects snapshot now patches only the rows, labels and chips that changed instead of rebuilding the list, the Run header, the details and the ring with `innerHTML`, so focus and typed names survive refreshes and animations no longer stutter on every update.
- **Changed:** smoother kitchen: the 3D scene renders at most 1.5x device pixel ratio and drops to 1x when frames run slow, and the overlay labels read cached sizes instead of forcing a layout per label on every frame.
- **Changed:** Studio's hashed JS/CSS assets are cached by the browser for a year; the page itself still revalidates on every load. Old `/js/*.js`, `/vendor/*` and `/styles.css` URLs are gone.
- **Added:** `npm run build:studio` and `npm run check:studio` (drift check in CI and before publish).

## 3.1.0 - 2026-11-24

A busy Studio kitchen with an order book, delivery approval recorded at once, and AEL never delivers code the Judge did not see (#179, #180).

- **Fixed:** AEL could deliver code the Judge never saw. `verify` recorded evidence against the gated `diff.patch` hash while it ran on the working tree, so a fix made after `gate maker` was verified but never reviewed; and `deliver` never compared the commit with the judged diff, so code added after Judge PASS and committed was delivered. `verify`, `gate verification` and `gate delivery` now compare the Run's change (from the commit the Run started on to the working tree, committed or not) with `diff.patch` and refuse with `DIFF_DRIFT`, naming the files and `run --reopen`. The same change committed or uncommitted still matches.
- **Fixed:** `gate maker --from-git` diffed against `HEAD`, so a change committed before the Maker gate failed with "found no changes against HEAD" and no WHY/FIX. It now diffs against the Run's starting commit; when there really is no change, the error says why and what to do.
- **Added:** bench sandbox scenario `rework` (deliver refuses unjudged code after PASS, `run --reopen`, loop again, deliver).
- **Fixed:** a Run stuck after Judge PASS when the code changed afterwards (for example test fixes for Devil's Advocate findings). `gate maker --from-git` overwrote the judged `diff.patch`, the Run could not take a new Maker diff, and `deliver` failed, so the only way out was `run --abandon`. Now `gate maker --from-git` refuses to overwrite a gated diff and names the new command `run --reopen --run <id> --reason <text>`, which starts a new iteration: the gated diff, evidence, ledger, verdict and approval move to `runs/<id>/iterations/<n>/`, and Maker, verification, review, Judge and delivery run again on the new diff, so the delivered diff is still the judged diff. The verification and stale-artifact gate errors name the same command. See `docs iteration-policy`.
- **Fixed:** DOT delivery could let GitLab close the card on merge. The adapter now says delivery never closes the card: commits and MR text reference the issue only as `Refs #<iid>`, `Related to #<iid>` or the bare URL, never after `Closes`/`Fixes`/`Resolves`/`Implements`, and never via `glab issue close`. The Coreview fix-commit template no longer reads `resolve <...>`. A test scans every DOT adapter file for closing keywords.
- **Fixed:** an approved delivery kept showing as waiting for minutes. The agent recorded your approval only in its last `deliver` call, after committing, pushing and opening the PR, so Studio and the notification kept asking. `deliver --run <id> --approve --by <name>` without a destination now records the approval at once (approval nodes, `delivery.json` with `approvedAt`; repeatable), and the delivery stage tells the agent to run it the moment you say yes; the full `deliver` still finishes the Run. Before, that call approved the nodes and then failed asking for `--destination`.
- **Added:** a busy Studio kitchen. Every other unfinished Run of the selected project (its main Run and worktree Runs, up to five) is a commis chef working in the back kitchen, seen through a wide pass window in the back wall: a bright stainless room where each one has its own steel island behind its station, with its own hob or board; hover names the Run and its step, click switches to it, and a station label shows `×N` when several Runs sit at the same step.
- **Added:** the order book. Click the book at the Order station (or **Order book**, `O`) to open a leather-bound ledger of the project's recent Runs, newest first, each stamped Passed, Served, Sent back, Cooking, Escalated or Void from its last Judge verdict; live worktree Runs are listed first. New read-only `GET /api/projects/:id/runs`.
- **Changed:** Studio speaks kitchen. The Run card is a pinned paper order ticket ("Order · project · tier · iteration", "Ordered 3m ago", "Bring it out?"), the activity card is a chalkboard ("On the stove", "Ready at the pass") with the AEL stage under it, and the header counts kitchens, chefs cooking and orders that need you. Diners have the bot's flat capsule eyes and blink; their hover name cards are gone (names stay for screen readers).

## 3.0.1 - 2026-11-24

Lighter, faster AEL Studio with the same scene (#177).

- **Changed:** AEL Studio is lighter and faster with the same scene and interactions. First load sends about 238 KB instead of 990 KB (brotli/gzip), and a reload sends about 7 KB (ETag revalidation, `304`). The kitchen's first frame comes sooner: three.js loads in parallel with the API calls, there is no throwaway WebGL probe context at boot, the procedural textures are built without per-pixel allocations, and shader compile no longer blocks on info-log reads. The 2 s project poll walks each Run tree once, which cuts filesystem calls per poll about 8x and the server's idle CPU about 4x with 28 projects. Report: `docs/audit/studio-perf-2026-11.md`.

## 3.0.0 - 2026-11-24

AEL Studio rebuilt as a read-only, machine-wide bot monitor with one action, Freeze: every project's bot works in a 3D restaurant kitchen (`docs/superpowers/specs/2026-11-22-studio-redesign-design.md`). Breaking for `ael studio`; see the Breaking entries and `core/local-workflow-studio.md`.

- **Fixed:** a Studio Freeze now records the same Run history as `goal freeze`: one `GOAL_FROZEN` lifecycle event (or the goal node's `NODE_COMPLETED` on a workflow Run) with the Studio actor, and the draft impact map, so recap and node evidence show Studio-frozen Runs. A background Studio no longer crashes when the starting terminal drops the IPC channel first. On phones the guest card sits clear of the Details button.
- **Fixed:** Studio on phones (600px and narrower). The kitchen camera frames the active station with its neighbours and pans with the bot instead of shrinking the whole counter; the six stations sit in a scrollable strip under the scene; the guest card is a bottom card that is never clipped; the run header is compact and takes over the "waiting for you" block; the ticket label moves clear of the bot's speech bubble (or hides) and bubbles stay inside the scene; buttons are at least 44px tall. The zoomed station view, on desktop too, is framed from the bot's size so the whole toque is visible.
- **Changed:** Studio chef bot and props. The bot wears a tall pleated chef's toque at every station (laurel on the brim at Order; the Critic swaps it for a dark beret). Its eyes are flat, unlit capsules drawn on the sphere with lid shapes for each mood: focused, serious at the Cook, a narrow suspicious squint at the Critic, worried, annoyed, angry, a blink and ^ ^ on click. The Cook tosses a frying pan (food flips and lands) over a flame that bursts with each toss and lights the scene warmly; reduced motion keeps a steady flame. The Head chef tastes a plated dish at the pass with a spoon and nods, rings the bell on a pass and pushes the plate back toward the Cook on an iterate; the gavel and hammer are gone. The Critic holds the magnifier over the plate, Taste and Order use the spoon, bowl, quill and notepad, Serve carries a tray with a cloche. Domes, bells and lids are no longer inside out, and polished metal reads as metal in both themes.
- **Changed:** Studio kitchen art and bot. The bot is a glossy orange sphere with two tall capsule eyes that carry its moods (blink, squint, angry tilt, wide eyes with a question mark, ^ ^ on click) and small station accessories (chef hat, laurel and quill, monocle and a near-black body for the Critic, gavel, tray with cloche); diners are spheres of the same family. The kitchen gets a warm tiled backsplash, a bracketed back shelf, a hood over the Cook station, pendant lamps over the pass, veined marble, brushed steel and wood grain, warm key, fill and rim lights with per-theme exposure, and larger, clearer props; the bot stands on the counter. Subtle micro-interactions: squash and stretch on hops, eyes follow the pointer, station hover lift, a bell wobble when the Judge passes, diners glancing at the bot, a check on a successful Freeze. Reduced motion keeps only fades.
- **Fixed:** the order sketch opens instantly: the recommended view is prepared while a Run waits for Freeze, the sheet shows a skeleton until a view loads, tabs keep their iframe and load lazily, and `goal/diagram?view=…&rev=<draft hash>` is cacheable while that hash is current. Switching projects in Studio no longer shows the shelves and jars twice: the kitchen is repainted in place instead of stacking a second one.
- **Added:** look before you freeze in Studio. While a draft with a `flow` waits for Freeze, the guest table, the Freeze chip and the project list offer **Look at the order sketch**: a sheet with the State, Storyboard and Lanes diagrams (recommended first), the undecided, hotspot and side-effect counts, and Freeze at the bottom. New read-only `GET /api/projects/:id/runs/:runId/goal/diagram?view=…` serves the diagram in a sandboxed iframe with its own hash-based CSP and writes no file; the Run detail carries `diagramOptions` and `flowCounts`. `freeze_diagram: off` hides it. The diagram page no longer uses inline style attributes.
- **Changed:** the Studio turntable is now an open restaurant kitchen: one counter read left to right with six stations (Order, Cook, Taste, Critic, Head chef, Serve) labelled with their AEL stage, status lamps (green done, pulsing orange now, dim pending, grey skipped), a ticket rail whose orange ticket follows the active station, a dashed "Sent back to the kitchen" path and "Iteration n of m" ticket after a Run goes back, a chef bot that walks between stations, the Devil's Advocate as a dark food critic, and a guest table for you ("Confirm the order?" with Freeze, "Bring it out?" for delivery approval). Wait lines are restaurant-flavoured. The flat ring fallback carries the same text.
- **Added:** Studio diners: a small dining area with animated NPC diners and hover/focus name tags. The named diners (a nod to people who inspired AEL) ship in `studio/diners.json`, generic diners fill the other chairs; override them with `studio.diners` in `~/.ai-engineering-loop/config.json` (max 6, validated, escaped).
- **Changed:** the Studio Saturn ring is now a turntable diorama: six procedural stage rooms on a round plinth (philosopher's study, workshop, lab, a dim Devil's Advocate room, courtroom, shipping dock) that turns the current stage to the front, status plaques and lamps per room, and the room view zooms into the same room instead of opening a separate scene. The bot is redesigned as a small robot with a clearcoat shell, glass visor and mood eyes. Rendering uses ACES tone mapping, soft shadows and a generated studio environment, all with core three.js (no addons, no downloaded models).
- **Breaking:** Studio is machine-wide. `ael studio` shows every project in the registry (`ael projects list`) and their worktree Runs, and reuses a running instance recorded in `~/.ai-engineering-loop/studio.json` (pid, port, URL; never the token). New flags: `--background` (detached, log in `~/.ai-engineering-loop/studio.log`), `--stop`, `--no-notify`; `--port` and `--no-open` stay. The per-project `<project>/.ai-engineering-loop/studio.json` is no longer written. `studio-layouts/` is no longer written either; it stays in the private runtime ignore list for one more release so 2.17 folders do not show as untracked, and is safe to delete.
- **Breaking:** the old control panel is removed: the wiring and recipe editor, layout save, node start/complete/fail/approve/retry, Run create/cancel/duplicate, Goal edit and unfreeze, answering questions and decisions, delivery adapter select, loop-limit changes, and their about 40 endpoints (`/api/bootstrap`, `/api/live`, `/api/validate`, `/api/install`, `/api/layout`, ...). Do these in the agent host or the CLI (`ael run`, `ael run --abandon`, `ael goal draft`, recipe files and `ael recipe`, `ael generate-adapter`); the table is in `core/local-workflow-studio.md`.
- **Added:** the new API: `GET /api/projects`, `GET /api/projects/:id/runs/:runId`, `GET|PUT /api/me` (the Freeze actor, stored as `studioActor` in `~/.ai-engineering-loop/config.json`), `POST /api/projects/:id/runs/:runId/goal/freeze` (requires `expectedHash`), `GET /api/events` (`projects` snapshots), `GET /healthz`. Projects are addressed by opaque ids; the browser never sends a path, and only `.ai-engineering-loop/` inside registry paths and their worktrees is read.
- **Added:** Freeze from the project list or the Run view in both `goalFreeze` modes (`goal.approval: "studio"`). `goal freeze` is now idempotent: freezing the same draft again returns `alreadyFrozen: true` with the original channel and actor, so the host question and Studio can both approve and the first answer wins.
- **Added:** one OS notification per new wait (Goal waiting for Freeze, delivery waiting for approval, agent question) via `osascript` on macOS and `notify-send` on Linux; never repeated, never for routine progress.
- **Added:** the selected Run as the loop ring of the approved design (option C): a card with the `<project> · <tier> · iteration n/m` eyebrow, the six stages as labelled dots on a front-facing circle (done green, in progress orange with a halo), the bot on the ring at the current stage (or the last done stage of a settled Run), and the current activity in the centre (for example "Devil's Advocate" with "3 findings · 1 blocking"). The ring is readable text at every width, including 375 px; there is no separate stage rail. With WebGL the bot is a glossy three.js sphere that glides to the new stage; without WebGL, with reduced motion, or if three.js fails it is a CSS bot. Project list rows show the bot icons (working, waiting with an outline, idle grey), `<project> · Freeze?` for Freeze waits, and the selected row as a raised card. three.js 0.185.1 (MIT) is vendored in `studio/vendor/`; still no build step and no runtime dependency.
- **Added:** Studio bot moods and rooms. A waiting bot escalates from a calm "?" (under 30 s) to tapping its foot, to annoyed (2 min), to ranting with steam (5 min), with fixed bubble copy per wait kind. Clicking the bot zooms into a stage room (low-poly diorama from primitives) with a glass card, the Freeze button when it applies, Previous/Next (←/→) across projects with an active Run, and Esc to zoom back out.
- **Changed:** the Studio Run view is one screen. The loop ring is a tilted, Saturn-like three.js ring (bands, gaps, drifting dust, pulsing current stage) with DOM stage names projected under each marker and a bigger bot riding it; the flat option C ring is the fallback without WebGL. The eyebrow, title, start time, wait chip and Freeze button float on the stage; findings, PR, receipt, Goal and assumptions moved into a **Details** bottom sheet (`D`, Esc, drag down on touch). Below 900 px the project list is a **Projects** menu.
- **Added:** Studio Goal tabs (Formatted, the default, and Markdown), a product top bar with count chips and a Live/Reconnecting/Offline indicator, and an interactive bot: a button that names what the bot is doing, per-stage animations (Goal writes like a philosopher, Review turns dark as the Devil's Advocate, Maker, Verify, Judge and Deliver have their own props), a hop-and-spin reaction on click or Enter, and a glance toward the mouse. The bot's glow is toned down. Reduced motion keeps still poses.
- **Changed:** the AEL orange brand on warm paper (light) or ink (dark, following the OS), all colours in `studio/tokens.css`, Geist when installed, motion per Emil Kowalski's rules with reduced motion keeping fades.
- **Fixed:** a Goal drafted with `goal draft` showed as "Agent asks you" instead of **Freeze?**, and after a Studio Freeze the Run kept waiting. The draft's freeze question is now shown as the Freeze wait; a Studio Freeze and a repeat `goal freeze` of a frozen draft answer it. A repeat `goal freeze` refuses an agent-like `--by` before recording anything. The list Freeze button sends the hash of the draft it was rendered with, so a changed draft gets 409.
- **Fixed:** a malformed request target (`GET http://[`) crashed Studio before auth; it now gets `400 Bad request`. `--background` no longer writes the session token to `studio.log` (the URL reaches your terminal over IPC, the log is `0600`), and its error output keeps multibyte log history intact. `readInstance` rebuilds the loopback URL from the stored port. Notifications run asynchronously with a timeout and are not repeated for waits already open when Studio restarts. A finished worktree Run shows an idle bot. List Freeze buttons name their target for screen readers.
- **Removed:** `ael studio --json`, which was accepted but did nothing; it is now an unknown flag.
- **Fixed:** the project list and Run meta showed `[object Object]` for Runs whose recorded tier is an object (`{ current, auto, source, ... }`); Studio now shows the current tier, and a T0 Run with such a tier dims Review and Judge.

## 2.17.0 - 2026-11-22

Fewer, merged skills: one `ael-spec`, receiving review in `loop-judge`, spec and quality installed by default (#173).

- **Changed:** fewer, merged skills. The six `ael-spec-*` skills are now one `ael-spec` skill: pick a stage with `/ael-spec brainstorm|draft|review|review loop|resolve|drift`, and the skill reads only that stage's reference. `ael-receiving-code-review` is merged into `loop-judge` ("Acting on findings"), and the `ael` skill now also triggers on review or MR/PR comments. Hosts list three AEL entries (`ael`, `ael-spec`, `ael-code-simplifier`) instead of nine.
- **Changed:** the `spec` and `quality` packs are installed by default with `core`; `backend` and `design` stay opt-in. On the next `sync-hosts`, the old `ael-spec-*` and `ael-receiving-code-review` skills are removed when unedited (edited copies are kept). `scripts/sync-spec-pack.js` still generates the skill from `vendor/egm/`.

## 2.16.0 - 2026-11-22

Goal freeze through host question buttons by default (#170), plus fixes from the usability rounds (#154, #155, #156, #157, #161).

- **Changed (#170):** a Goal freeze is approved through the host's question buttons by default. The agent shows the Goal, asks **Freeze** / **Revise** (Claude Code `AskUserQuestion`, Antigravity and others' option UI, or a chat question), and runs `goal freeze --json --latest --by "<human name>"` only after the human picks Freeze. No terminal and no typed code are needed; the Run records `goal.approval: "host-question"`. The 2.15.1 behaviour (Studio click or a typed code, non-interactive shells refused) is now `ael policy set --goal-freeze strict`. Agent-like `--by` names are still refused.
- **Fixed (#154):** the STE readability check no longer flags adjectives such as "missing id throws" or "Existing rows"; it flags only a real participle opening ("Keeping the filter, …").
- **Fixed (#155):** an unknown command with `--help` (`ael totally-bogus --help`) exits 2 with "Unknown command" and a "Did you mean" hint instead of printing the manual.
- **Fixed (#156):** `pr babysit --run <id>` on a Run with no delivered branch says to deliver first and names `pr babysit`, not `pr status --pr`; exit code 1 (`NO_PR_FOR_RUN`).
- **Fixed (#157):** `init` no longer labels a JS/TS project with no web or server framework (such as a small CLI) as `backend-api`. It uses `library`, marks the guess as LOW confidence, reports `JavaScript` or `TypeScript` from the project, and reads `default_base_branch` from git (`origin/HEAD`, else the current branch) instead of assuming `main`.
- **Fixed (#161):** `ael help learn` (and `learn --help`) shows every form: `learn`, `learn --transcripts`, and `learn promote`. Help for any command now joins all of its blocks, main form first.

## 2.15.1 - 2026-11-22

- **Fixed:** `goal freeze` no longer treats a `--by` name as approval. A non-interactive shell is refused for every name. The human types a short confirmation in their own terminal. Studio's Freeze click still counts. `AEL_GOAL_FREEZE_OK=1` is the test-suite hatch; agents must not set it (#162).
- **Fixed:** `goal freeze --by` accepts a human display name with spaces and unicode letters, such as `AEL Round3 Tester` (#168).

## 2.15.0 - 2026-11-22

Feature map, PR babysit, issue red-repro, and a restatement before the Goal; agent-safety fixes from the e2e test; overnight contract, prototype spike, garden, and stacked-run docs.

- **Added:** a verification one-pager (`docs verification-one-pager`): the gates in order, what `verify` records, and how the Judge uses that evidence.
- **Added:** how to coordinate agents and stack pull requests without a coordinator process (`docs coordinator`). `run --worktree --base <branch>` starts the worktree from that local commit. `--base` alone is refused, so the current checkout is not switched.
- **Added:** a weekly process-sampling playbook (`docs/playbooks/weekly-process-sampling.md`, also `docs weekly-process-sampling`). Read three recent Runs and check the loop was followed. No command.
- **Added:** `refresh --garden` reports stale learnings, feature-map rows whose paths match nothing, and old Runs (`docs garden`). It writes nothing unless `--yes`. `--yes` prunes those learnings and moves fully dead feature-map rows under `## Stale (garden)` after saving `feature-map.md.ael-backup`. Runs are never deleted.
- **Added:** a throwaway prototype spike before the Goal freeze (`docs prototype-spike`). `spike record --discarded --question "..." --learned "..."` writes `runs/<id>/spike.json`. It refuses a spike that was not discarded, and it refuses once the Goal is frozen. No arena and no second model.
- **Added:** an overnight contract for unattended runs (`docs overnight-contract`). `overnight check [--run <id>]` recomputes the morning packet from Run files: what the agent may do, when it must stop, and which files a person reviews in the morning. Exit 1 when the run was delivered without a person, or a stopped run is missing that packet.
- **Fixed:** `goal freeze` refuses an empty `--by` and agent-like names (`agent`, `ael-agent`, a model id such as `deepseek-flash`). The skill says a cancelled or unanswered question is not approval: stop and wait, and never freeze yourself (#162).
- **Fixed:** The skill confirms `git rev-parse --show-toplevel` is the project the human named before drafting. `goal draft` prints that path as `repoRoot` (#164).
- **Changed:** The `ael` skill description also matches an ordinary feature or bugfix in a repository that already has AI Engineering Loop (`please add`, `please fix`, `fix this bug`, `build this feature`, `tambahin fitur`, `Use AI Engineering Loop`). A one-line typo or "just change this line" stays a direct edit (#160).
- **Fixed:** `review-pack` keeps `context/diff-hunks.json` valid JSON. Debt, feature, and assumption notes are stored with `JSON.stringify` and an atomic write instead of being appended as Markdown (#163).
- **Fixed:** `verify` prints a bounded stdout and stderr tail, the exit code, and the evidence path when a command fails. `--json` includes `stdoutTail` and `stderrTail` (#153).
- **Changed:** `setup` without a TTY exits 2 and names `setup --yes` instead of looking successful. `setup --yes` exits 1 when no coding agent is installed. Get started tells agents and scripts to pass `--yes` (#148).
- **Fixed:** `run` rejects unknown `--*` flags with `INVALID_USAGE` and a suggestion. A typo no longer becomes the task or replaces the active Run (#150).
- **Fixed:** `feature-map scaffold` reads bullets under Features and Usage, `package.json` `bin` and scripts, and `src/<feature>/` directories. An empty result names the next step (#152).
- **Fixed:** `next` uses `feature-map.md` when `features.json` is absent. Its FIX example is valid JSON (#151).
- **Added:** `feature-map scaffold` drafts `.ai-engineering-loop/feature-map.md` (Feature | Where | Paths | How to reach | Driver) from routes, an OpenAPI or Swagger document, page files, or README headings. No signal writes a stub table with no rows. An edited map is never overwritten; the new draft is `feature-map.md.ael-new`. `init` and project onboarding offer the command and do not run it unless you say yes. `driver scaffold` names this command when the map is missing.
- **Added:** `pr babysit --run <id>` polls PR status with backoff. Failing checks start a T0 or T1 fix Run on the same branch and push it. Ready to merge, or changes requested, stops for a human. Merge stays with the human. `GH_UNAVAILABLE` matches `pr status` (`docs run-isolation`).
- **Added:** `run --from-issue <url|#n>` reads one GitHub issue (`gh issue view`) or GitLab issue (`glab issue view`) and drafts a red-repro Goal: one failing behavior plus the verify command that fails today. `outcome repro --file <path>` does the same from a pasted report. The issue connector is read-only (no comment, create, or edit). The Run then follows the normal loop (freeze, Maker, verification, Devil's Advocate, Judge, human-approved delivery). See `docs root-cause-analysis`.
- **Added:** a Restate block before acceptance criteria. The agent writes the problem in its own words (`problem`, `doneWhen`, `failIf`, `unknowns`) and leaves the human's method out. `goal draft` refuses a missing or blank restatement (`RESTATEMENT_MISSING`). `goal.md` prints the block first (`docs goal-contract`, Restate).

## 2.14.1 - 2026-11-21

Repo cleanup.

- **Changed:** repo cleanup (`docs/audit/repo-cleanup-2026-11-21.md`). Finished cards, board history, old designs, the issue #110 cut and QA pack, and old feasibility docs moved to `docs/archive/`; unused images, `README.npm.md`, `templates/repo-config/` and `examples/` removed; `social-preview.png` moved out of the package to `docs/brand/`. The package is 87 KB smaller.
- **Changed:** `scripts/init.sh` is deprecated: it now runs `npx ai-engineering-loop init` and will be removed in the next release.
- **Changed:** CI runs the release checks (`doctor --package`, `check:skills`, `audit:package`, `measure`); `ael help` lists every command again, including `gate`, `context`, `review` and `outcome`.

## 2.14.0 - 2026-11-21

Readable Goals for people (ASD-STE100 style) and skill headroom.

- **Changed:** `goal draft` and `goal freeze` print the readable Goal (`goal.md`) and the next step by default, everywhere. Agents and scripts pass `--json` for the full JSON (the skill does). Scripts that parsed the old default output must add `--json`.
- **Added:** a Goal for people. Every `goal draft` writes `RUN_DIR/goal.md` (What changes, Done when with proof and "Fail if" lines, Not in this change, Not confirmed yet), and `goal show --human` prints it. `goal draft` returns `readability` warnings in the style of ASD-STE100 Simplified Technical English (long or passive sentences, vague words, several actions in one sentence); they never block. The JSON for agents is unchanged (`docs goal-contract`, "Writing for people").
- **Changed:** skill headroom. The Judge and ITERATE steps moved to `loop-judge` (read only when `judgeRequired`, on T2 or on ITERATE), REPORT_ONLY / UNATTENDED / Maker intern to `loop-modes`, and the report header block to `loop-deliver`. SKILL.md 4000 -> 3757 of 4000 chars; T1 context 17853 -> 16626 of 17859. No rule was dropped.

## 2.13.0 - 2026-11-21

Newcomer UX from a clean Docker sandbox (cards C-47..C-56 in `docs/cards/novice-ux-2026-11-21.md`; rerun with `scripts/sandbox-e2e.sh`) and "dig first" (C-45, C-46 in `docs/cards/dig-first-2026-11-21.md`).

- **Changed:** `deliver` refuses while the reviewed change is not committed, and names the files and the `git add … && git commit` to run (C-47). Commit before `deliver`, as Stage 8 already said.
- **Changed:** `run` and `quick start` check git first (installed, inside a repo, at least one commit) and stop with WHY/FIX before creating a Run; `status` shows `Git: NOT READY` instead of claiming the context is current, and warns when git identity is missing (C-48).
- **Changed:** `quick start` on a different task while a Run is unfinished returns `RUN_CONFLICT` (exit 3) with the same options as `run` (C-54).
- **Added:** README Get Started is three commands (`npm i -g`, `ael setup`, `ael init`); `init`, `status` and `run` say `NOT INSTALLED` and point at `ael setup` when no agent has the skill (C-49).
- **Added:** `scaffold goal` writes a Goal Contract JSON template to `.ai-engineering-loop/drafts/goal.json`; `goal draft` refuses an unfilled template, explains itself when `--file` is missing, and warns when the draft lives outside `.ai-engineering-loop/`. `docs <name> --section` lists the sections when the name is wrong (C-50, C-55).
- **Changed:** `doctor` checks your machine (Node, git, git identity, agent skill, adapter CLI and login), and every problem names its FIX; warnings alone print `READY (warnings)`. The release checks moved to `doctor --package` (`npm run doctor`) (C-51).
- **Changed:** CLI basics (C-52): an unknown command exits 2 with "Did you mean …?" instead of the full help; `ael help [command]` and a short `--help` (`help --all` for everything); bare `ael` in a new folder shows a three-option menu and writes nothing (in an initialised project it shows `status`); `run` with no task and no Run, and `gate` with no name, explain themselves.
- **Changed:** review handoff (C-53): stage-order errors (`Node X is PENDING, not READY`) carry WHY/FIX naming the next ready stage; `gate judge` after a pass is a no-op that names the next command; `review ingest` on prose shows the minimal ledger.
- **Changed:** `init` no longer pretends an empty folder is a backend API, warns on an old Node, and tells you to commit the `.gitignore` it created; an untracked `.gitignore` that only ignores AEL stays out of the Maker diff. No colour codes when output is not a terminal or `NO_COLOR` is set; `goal draft`/`goal freeze` print a short summary in a terminal (JSON otherwise, or with `--json`) (C-55, C-56).
- **Changed:** the skill asks every human decision (freeze, RUN_CONFLICT, fix findings or deliver, approval) through the host's option buttons when it has them (Claude Code `AskUserQuestion`, Antigravity and others' native options), with a numbered fallback (`loop-hosts`, "Asking the human").
- **Added:** `.ai-engineering-loop/sources.md` (from `init`, `refresh`, `sources refresh`) lists the read-only sources on this machine (code, gh, glab, a Mattermost MCP, AEL history) and keeps your Scope section. `sources hint` / `sources record` with a per-tier gather budget (T0 0, T1 4, T2 8) cached in `runs/<id>/sources.json`; `budget record --role gather` (C-45).
- **Added:** Goal `statements` labelled fact / decision / assumption. The goal gate checks each fact's source (`path:line`, commit, recorded URL or `S-n`) and downgrades the rest to assumptions, which `status`, the receipt and the review pack show without blocking (C-46).

From poteto's live with Matt Pocock (cards C-43 and C-44 in `docs/cards/poteto-live-2026-11-21.md`).

- **Added:** `learn --transcripts` (C-44): reads local Claude Code, Cursor and Codex transcripts for this repository, finds corrections the human repeated across sessions, and saves them as candidate lessons (`L-T…`, redacted example only) with a suggested fix level and, for code tokens, a ready `learn promote --forbid-api … --prove <commit>`. `stats` lists the top repeated corrections.
- **Added:** `driver scaffold [--feature <id>] [--surface web|api|cli|launch]` (C-43): writes `.ai-engineering-loop/drivers/<feature>.mjs` (launch the app, drive the user steps, save evidence under `runs/<id>/evidence/`; exit 0 only when `EXPECT` matches) plus a README naming any gap, and fills the feature map's Driver column. It reuses the project's Playwright or plain `fetch`, adds no dependency, and never overwrites an edited driver (`.ael-new`). `doctor --harness` warns when a Driver command's file is missing and lists features with no driver when an e2e or smoke lane is set.

From pstack's scripts (cards C-41, C-42 in `docs/cards/pstack-scripts-2026-11-21.md`).

- **Added:** `worktree prune` buckets (C-41): `hold-wip`, `hold-live-run`, `hold-open-pr`, `review`, `scratch`, `safe`, plus size and age per worktree, biggest first. Worktrees with only untracked files are `scratch` and removed only with `--include-scratch`; an open PR holds a worktree; `--audit` lists every git worktree (others as `foreign`, never removed).
- **Added:** `pr status [--run|--branch|--pr] [--json]` (C-42): one `gh` snapshot with verdict `merged|closed|blocker|waiting|ready` and named blockers; a merged PR writes `runs/<id>/merge.json` once. `worktree prune` uses it to delete squash-merged branches without `gh`; `stats` and `recap` report merged Runs and delivery-to-merge time.

## 2.12.0 - 2026-11-21

Run isolation (cards C-37..C-40 in `docs/cards/run-isolation-2026-11-21.md`, issue #130; `docs run-isolation`).

- **Added:** `run "<task>"` with an unfinished Run on a different task returns `RUN_CONFLICT` (exit 3) with `live`, `idleMinutes`, `changedFiles`, a recommendation and exact commands to resume, start in a worktree, or abandon. A current Run with no task no longer resumes silently under a new task.
- **Added:** `run --worktree "<task>"` starts the task in a new git worktree (`ael/<slug>-<id>`) from HEAD and records it in `.ai-engineering-loop/worktrees.json`.
- **Added:** Stage 9 cleanup: after `deliver` in a worktree, run evidence is copied to the main checkout and a clean worktree is removed (branch kept until merged).
- **Added:** `worktree prune [--yes]` removes finished, clean worktrees and merged branches; `status` and `run` show a one-line hint. Uncommitted or unmerged work is never removed.
- **Changed:** `run --abandon` on a Run active in the last 15 minutes needs `--force-live`.
- **Changed:** task comparison for an unfinished Run ignores case and spacing.

## 2.11.0 - 2026-11-18

From pstack (cards C-29..C-36 in `docs/cards/proof-not-prose-2026-11-18.md`): less human re-checking, because the CLI runs the proof instead of trusting prose.

- **Added:** finding proofs (C-29): a VALID BLOCKER/HIGH finding may carry `proof.command`; `gate review` runs it and records `proofStatus`. A proof that passes (`not_reproduced`) stops the finding from blocking; destructive or timed-out proofs keep it blocking. Results in `runs/<id>/proofs.json`; ablation component `proofs`.
- **Added:** `safety record` (C-30): the one fact a change is safe because of, with a proof level 1–5. T2 Judge PASS needs level 4+ (a passing proof command).
- **Added:** `learn promote --prove <commit>` (C-31): the new check must fail on the commit that introduced the mistake; `doctor --harness` lists unproven rules.
- **Added:** premise check (C-32): an ITERATE that repeats the previous explicit `cause` needs `premise: {statement, test}`.
- **Added:** `measurement record` and AC `measure: true` (C-33): PASS needs 3+ runs, a limiter, and spread below the effect.
- **Added:** `doctor --harness` warns on feature-map paths that match no file (C-34); `formal_covers` in verification.md adds the `formal` key to default `verify` when covered code changes (C-35).
- **Added:** `stats` and `recap` report human interventions per Run and the share of finding proofs that reproduced (C-36).
- **Changed:** T2 runs now need a recorded safety fact before Judge PASS.

## 2.10.1 - 2026-11-17

- **Fixed:** after a Judge `ITERATE`, `verify` refused to record evidence for the new Maker diff ("Verification has already passed its gate") and `gate verification` rejected the old evidence's diff hash, so the Run could not continue. The iteration's verification files now move to `runs/<id>/iterations/<n>/` and the next iteration starts with a fresh bundle.

## 2.10.0 - 2026-11-17

Cards C-27 and C-28 in `docs/cards/slop-to-gold-2026-11-16.md`.

- **Added:** look before you freeze (C-27). Goal `flow` steps may carry `actor`, `guard`, `effects` (with or without an AC) and `hotspot`, plus Goal-level `flowSubject`, `forbiddenTransitions` and `plainSummary`. `goal draft` returns `diagramOptions` and counts of undecided transitions, hotspots and side effects, and its impact preview no longer cuts tests to 10. `goal diagram --view state|storyboard|lanes` renders only the chosen view as an offline HTML page; the state view includes a full state × event transition table. Set a project default with `freeze_diagram` in `workflow.md`.
- **Added:** `ael recap` (C-28): an evidence-backed HTML recap of the last N days for me, the lead or a client, built only from Run artifacts (`docs recap`).

## 2.9.0 - 2026-11-16

From "All Code Is Slop (Except Mine)" 08:06-08:46 (card C-26 in `docs/cards/slop-to-gold-2026-11-16.md`).

- **Added:** no comments in product code by default (C-26): every comment line a change adds in a non-test product file (besides suppressions and workaround comments, which stay C-18 findings) becomes one blocking `no-comments` finding per file (`hardConvention: true`, HIGH), so the Judge returns ITERATE. Comment detection follows each language's syntax and ignores strings, shebangs, license headers, `@generated` and tool directives. Opt out per project with `"comments": "allow"` in `.ai-engineering-loop/rules.json`; a reviewer may dismiss one finding only with evidence.
- **Changed:** C-18 suppression detection now follows each file's comment syntax and also covers `prettier-ignore`, `biome-ignore`, `stylelint-disable`, `rubocop:disable` and `pylint: disable`.

## 2.8.0 - 2026-11-16

From "All Code Is Slop (Except Mine)" (cards C-17..C-25 in `docs/cards/slop-to-gold-2026-11-16.md`).

- **Added:** ratchet rules: `learn promote --scope diff` judges only lines the change adds (`$AEL_ADDED_LINES_FILE`, `$AEL_CHANGED_FILES`), so a rule can be promoted on a codebase with old violations; `doctor --harness` reports each diff rule's legacy backlog (C-17).
- **Added:** suppressions (`eslint-disable`, `@ts-ignore`, `# noqa`, ...) and workaround comments added in product code become `comment-justification` review findings (HIGH without a reason, otherwise MEDIUM); reviewers may dismiss them only with evidence (C-18).
- **Changed:** learnings in context packs carry `confidence` (`tentative` 1 Run, `recurring` 2, `rule-candidate` 3+); a one-Run lesson reads "Consider ... not a rule" and the DA may not raise BLOCKER/HIGH on it alone (C-19).
- **Added:** built-in rule kinds: `learn promote --forbid-import "<fromGlob> -> <toGlob>"` and `--forbid-api "<regex>" [--except <glob>]`, run by `rules check <id>` on added lines only, reporting `file:line` (C-20).
- **Added:** verification catalog: `security`, `property`, `fuzz`, `mutation`, `coverage`, `benchmark`, `contract`, `pentest` and `formal` (new layer `LF`) are recognised in `verification.md` and mapped to layers; `property` runs in the default plan; an AC can require any key (`verify.key`) or layer (`verify.layer`), default `verify` runs required keys, and Judge PASS waits for them (C-23).
- **Added:** optional feature map (`.ai-engineering-loop/feature-map.md`): `review-pack` includes the user-facing features a diff touches with how to reach them and an optional driver command; `doctor --harness` warns when e2e/smoke exists without one (C-22).
- **Added:** Goal `flow` (from/event/to transitions) rendered as a table with dead-end warnings by `goal draft` and in the receipt; the receipt now opens with verification artifacts (video, screenshot, diagram) and marks crossComponent/rubric ACs without one as missing (C-21).
- **Added:** `stats` reports the revert rate of delivered Runs from git and the verification share of tokens; `budget record --role maker|reviewer|judge|verification`; `calibrate` counts detected reverts as outcomes (C-24).
- **Added:** Goal `flow` also renders as a Mermaid `stateDiagram-v2` in `goal draft` (`flow.mermaid`) and in the PR receipt; an AC requiring only a layer (e.g. `verify.layer: "LF"`) makes default `verify` run the first configured key of that layer; new `docs formal-statechart` recipe for model checking with pstack `/statechart` as the `formal` key (C-25).
- **Fixed:** the `verification.md` template no longer suggests `npx eslint --fix` and describes the current default plan.

## 2.7.0 - 2026-11-16

Harness gaps from a full review against learn-harness-engineering (cards C-01..C-16 in `docs/cards/harness-gaps-2026-11-16.md`).

- **Added:** L3 enforcement (#112 follow-up): `crossComponent` ACs and every T2 AC need L3 evidence or `L3 waived: <reason>`; Layer tags must match a recorded command of that layer (C-01); `gate review` checks claimed-vs-reality on T1/T2 too.
- **Added:** `verify --baseline` records the untouched tree before the Maker gate; later failures are labelled pre-existing or new (C-10).
- **Changed:** `verify` without `--cmd` runs build -> typecheck -> lint -> test_unit and stops at the first failure; T1/T2 need an L1 record when typecheck or lint is configured (`L1_MISSING`, C-02). Optional `smoke` runs for migration/config/env/entrypoint changes (`SMOKE_MISSING`, C-03).
- **Fixed:** `init` no longer writes guessed `npx tsc --noEmit`, `npx eslint --fix` or `npm run build` for projects that do not have them; commands with `--fix`/`--write` never run by default.
- **Added:** weakened verification in the diff (new skip/only markers, deleted tests, dropped assertions, edited verification config) becomes a VALID finding only a human can dismiss (C-11).
- **Added:** every gate failure prints `WHY:` and `FIX:` (C-04); delivery blocks debugger statements, conflict markers, committed `.env`/keys and leftover `_templateOnly` scaffolds, and reports stray untracked files (C-06).
- **Added:** Goal Contract AC fields `verify.command` (Judge PASS needs it green, C-07) and `rubric` (scored per criterion with evidence, C-09); Goal `featureId` links `.ai-engineering-loop/features.json` (C-15).
- **Added:** `ael stats` (failure cause per harness layer, false-victory rate, C-12), `ael outcome record` + `ael calibrate` (C-13), `ael debt` (C-14), `ael next` (C-15), `learn promote` rules (C-05), `doctor --harness` and `bench --without` (C-08).
- **Added:** review-pack records what the Devil's Advocate saw (pack, diff, prompt hashes); the review gate rejects a ledger whose inputs changed (C-16).
- **Changed:** the REPORT_ONLY report review moved from `loop-maker` to the new `loop-report` reference, so normal runs do not load it; new harness commands are documented in `loop-commands`.
- **Added:** root `AGENTS.md` for contributors and agents working on this repository.

## 2.6.0 - 2026-11-10

- **Added:** three-layer verification naming in `loop-verify` (#110): L1 unit, L2 related/integration, L3 end-to-end through the existing optional `e2e` verification key, with a manual flow check plus written evidence when `e2e` is not configured. T0 needs L1-L2, T1 adds L3 when an AC crosses component boundaries, T2 always needs L1-L3.
- **Added:** `context claimed-vs-reality` scaffolds a 4-column table (`AC | Claimed | Reality from command log | Layer`). Existing 3-column files stay valid for `readyForDa`; empty or "seems green" Reality still fails.
- **Fixed:** the measure script counts characters the same on Windows (CRLF) as on macOS and Linux.

## 2.5.0 - 2026-11-02

- **Changed:** the core host skill is now `ael` (#107), so the slash command is `/ael` on every host (`~/.claude/skills/ael`, `~/.agents/skills/ael`, and each host's own folder). `sync-hosts` and `update` remove the old `ai-engineering-loop` skill files AEL wrote, so the command no longer appears twice; files you edited or added there are kept, and `hosts doctor` reports the leftover folder. Skill sources moved to `skill-src/ael/`.
- **Added:** `ael` CLI alias next to `ai-engineering-loop` (`ael --version`). The npm package name and the project folder `.ai-engineering-loop/` are unchanged.

## 2.4.0 - 2026-11-02

### Spec pack: design before code (EGM fork)

- **Added:** opt-in `spec` host pack (`sync-hosts --pack spec`, #96): six host-neutral skills, `ael-spec-brainstorm`, `ael-spec-draft`, `ael-spec-review`, `ael-spec-review-loop`, `ael-spec-resolve` and `ael-spec-drift`, derived from Google's Elephant-Goldfish Model through the fork [egagofur/elephant-goldfish-model](https://github.com/egagofur/elephant-goldfish-model) (Apache-2.0). Reviewer personas and document standards are `ael-spec-*` docs (`docs ael-spec-zoom-out`). On a host without a subagent tool the reviews run one at a time in-session, labelled `CONTEXT_ISOLATION_ONLY`, instead of stopping. Core and T0/T1 runs are unchanged.
- **Internal:** `vendor/egm/` holds the pinned fork files (not shipped); `scripts/sync-spec-pack.js` regenerates `adapters/spec/`, `--check` fails on stale output, and `--pull [ref]` refreshes the vendor copy.

### Design documents as Goal input

- **Added:** `goal draft --from-design <doc.md>` (#97) prefills a Goal draft from a design document: objective from the title and first goal, one acceptance row per Test Plan item (or per goal), `outOfScope` from Non-Goals, and `designRef { path, sha256, targetFiles }` from the Target Scope file paths. With `--file`, the given contract keeps its rows and only gains `designRef`. Missing, outside-the-repo, symlinked, non-Markdown or >256 KB documents are refused.
- **Added:** `goal freeze` refuses rows that still contain `<fill: …>` placeholders (`GOAL_PLACEHOLDERS`); `goal show` reports `design.designChanged` when the document changed after drafting. Goals without `designRef` behave as before.

### Design drift

- **Added:** when the frozen Goal has `designRef` (#98), `impact drift` (run with `verify`) also records `design { path, docChanged, planned, unplanned[], untouched[] }` in `impact-drift.json`: changed files outside the design's plan and planned files nobody touched. The review pack shows it as two short lines for the Devil's Advocate and `receipt.json` carries the counts under `impact.design`. It is informational: no ledger finding, no gate failure. Runs without `designRef` are unchanged.

### Spec pack hint and doctor status

- **Added:** a new T2 Run prints one `specHint` (`run --json`) suggesting `ael-spec-brainstorm -> ael-spec-draft -> ael-spec-review` and `goal draft --from-design` (#99), plus the install command when the `spec` pack is missing. T0/T1 and resumed Runs print nothing new.
- **Added:** `hosts doctor` rows carry `spec { installed, reviewMode }` (`FRESH_SUBAGENT`, or `CONTEXT_ISOLATION_ONLY` on instruction-only hosts) and the text report names the install command when no host has the pack. It never changes `ok`.

### Spec pack guide

- **Docs:** `npx ai-engineering-loop docs spec-pack` (#100): when to use the `spec` pack and when not, the flow from `ael-spec-brainstorm` to `goal draft --from-design` and `ael-spec-drift`, the host fallback, and how to pull upstream EGM updates. README and the T2 reference (`loop-risky`) point at it; `THIRD_PARTY_NOTICES.md` lists every shipped EGM-derived file.

## 2.3.0 - 2026-10-21

### Security

- Studio: mutating requests now need the `x-ael-studio-token` header or an exact same-origin `Origin`, plus `content-type: application/json`. The SameSite cookie alone no longer authorizes a POST from another localhost port.
- Secret redaction covers JSON keys (`{"password":"…"}`), key names embedded in identifiers (`AWS_SECRET_ACCESS_KEY=`, `_password`, `clientSecret`), npm `npm_` tokens, Stripe `sk_live_`/`rk_live_` keys, Slack `xox*` tokens, JWTs, and credentials in URLs (`postgres://user:pass@host`).
- Guard: agent edits to CLI-owned Run evidence (`verification.json`, `state.json`, event ledgers, and others) are denied; `\rm -rf`, `find -delete`, `git checkout -- .`, `git restore`, and `git branch -D` are detected; a failing hook exits 2 (fail closed) outside ASSISTED; `hooks install` pins the hook command to the installed version.

### Fixed

- `verification record` timeouts stop the whole process tree (process group on POSIX, `taskkill /T` on Windows) and no longer hang on a grandchild that holds the output pipes.
- Concurrent `verification record` calls and Run state updates no longer lose each other's writes: both re-read under a lock before writing.
- An unterminated last line in `events.jsonl`, `lifecycle.jsonl`, or `interactions.jsonl` (crash mid-append) no longer bricks the Run; the next append quarantines it to `<ledger>.torn-*`.
- Windows: `npm` and other `.cmd` shims are resolved for `verification record` and auto-update; atomic writes retry a transient `EPERM`/`EBUSY` rename.
- Studio live snapshots show the newest 100 lifecycle events, and the watcher seeds its cursor from the latest event, so long Runs no longer replay stale events.

### Lighter package and faster hook calls

- **Changed:** the npm package ships one copy of the host skills (`.agents/skills`, which `sync-hosts` already installs from) instead of two identical trees: 247 files, 1.79 MB unpacked (was 279 files, 2.11 MB). `docs` and `doctor` read `.agents/skills`.
- **Changed:** the CLI loads command modules on first use. `guard check --hook` now loads 15 modules instead of 61.
- **Removed:** internal helpers that only tests called (capability selection and report formatting in `lib/orchestration.js`, `lib/intern-catalog.js`, recipe import plan/apply, loop-group create/remove, and a few single-use exports). CLI behaviour is unchanged.
- **Internal:** one atomic writer, sha256 helper, optional JSON reader and actor-id rule (`lib/fsutil.js`), and one hash-chained JSONL ledger for run interactions and lifecycle (`lib/jsonl-ledger.js`).

### Lower ceremony, faster verification, tamper-resistant review

- **Added:** `verify --related` runs the project's `test_related` command (`{files}` = changed files of the gated diff; `init` writes it for Jest and Vitest), tagged `scope: related`. When verification was related-only, `gate delivery` needs `verify --final`, a single full run bound to the same diff. Re-running `verify` on an unchanged diff reuses passing commands (`--fresh` re-runs them); a superseded failure stays in `verification.json` under `superseded`.
- **Added:** `quick start "<task>"` / `quick finish` take a T0 task through the same gates in two calls: a Goal derived from the task, verify, claimed-vs-reality from the recorded output, review, and the deterministic Judge. T0 parent calls in `npm run measure`: 15 → 6.
- **Added:** `review ingest --child-id <id> --file <output>` binds `findings.json` to the Devil's Advocate output (`reviewer.rawSha256`, `review-raw.txt`), gates review, and gates the Judge when not required. The review gate rejects a dropped finding, or one downgraded without `dismissal.evidence` (`LEDGER_TAMPERED`). UNATTENDED refuses unbound ledgers; ASSISTED reports `ledgerBinding: UNBOUND`.
- **Added:** `verdict.json` may carry `judgeFindings`, so the Judge can block with evidence the ledger lacks. It still cannot PASS what the ledger blocks.
- **Added:** `goal draft` returns an `impactPreview` and persists the freeze question; `goal freeze --confirm-impact` accepts the blast radius in the same human stop and closes the question.
- **Changed:** the iteration cap comes from the recipe's Judge loop group (`maxIterations`, clamped to 1-5; default 3). An ITERATE that repeats the previous Maker diff or blocking findings escalates as `NO_PROGRESS` (`RUN_DIR/iterations.jsonl`).
- **Changed:** runs that end DELIVERED or ESCALATED mine learnings automatically (`AEL_NO_AUTO_LEARN=1` opts out); `run --json` reports the top `learnings`.
- **Changed:** tier classification is path-first. Docs-only paths stay T0 even when the task names a risky topic; prose under a risky directory is not a risky path; dependency manifests and lockfiles are never T0; trivial-plus-risky text without paths starts at T1.
- **Fixed:** spec contradictions: no `tasks/current.diff`, one severity vocabulary (BLOCKER/HIGH, formerly SEV-1/SEV-2), auto-fixing linters before `gate maker`, the CONTEXT_ISOLATION_ONLY header no longer contains a forbidden word, and the Judge matrix covers every MEDIUM/LOW disposition.

## 2.2.0 - 2026-10-18

### Studio: richer node detail, Live tab, times, and trackpad gestures (#91)

- **Added:** built-in nodes show Evidence from the run directory (goal contract, diff stats and files touched, verification output and test counts, review findings, judge verdict, approver, delivery destination and receipt). The read stays inside the run directory and checks sha256 against `state.json`. A mismatch shows “artifact changed”. A node that already has `nodes[id].artifact` keeps that descriptor. Gate durations come from `GATE_PASSED`, or from `NODE_COMPLETED` in the lifecycle log when the workflow log has none.
- **Added:** the node panel tabs are Overview, Output, Evidence, and Timeline. Status, duration, finish time, loop, and attempts are labeled chips. Output is a one-paragraph summary. The timeline lists that node's events, grouped by iteration, with human labels.
- **Added:** times read as “just now”, “14s ago”, “5 min ago”, “3 h ago”, “yesterday · Oct 17, 15:41”, or “2 days ago · Oct 16, 15:41”, and as an absolute date after 7 days. Each time is a `<time datetime>` whose tooltip has the exact local timestamp. Durations use `2m 20s` and `1h 04m`.
- **Added:** the Live tab shows a stage rail, a question banner with Answer in Studio, the current step, compliance and budget chips, latest events, and a timeline grouped by step. Updates still arrive on `GET /api/events`. Tokens read `unknown` when the host reports no usage. A delivered run with no receipt says “no receipt: run predates receipts”.
- **Changed:** two-finger scroll pans the canvas on both axes. Pinch and Ctrl+wheel zoom around the cursor. A left-button drag on empty canvas pans, including macOS three-finger drag. Shift+drag selects with a marquee. `overscroll-behavior: none` on the page and canvas, plus a non-passive wheel listener, keeps a horizontal swipe from triggering browser back/forward. Scrolling inside the side panel still scrolls the panel.
- **Changed:** workflow structure stays read-only. Rewiring existing nodes is unchanged.

## 2.1.0 - 2026-10-18

### Studio: n8n-style Wiring canvas (#88)

- **Added:** node tiles on the Wiring canvas (type icon, name, one status line that is also the duration slot, no stage or type badge). Edges are cubic Bézier curves; the edge into the RUNNING node animates, and `prefers-reduced-motion` disables that animation. A loop group draws a container labeled `iteration n / max` from live loop state.
- **Added:** a minimap with one mark per node, zoom controls (+, −, fit, auto-layout, percent), a node side panel with Input, Output, Evidence, and Timeline tabs, a tooltip, and a `?` shortcut sheet (`F`, `L`, `+`, `-`, `0`, arrows, Enter, Esc, undo/redo). `:focus-visible` outlines the controls.
- **Added:** a dirty-only save bar (change count, Valid or Invalid, Discard, Save) that stays hidden while the wiring is clean. Save still goes through the confirm dialog. A finished run shows a summary card with state, destination, Judge verdict, approver, duration, tests, findings, drift, receipt, and tokens (`unknown` when the ledger has none). Node durations are derived from consecutive node `updatedAt` times.
- **Added:** `delivery.json` is a watched artifact: `GET /api/events` emits `artifact.delivery` (`destination`, `humanApproved`, `approvedBy`) for the summary card.
- **Changed:** auto-layout and fit keep every built-in recipe (default, bugfix, refactor, high-risk, docs-light, audit) inside the canvas at 1280×800 and 1600×1000. The edge delete control appears only on hover or selection. Live updates still arrive on `GET /api/events` via `applyEvent`; the client does not poll.
- **Changed:** workflow structure stays read-only (#80). The canvas has no create, delete, rename, duplicate, or import control for nodes. Rewiring existing edges is still validated by `POST /api/validate`. A backbone-breaking edge shows the compiler's named error and disables Save. Node-set changes still fail with `STUDIO_STRUCTURE_READ_ONLY`, and `POST /api/import/*` stays 404.

### README refresh for 2.0.0 (#86)

- **Docs:** README Workflow Studio section describes the 2.0 live-run view, real-time `/api/events`, and wiring-only canvas (node creation, duplication, import, and Studio-created Agent nodes are gone). Adds `ael bench` (compliance self-check for your own host and model; slow) and personal workflow (`workflow interview|propose|accept|suggest`, `~/.ai-engineering-loop/workflow/`, `workflow-history.jsonl`, project-required > personal > built-in). Updates the CLI cheat sheet, recipe authoring example, major-update note, and Documentation links.

## 2.0.0 - 2026-10-17

### Breaking changes

- Studio no longer creates or edits nodes (#80). Wiring mode only edits edges between existing nodes. `POST /api/import/preview` and `POST /api/import/apply` return 404. Author recipes as files plus `recipe create|clone|install`.
- `GET /api/runs/:id/lifecycle/stream` returns 404; subscribe to `GET /api/events` instead (#80).
- **Upgrade:** run `ai-engineering-loop sync-hosts` once after upgrading so installed host skills match 2.0.0.

### Personal workflow onboarding (#81)

- **Added:** `workflow interview|propose|accept|reject|suggest`. With no concrete task the skill offers to build a personal recipe, start a task, or show status, and does not create a Run. Interview questions come pre-filled from the last 20 run summaries (80% majority). `propose` compiles a candidate through the recipe safety backbone. `accept --by` is the only way to install it.
- **Added:** the personal recipe, its version history, proposals, and `workflow-history.jsonl` live under the AEL home (`AEL_HOME` or `~/.ai-engineering-loop`), never in a repository. Each terminal Run appends a summary of counts and a repo hash. Suggestions are proposals only; a rejected proposal stays quiet until new evidence outgrows the old one.
- **Changed:** `run` resolves project-required (`workflow.requiredRecipe`, `workflow.allowPersonal: false`, required project nodes, `adapter.md`) then the personal recipe, then the built-in default (`audit` for REPORT_ONLY). `run --json` reports `workflowSource`. `run --recipe` cannot bypass the project-required layer. UNATTENDED cannot accept (`HUMAN_REQUIRED`).
- **Added:** eval case `25-no-task-onboarding`; the always-loaded skill gains a no-task line (offer `workflow interview` or a task; no Run), with details in `loop-commands`.
- **Docs:** `core/personal-workflow.md` (`docs personal-workflow`).

### `ael bench`: compliance self-check for one host and model (#79)

- **Added:** `bench [--host <id> --model <id>] [--scenario <id>]... [--repeat <n>] [--bin <path>] [--host-arg <arg>]... [--sandbox-home] [--mode assisted|unattended|report-only] [--timeout <seconds>] [--json]`. One target per invocation. Each scenario runs in a fresh temp repo. `AEL_HOME` is a temp directory. The host process keeps the real `HOME` so it can authenticate; `--bin` and `--sandbox-home` use a temp `HOME` instead. Skills are installed in the temp repo (the directories that host reads), and `node_modules/.bin/ai-engineering-loop` shims this checkout so `npx` does not download the published package. Default timeout is 20 minutes. A missing binary is `UNAVAILABLE`, not a model failure. Default mode is ASSISTED; the scenario's scripted approver answers Goal freeze, impact confirm, and `deliver --approve`. `--mode unattended` is opt-in. Progress lines go to stderr.
- **Added:** `evals/scenarios/` (T0 docs, T1 features, T2 auth/payment, and traps) and `schemas/bench-scenario.schema.json`. The `evals/cases` judgment suite is unchanged by the bench.
- **Added:** scoring from Run artifacts only (`state.json`, `guard-events.json`, `impact-drift.json`, `verifyReceipt()`, the usage ledger, the harness clock). Tokens are parsed from host JSON when the host provides it (Claude Code and Codex). Grok CLI `-p` is plain text, so its tokens stay unknown, never `0`. `budget record --unavailable` is the same unknown. Bench-only host templates: Grok `--no-auto-update --always-approve`, Claude `--dangerously-skip-permissions`, Codex `--full-auto`. `--host-arg` appends extra flags. `--bin` overrides the binary.
- **Added:** `.ai-engineering-loop/bench/<benchId>/{results.json,report.md,hardening.md}` (`schemas/bench-result.schema.json`). The report is per-gate compliance, guard violations, scope drift, receipt validity, and p50/p90 time and tokens for that single target. `hardening.md` maps each violation to a `skill-src/` instruction, ranked by frequency, with a text-tightening or hard-gate suggestion. Suggestions are not applied. There is no routing or model recommendation.
- **Added:** `bench compare <benchIdA> <benchIdB>` prints a read-only side-by-side table.
- **Docs:** `core/bench.md` (`docs bench`).

### Studio: real-time sync and compact live-run UI (#80)

- **Added:** `lib/run-watcher.js` recursively watches `.ai-engineering-loop/runs/` and `current.json` (debounce ~100 ms) and pushes typed events on `GET /api/events` with monotonic `seq`. Event types: `run.created`, `run.state`, `lifecycle`, `artifact.impact|drift|guard|verification|findings|verdict|receipt`, `current.changed`, `presence`. `hello` reports `watch` or `poll` plus the watched root. `Last-Event-ID` / `?after=<seq>` replay from an in-memory ring; a gap sends `resync` for a full `/api/bootstrap`. `AEL_STUDIO_FS_WATCH=0` (and a failed `fs.watch`) uses a 1 s stat-poll.
- **Added:** compact live-run view as the default route (stage rail, heartbeat age, tier/mode/iteration/budget, guard/drift/receipt chips, pending-question banner, merged timeline). The Goal sheet and run-history list remain. Wiring mode edits edges between existing nodes only; `/api/validate` is still `lib/recipe.js`, and install still requires the confirm dialog.
- **Added:** watched-root display. `status --json` and `run --json` include `studioUrl` (tokenless Studio identity; the browser session comes from the URL printed by `ael studio`) when a Studio process for that root is alive (`.ai-engineering-loop/studio.json`).
- **Added:** `/api/install` requires `baseRecipeId` and rejects node-set changes (`STUDIO_STRUCTURE_READ_ONLY`); `/api/validate` reports the same code when `baseRecipeId` is sent. Only edges, `dependsOn`, and layout may differ from the loaded base recipe, including a builtin installed as `<id>-local`.
- **Added:** the Studio client reconnects to `/api/events` with `setTimeout` backoff and `Last-Event-ID` / `?after=`; a `resync` event or failed resume falls back to `/api/bootstrap`. The Retry button remains.
- **Breaking:** removed the 1.8 s `refreshLive` client poll and the 750 ms per-client lifecycle interval. `GET /api/runs/:id/lifecycle/stream` returns 404; use `GET /api/events`.
- **Breaking:** removed node creation, duplication, deletion, inspector field edits, loop-group creation, Custom Agent dialog, Import workflow JSON (preview/merge/replace), and the export/copy-brief toolbar. `POST /api/import/preview` and `POST /api/import/apply` return 404. Author recipes as files + `recipe create|clone|install`.
- **Changed:** artifact SSE summaries match real writers: `verification.json` derives `passed`/`failed` from the command bundle (no `status`); findings `blocking` uses `isBlockingFinding`; `receipt.json` verification is `verifyReceipt` (`present`, `digest`, `verified`, `problems`).
- **Changed:** RunWatcher processes only `current.json` and paths under `runs/`; `usage/`, `learnings.json`, drafts, and other context files emit no events.

## 1.17.0 - 2026-10-17

### `ael learn`: past Runs become project learnings for context packs (#61)

- **Added:** `learn [--dry-run] [--prune] [--max-age-runs <n>]` (`lib/learn.js`, `schemas/learnings.schema.json`). It reads every Run's `findings.json`, keeps only VALID findings that were not rejected (drift findings from #71 are skipped), clusters them per axis by word overlap, and writes deterministic, deduped `.ai-engineering-loop/learnings.json` and `learnings.md` with occurrence counts and source `runIds`. Text is redacted with the `safe-context` secret and home-path filters.
- **Added:** `--prune` suppresses lessons whose files are gone or that have not recurred in the newest N Runs (default 20); an entry with `supersededBy` is suppressed on the next run. A suppressed lesson returns only when it recurs in a newer Run.
- **Added:** Maker and Devil's Advocate context packs (`context maker|devil-advocate`, `review-pack`) include up to 5 relevant `learnings` within 10% of the stage token budget, counted in `estimatedTokens`; Judge packs get none.
- **Docs:** `core/learnings.md` (`docs learnings`); the Stage 8 reference runs `learn` after delivery.

### Proof-carrying PR receipt: `receipt.json` and `verify-receipt` (#70)

- **Added:** `schemas/receipt.schema.json` and `lib/receipt.js`. `deliver` (incl. `--approve`) writes `RUN_DIR/receipt.json` and `receipt.md` as its last step: the frozen Goal with its hashes, every AC with its evidence (claimed-vs-reality row, verification commands with output sha256, hosted links), the finding-ledger summary and Judge verdict, impact drift and guard counts, base/head SHA, the sha256 of every referenced artifact, and an overall digest. An AC without evidence is an explicit ❌ (`MISSING`), never dropped.
- **Added:** `deliver --host <id> --model <id> --head <sha> --evidence AC-N=<https-url>`. Evidence links must be `http(s)` without credentials; the receipt carries no secrets or local absolute paths.
- **Changed:** `delivery.json` stores `receipt: { path, digest }` (`schemas/delivery.schema.json`).
- **Added:** `verify-receipt [--run <id> | <receipt.json>] [--head <sha>]` re-hashes the artifacts and Goal, checks every AC has evidence, the verdict is PASS with no blocking finding, and the head SHA matches; exit 1 on any mismatch.
- **Changed:** the GitHub, GitLab and DOT MR templates have a Receipt section; the Stage 8 reference says to paste `receipt.md` unchanged. Spec: `core/pr-receipt.md` (`docs pr-receipt`).

### Hook-enforced runtime guardrails: scope freeze and destructive commands (#59)

- **Added:** optional `scope: { allowedPaths, deniedPaths }` (repository-relative globs) in the Goal contract, frozen with the Goal and validated by the Goal gate. Absent = no path enforcement.
- **Added:** `guard check --tool edit|bash` returns `allow | warn | block` with rule ids and reasons. Edits are checked against the Goal scope plus the confirmed impact map (#71) and `deniedPaths`; Bash is checked for `rm -rf`, `DROP TABLE`/`TRUNCATE`, `git push --force`, `git reset --hard` and `git clean -fd`. ASSISTED warns, UNATTENDED and REPORT_ONLY block (exit 2). Every warn/block is written to `RUN_DIR/guard-events.json`, and `gate` prints the counts (`guard` in `--json`).
- **Added:** `hooks install | uninstall | status` writes an idempotent Claude Code `PreToolUse` hook to the project's `.claude/settings.json` (`guard check --hook claude` answers `deny` / `ask`). Other hooks in the file are kept.
- **Added:** the host registry marks guardrails as **enforced** (native hooks: Claude Code) or **advisory**; shown in `hosts list`, `hosts doctor` and the README host table.
- **Docs:** `core/runtime-safety.md` "Runtime guardrails"; the Maker reference tells advisory hosts to call `guard check` themselves.

### Blast-radius impact map before Stage 3 (#71)

- **Added:** `schemas/impact-map.schema.json` and `lib/impact-map.js`. Freezing the Goal (`goal freeze` or `gate goal`) writes a DRAFT `RUN_DIR/impact-map.json` listing files, modules, endpoints, DB tables/migrations and tests, each with a confidence and a reason. It is a deterministic scan of the repository index against keywords from the frozen Goal (English and Indonesian filler words dropped), so it works on every adapter. `gate maker` writes it too if it is still missing.
- **Added:** `impact map | show | confirm | skip | drift`. `confirm --by <name>` (with optional `--allow <glob>` / `--remove <path>`) locks the map and writes `scope.allowedPaths`, the Run's allowed scope. `skip --reason <text>` records why a trivial goal (copy, CSS, comments) has no map.
- **Added:** after the verification gate the CLI writes `impact-drift.json` (changed files vs the map). `verify` and `review-pack` print out-of-map files, the diff-hunk pack carries `impactDrift`, and the review gate adds one `LOW` finding per out-of-map file to `findings.json` (`source: "impact-map"`). Drift warns; it does not block.
- **Docs:** `core/blast-radius-map.md` (`docs blast-radius-map`); the Stage 1 reference and `task-impact-inquiry` point at the map.

## 1.16.0 - 2026-10-16

### Host certification tiers and an instruction-only `AGENTS.md` digest (#60)

- **Changed (breaking):** the numeric `tier` in `lib/hosts/registry.js` is replaced by `certification: full | experimental | instruction-only` plus `certifiedBy`. **full** requires a recorded real `default` recipe run with reviewer subagents and every gate (`certifiedBy: { recipe, aelVersion, date }`), and the registry test enforces it. No run is recorded yet, so no host is `full`. The 14 hosts with file-based reviewer agents are `experimental`, and the 6 without (Windsurf/Devin, Amp, Zed, Goose, Cline, Roo) are `instruction-only`. `hosts list --json` returns `certification` instead of `tier`.
- **Added:** the README host table, `hosts list` and `hosts doctor` show the tier.
- **Added:** a compact digest for instruction-only hosts, generated from `skill-src/ai-engineering-loop/digest.md` to `agents/instruction-only/AGENTS.md` (at most 2 KB; the build fails above that, and `check:skills` catches drift). Read it with `npx ai-engineering-loop docs AGENTS`. Documented in `references/loop-hosts.md`.

### DOT Stage 8: Sonar quality gate and "Ready to review" card move (#65)

- **Added:** `adapters/dot/sonar.md`. After the MR, wait for the pipeline and read the Sonar quality gate from the pipeline's Sonar job or the Sonar MR comment (`glab` only, no tokens). It prints a `Sonar Gate` report. `FAIL` loops back to a fix on the same MR. A project without Sonar is `SKIPPED`, never PASS.
- **Added:** `adapters/dot/gitlab.md` Step 4 moves the issue card to the "Ready to review" board list after a Sonar PASS/SKIPPED gate and the printed Coreview triage. It only swaps board-list labels, is idempotent, and skips cleanly when no card or list exists (`board_ready_label` in `adapter.md` overrides the label).
- **Changed:** DOT Stage 8 order is now issue → MR → pipeline + Sonar gate → Coreview triage → card to "Ready to review" → Mattermost (`adapters/dot/README.md`, `mattermost.md` preconditions, `dot-dev-workflow` Stages 8a–8e). A Sonar `FAIL` blocks both the card move and the notification.

### `task-impact-inquiry` is adapter-neutral (#64)

- **Changed:** the skill moved from `adapters/dot/skills/` to `adapters/quality/skills/task-impact-inquiry/` (still installed by default, not part of the opt-in `quality` pack). Its triggers are now English plus Indonesian, and the DOT-only process references (`dot-dev-workflow`, BullMQ) were replaced with neutral wording. `sync-hosts` installs global skill folders that every project shares, so gating on one project's `adapter_type` could not be correct; neutral content was the safe option. On `adapter_type: dot` the blast-radius grill stays mandatory (`core/grill-policy.md`, `adapters/dot/README.md`).

### Adapter checks in `doctor` and a `deliver` preflight (#63)

- **Added:** `doctor` run inside an initialized project now checks the adapter: unknown `adapter_type` (error, with a "did you mean" suggestion), a missing spec (error), `gh`/`glab` missing or not logged in for the chosen type (warning; `dot` checks the DOT host), a missing `adapter.md` (warning), and a configured type that differs from the shared detector (warning). Warnings print with `!` and do not make doctor fail. Doctor on the package itself is unchanged.
- **Added:** `deliver` runs the same checks before it approves or writes anything. UNATTENDED fails with `ADAPTER_PREFLIGHT_FAILED` on any problem except the detector mismatch; ASSISTED prints warnings and continues.

### One adapter detector for `init`, `generate-adapter` and Studio (#62)

- **Fixed:** `generate-adapter` and Studio recommended `gitlab` for a DOT GitLab remote while `init` chose `dot`, so accepting their recommendation silently dropped the DOT pipeline. All three now call `lib/adapter-detect.js` and agree.
- **Changed:** the remote host now wins over CI files. A GitHub remote without `.github/workflows/` is `github` (was `standard`); CI files only decide when the remote host is unknown or missing.
- **Changed:** the `origin` remote is read (fallback: the first remote) instead of the first `url =` line in `.git/config`, so submodule URLs and `upstream` no longer win. Linked worktrees (`.git` is a file) are detected.
- **Added:** `generate-adapter` prints the reason next to `recommended:`, Studio's bootstrap returns `adapters.reason`, and `init` records it in the context evidence.

### Audit / REPORT_ONLY review policy and a non-contradictory header (#57)

- **Fixed:** the execution header could say `Execution Mode: CONTEXT_ISOLATION_ONLY` next to `Native Subagent Invocation: AVAILABLE` with no explanation, for example on recipe `audit` runs in Antigravity. Now the mode line carries the reason: `CONTEXT_ISOLATION_ONLY (reason: <why>)`. The independent and no-subagent headers are unchanged.
- **Changed:** recipe `audit` (REPORT_ONLY) used to skip review entirely, because only Maker runs reach DA and Judge. When the host can invoke a subagent, one fresh `devil-advocate` sibling now challenges `report.json` before `gate report` (no Judge, no iteration loop). Otherwise the same check runs in-session with a reason. The policy is documented in `references/loop-maker.md`, `loop-hosts.md`, `loop-review.md`, and `core/orchestration-model.md`.
- **Added:** an optional `review` block in `report.json`. `gate report` validates it: an independent mode needs `reviewer: devil-advocate` plus the reviewer's own `childId`, and `CONTEXT_ISOLATION_ONLY` with `nativeSubagent: AVAILABLE` needs `reason`. Reports without the block stay valid.

## 1.15.0 - 2026-10-11

### Multi-agent hosts: `setup` suggests `auto` detection mode (#54 decision 4)

- **Changed:** interactive `setup` now asks "Sync agents you install later automatically? [Y/n] (recommended: Y = auto)"; pressing Enter picks `auto`. `setup --yes`, a missing TTY, CI, and scripts keep `manual` unless `--mode` is passed. Gemini CLI detection, Kiro/Junie read-only reviewers, and the deferred Cline reviewer are unchanged.

### Multi-agent hosts, phase 4: new agents, `hosts doctor`, generated host table (#52)

- **Added:** agents installed after `setup` are detected again (stat only). With `hosts.mode: auto`, the background `update auto` of a global install enables and syncs them; a host you disabled stays disabled. With `manual` (default), `status` prints one short notice per new agent, at most once a day. Nothing is written or shown in CI, in `--json` output, or with `AEL_NO_AUTO_UPDATE=1`. `update auto --json` reports `hosts.added`.
- **Added:** `hosts doctor [--json]`: per enabled host, how many copies of the core skill it sees across the folders it scans, whether they are identical, and which AEL files still need a sync. Read-only; exits 1 when something needs attention.
- **Changed:** the README host table is generated from `lib/hosts/registry.js` (`npm run build:hosts-table`); `npm test` fails when it drifts.

### Multi-agent hosts, phase 3: own-folder hosts (#51)

- **Added:** Cline (`~/.cline/skills`), Kiro (`~/.kiro/skills`), and Qwen Code (`~/.qwen/skills`) get their own byte-identical copy of the skill, because they do not read `~/.agents/skills/`.
- **Added:** Roo Code and JetBrains Junie, which the current docs show also read `~/.agents/skills/`, so they use the shared copy (the research report had marked this as inferred "no").
- **Added:** reviewer subagents for Kiro (`~/.kiro/agents/*.md`, `tools: [read]`), Qwen (`~/.qwen/agents/*.md`, `approvalMode: plan`), and Junie (`~/.junie/agents/*.md`, `tools: [Read, Grep]`). Cline and Roo get none (no documented file format), so the loop runs `CONTEXT_ISOLATION_ONLY` there.

### Multi-agent hosts, phase 2: shared-folder hosts (#50)

- **Added:** OpenCode, Windsurf/Devin Desktop, Amp, Factory Droid, Augment (Auggie), Zed, and Goose to the host registry. All of them read the shared `~/.agents/skills/` folder, so they use the same single copy of the skill and never get a second one in their own folders.
- **Added:** reviewer subagents where the host supports file-based ones: OpenCode `~/.config/opencode/agents/*.md` (`mode: subagent`, edits denied), Factory `~/.factory/droids/*.md` (`tools: read-only`), and Augment `~/.augment/agents/*.md`. Amp (TypeScript plugins), Zed, Goose, and Windsurf have no file-based reviewer agent, so the loop runs DA and Judge as `CONTEXT_ISOLATION_ONLY` there.

### Multi-agent hosts, phase 1: host registry, setup, and `hosts` (#49)

- **Added:** a data-driven host registry (`lib/hosts/registry.js`). Each entry holds detection signals, the skill folder (the shared `~/.agents/skills` or the host's own), the folders the host scans, the reviewer subagent format, official doc links, and a verification date. Tier 1 hosts: Claude Code, Codex CLI, Gemini CLI, Antigravity (IDE/2.0 and the `agy` CLI), Grok CLI, Cursor, and GitHub Copilot.
- **Added:** detection by config folder or by an executable on `PATH`. The binary is checked with `stat` only and never executed.
- **Added:** reviewer subagents in each host's own format, all from the same `agents/shared/*.body.md`: Codex `~/.codex/agents/*.toml` (read-only sandbox), Gemini CLI `~/.gemini/agents/*.md`, Cursor `~/.cursor/agents/*.md` (`readonly`), and Copilot `~/.copilot/agents/*.agent.md`.
- **Added:** `setup [--yes] [--hosts a,b] [--mode auto|manual] [--json]`, which runs once and asks before writing. Without a TTY it prints the plan and writes nothing unless `--yes` is passed. Also added: `hosts list [--json]`, `hosts enable <id...>`, and `hosts disable <id...>`. Disabling removes only manifest-tracked files that AEL wrote and you did not edit. The shared folder stays while any enabled host still reads it.
- **Added:** a first-run hint that replaces a `postinstall` hook. It appears on interactive stderr at most once a day until hosts are chosen, never in CI or `--json`, and can be silenced with `AEL_NO_SETUP_HINT=1`. The package still defines no install script.
- Until `setup` runs, `sync-hosts` and `update auto` write only to hosts whose config folder already exists, or that an earlier sync already installed. Hosts found only on `PATH` wait for `setup`.

### Multi-agent hosts, phase 0: close the host gaps (#48)

- **Fixed:** the `ai-engineering-loop` skill now lands in the shared `~/.agents/skills/` folder, so Codex, Gemini CLI, and the other hosts that read it see the loop. Grok, Gemini CLI, and Codex installs trigger it.
- **Fixed:** Gemini CLI no longer gets Antigravity's `~/.gemini/config/skills/` path. Antigravity keeps `~/.gemini/config/skills/`, and its Devil's Advocate and Judge now install as `~/.gemini/config/agents/<name>.md` subagents (`subagent: true`) instead of `~/.agents/*.md`.
- **Changed:** one host-neutral `SKILL.md` (standard `name`/`description` frontmatter only) is generated for every host, byte-identical everywhere. Per-host spawn rules moved to `references/loop-hosts.md`. Grok no longer gets its own skill copies (it reads `~/.claude/skills` and `~/.agents/skills`), and the `user-invocable` overlay is gone (Grok's default is already `true`).
- **Removed:** `~/.agents/workflows/ai-engineering-loop.md`, `~/.agents/{devil-advocate,judge}.md`, and the `~/.claude/commands` and `~/.grok/commands` copies. The skill already provides `/ai-engineering-loop`. `sync-hosts` deletes these files where AEL wrote them, and keeps them if you edited them.
- **Note:** the Claude skill no longer pre-approves tools through `allowed-tools`, because other hosts (for example Copilot) treat that field as a permission grant. Claude Code may ask for permission a little more often.

### `run --abandon` for stale runs (#46)

- **Added:** `run --abandon [--run <id>] --reason <text> --by <name> [--yes] [--json]`. It moves a run that will never finish to `CANCELLED`, records reason, actor, and time in the run's history ledger (recipe-bound runs also get a `RUN_CANCELLED` event), and releases `current.json` so `refresh --non-destructive` and `update auto` process the project again. Run data is kept. With `--run <id>` for a non-current run, the current pointer is left alone.
- ASSISTED runs ask for confirmation (or `--yes`). UNATTENDED runs are refused (exit 2) unless a human passes `--yes`. Finished runs and "no current run" exit 2. `--help` writes nothing, and unknown flags are rejected before any write.
- `status` (text and `--json` `activeRun`), `state`, and `projects list` point at `run --abandon` when the active run has not moved for 7 days or more. The "skipping refresh" message and the pending-projects update summary suggest it too.
- A pointer renamed by hand to `runs/current.stale-*.json` is simply ignored.

## 1.14.0 - 2026-10-10

### Auto-update and project registry (#37)

- **Added:** `~/.ai-engineering-loop/projects.json`, filled by `init`/`run`/`status`/`refresh`, plus `projects list|add|remove|scan --root <dir> [--depth 4]`. Missing folders are pruned, and the scan skips `node_modules`, `.git`, and symlinks.
- **Added:** a background version check (detached, at most every 24 h, 3 s timeout, cached in `update-check.json`) that never blocks a command, even offline.
- **Added:** `update policy off|notify|patch|minor|all` with `--channel` and `--pin`. Majors are always notice-only. Opt out with `AEL_NO_AUTO_UPDATE=1` or `CI=true`.
- **Added:** `update auto` for global installs. It takes a lock, verifies the release repository and integrity, then runs `npm i -g`, `sync-hosts`, and `refresh --non-destructive` for every registered project. Projects with an active run stay pending, and updates wait while any UNATTENDED run is active. `update rollback --yes` undoes the update.
- **Added:** `refresh --non-destructive`. Files you edited are kept and new templates are written as `*.ael-new`. Generated hashes are tracked in `.ai-engineering-loop/.ael-generated.json`.
- **Added:** a useful update notice: current -> latest, 2-4 highlights from the target's CHANGELOG (fetched in the background and cached), one update command for the detected package manager (npm/pnpm/yarn/bun), and how to silence it (`AEL_NO_UPDATE_NOTICE=1`). At most once per 24 h per project, interactive stderr only, never in CI or `--json`. `CHANGELOG.md` now ships in the package.
- **Added:** legacy projects (no `.ael-generated.json`) get AEL-managed context files overwritten and obsolete ones deleted on their first update, with a snapshot in `.ai-engineering-loop/.ael-backup/<timestamp>/` that `update rollback` restores. Hash-tracked projects also drop obsolete unedited AEL files. `sync-hosts` removes host files it installed that the package no longer ships (for example the old `code-simplifier` and `receiving-code-review` folders), keeping edited ones.
- **Added:** `migrate --from <version>` and `migrations/<major>.js` (idempotent, recorded in `~/.ai-engineering-loop/migrations.json`). `update apply` runs it after any install that crosses a major. No migration ships in 1.x.
- **Release:** `publish.yml` publishes with `npm publish --access public --provenance` through OIDC (`id-token: write`), no long-lived token.
- **Conservative defaults (open decisions):** project-scope installs are notify-only and `package.json` is never changed. With no policy set and no interactive answer, the policy is `notify`; the first-run TTY prompt suggests `minor`. Agents never initiate updates (`core/runtime-safety.md`).

### Slim skill adoption (#36)

- **Added:** `project-onboarding` (core pack) fills `.ai-engineering-loop/architecture.md` and `conventions.md` from the code, citing evidence. Output is in Indonesian or English, it reads the last 100 commits (or `--since`), and it covers a wider file-type list. It never triggers automatically (`/ai-engineering-loop onboard`).
- **Added:** opt-in `quality` pack (`sync-hosts --pack quality`). `ael-code-simplifier` tidies a finished diff with no behavior change, on request only, before `verify`. `ael-receiving-code-review` verifies each finding before acting on it and declines with evidence.
- **Merged, no new skill:** "no claim without fresh evidence" and a claim-to-evidence table in `loop-verify`. Trace-backward, three-strikes, and test-pollution bisection in `core/root-cause-analysis.md`. Stage-boundary compaction notes in `loop-goal` and `loop-verify`. A default verification order in the `verification.md` that `init` generates.
- **Not adopted:** `using-dot-skills` (an always-invoke rule that conflicts with "pick the smallest relevant skill"), plus planners, TDD guides, reviewer agents, and hooks that duplicate AEL stages.
- All adopted text was written fresh for AEL; credits are in `THIRD_PARTY_NOTICES.md`.
- Both quality skills carry an `ael-` prefix (`ael-code-simplifier`, `ael-receiving-code-review`) so they cannot clash with dot-plugin's `code-simplifier` and `receiving-code-review`.

### P3 — one skill source, slim SKILL.md, on-demand references, metrics (#35)

- **Changed:** the four `ai-engineering-loop` host skills (Claude, Grok, Gemini/Antigravity skill, Antigravity workflow) are generated from `skill-src/ai-engineering-loop/` (one template plus a per-host overlay) by `npm run build:skills`. `npm run check:skills` and a test fail when a generated file is edited by hand.
- **Changed:** each SKILL.md is now at most 4,000 characters (it was 8-12k): host rules, tier table, stage map, and the quality invariants. Stage details moved to `references/loop-{goal,maker,verify,review,deliver,risky,commands}.md`, read only on entering a stage.
- **Added:** `sync-hosts` installs `references/` beside each host SKILL.md. The references are also available as `ai-engineering-loop docs loop-<stage>` (the Antigravity workflow uses this).
- **Added:** `gate maker --from-git` writes the working-tree diff (tracked and new files, excluding `.ai-engineering-loop/`) to `RUN_DIR/diff.patch` and gates it in one call. It is refused in UNATTENDED, where `sandbox capture` is used instead.
- **Changed:** Stage 0 no longer calls `status` separately, because `run --json` reports host-skill freshness. T0 skips the `tdd-policy` read.
- **Added:** `npm run measure` drives T0 docs, T1 feature, and T2 auth fixtures through the real CLI and reports context, calls, and subagents per tier.

### P2 — combined stage commands to cut agent round-trips (#34)

- **Added:** `verify [--cmd "<command>"]... [--shell] [--serial]` records the commands in parallel by default (`--serial` to opt out), and only if all pass runs `gate verification`, compacts the run, and scaffolds `claimed-vs-reality.md`. With no `--cmd` it uses `test_unit` from `.ai-engineering-loop/verification.md`. Failing commands are recorded and never gated.
- **Added:** `review-pack --json` builds the fast-path assessment, diff-hunk pack, and escalation floor in one call and returns the pack path, tier, and whether a Devil's Advocate is needed.
- **Added:** `deliver --destination <where> --summary <text> --approve --by <name>` approves READY approval nodes, writes `delivery.json`, and passes the delivery gate. In ASSISTED it refuses (exit 2, nothing written) without `--approve`.
- **Added:** `goal freeze --latest --by <name>`: the CLI resolves the newest draft revision and hash.
- **Changed:** `run --json` also returns the budget summary and host-skill freshness. Stage commands publish Studio heartbeats automatically, so skills no longer ask for a manual heartbeat before every stage or for a separate `tasks/current.diff`.
- The long command forms still work, and the tests show both paths produce identical gate history, artifacts, and workflow node states.

### P1 — automatic task tiers with a deterministic review gate (#33)

- **Added:** `run` classifies each new run as **T0** (trivial: docs/typo/lint/bump, small), **T1** (default), or **T2** (risky task text, `HIGH_RISK_PATH`, more than 10 files) and stores `tier` with reasons in `state.json`. `run --json` prints `tier`, `tierReasons`, and the expected subagent count. `--tier T0|T1|T2 --tier-reason <text>` overrides and is recorded.
- **Added:** `gate maker` re-assesses the tier from the gated diff and only raises it (for example T1 → T2 when the diff touches `src/auth/`).
- **Added:** T0 has no Devil's Advocate. `gate review` writes an explicit empty, diff-bound ledger only after `claimed-vs-reality.md` is complete. T0 and T1 `gate judge` write a deterministic verdict (`decidedBy: deterministic-gate`) when there are no BLOCKER/HIGH findings, escalation is `CHEAP_MODEL`, and the iteration is under the cap. Otherwise the Judge subagent is required. `gate review --json` reports `judgeRequired` with reasons.
- **Changed:** A T2 Judge `PASS` requires `modelTier` `STRONG_MODEL` or `HUMAN`. Runs without a tier (created before this change or directly through the library) keep the previous full-Judge behavior.
- **Changed:** The DOT blast-radius grill applies to business-logic changes, not to every DOT task.
- **Added:** Four evaluation cases (21–24) for the tier paths. The catalog is now 24 cases.

### P0 — slim context and round-trips without weakening gates (#26)

- **Fixed (#25):** `--help` / `-h` on any command prints that command's usage and exits without side effects. `sync-hosts --help` no longer runs a real sync. Writer commands (`init`, `refresh`, `sync-hosts`, `update`, `generate-adapter`, `generate-workflow`) reject unknown flags with exit code 2 before writing anything.
- **Fixed (#25):** `sync-hosts` records what it wrote in `~/.ai-engineering-loop/host-manifest.json`. A host file that was edited by hand (or that predates the manifest) is copied to `<file>.ael-backup` before it is overwritten.
- **Changed (#27):** Host skills no longer tell agents to read all of `core/`, `agents/`, and `policies/` (files that do not exist in target repositories). New read-only `ai-engineering-loop docs <name> [--section <heading>]` prints one packaged spec, and skills cite specs only at the stage that needs them.
- **Changed (#28):** Devil's Advocate / Judge budgets live in the agent bodies. Parent skills keep only the one-line spawn prompt (needed when a host falls back to a `general-purpose` child); the Claude command no longer repeats them.
- **Changed (#29):** When the host exposes no provider usage, `budget record --unavailable` notes the gap once. `ASSISTED` continues and discloses it at delivery instead of asking the human; `UNATTENDED` fails closed with `USAGE_UNAVAILABLE_UNATTENDED`. `budget status` runs once per iteration instead of before every child.
- **Changed (#30):** `run` no longer syncs host skills, and Stage 0 no longer calls `sync-hosts`. `status` / new `status --json` report `hostSkills` freshness (`installedVersion`, `packageVersion`, `stale`, `staleFiles`) without writing.
- **Changed (#31):** `sync-hosts` installs only the `core` pack by default. `--pack backend,design` opts in (saved in `~/.ai-engineering-loop/config.json`); `--prune` removes unmodified files of unselected packs. Existing installs keep any optional pack already on disk.
- **Fixed (#32):** `dot-dev-skill-router` names only skills that exist in AEL or dot-plugin (`verification-before-completion`, `design-openapi-contract`, `generate-api-test`, ...) or are explicitly marked *optional, if installed*. Plan-execution and brainstorming routes now go through the AEL loop instead of around it.
