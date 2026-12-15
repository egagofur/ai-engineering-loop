# Goal Contract Specification

## 1. Purpose & Core Philosophy

The **Goal Contract** is the immutable anchor of the AI Engineering Loop. An autonomous coding agent must never begin implementation on ambiguous prompts, loose descriptions, or conversational requests without first formalizing an explicit contract.

The Goal Contract establishes:
- **What** problem is being solved.
- **Why** it matters to the business or user lifecycle.
- **How** success is measured deterministically.
- **Where** the boundaries are set (preventing scope creep).
- **When** the work is strictly considered complete.

Alignment before freeze follows [Grill Policy](./grill-policy.md). Terms come from `.ai-engineering-loop/glossary.md`.

---

## 2. Mandatory Contract Schema

Every Goal Contract MUST adhere to the following schema in Markdown or structured YAML:

```markdown
# Goal Contract: [Short Title / Feature / Bugfix ID]

## 1. Objective
[Concise 1-2 sentence description of the technical deliverable.]

## 2. Business Outcome & User Lifecycle Impact
[Explain what changes for the real-world actor (e.g. Employee, Admin, Customer, System). Describe the before/after lifecycle state transition.]

## 3. Acceptance Criteria (AC)
Each AC is one row that can **fail**. Happy path alone is not a contract (`policies/tdd-policy.md`).

| AC | Input / actor | Expected at seam | Must fail if missing |
|---|---|---|---|
| AC-1 | Happy path | [observable] | [what would still look green] |
| AC-2 | Empty / omitted field | [observable] | [what would still look green] |
| AC-3 | Boundary | [observable] | [what would still look green] |
| AC-4 | Sibling / isolation (if domain has siblings) | [observable] | [what would still look green] |
| AC-5 | Error / denied / locked | [observable] | [what would still look green] |

## 4. Technical Constraints
- [Architecture]: [Preserve existing patterns, layer boundaries, dependency conventions]
- [API / Schema]: [No breaking changes to existing contracts or database schemas]
- [Scope of Diff]: [Smallest coherent change; zero speculative abstractions; zero dead code]
- [Dependencies]: [Do not introduce external packages without explicit justification]

## 5. Out of Scope
- [Explicitly list what the agent MUST NOT touch or refactor during this task]

## 6. Ubiquitous Language
- Terms used in this contract (must match `.ai-engineering-loop/glossary.md`): [term, ...]
- New terms coined in Stage 1 grill: [add to glossary before freeze]

## 7. Test Seams
- [Public interface under test. Prefer existing seams. No test at an unconfirmed seam.]
- [What a passing test at this seam proves for AC-1..N]

## 8. Verification Requirements
- **Unit Tests**: [Target files, boundary cases, and minimum expected coverage]
- **Static Analysis**: [Typecheck command, linter command, schema validation command]
- **Build / Packaging**: [Build command or bundling check]
- **Runtime / Integration**: [Manual smoke test steps or integration test command]
- **TDD**: Red then green at the seams above (`policies/tdd-policy.md`)

## 9. Definition of Done (DoD)
- [ ] All Acceptance Criteria (AC-1 through AC-N) verified with automated tests.
- [ ] 100% pass on all deterministic verification commands (0 errors, 0 warnings where enforced).
- [ ] Independent Devil's Advocate review completed with 0 unresolved blocking findings (VALID BLOCKER / HIGH).
- [ ] All review findings triaged with evidence (VALID, INVALID, UNCERTAIN).
- [ ] Judge Agent issues a formal PASS verdict.
```

---

## 3. Contract Lifecycle & Immutability Rules

1. **Pre-Implementation Freezing**:
   - The Goal Contract is authored and frozen *before* any production code edits.
   - If the task is ambiguous and a human is present, run the [Grill Policy](./grill-policy.md) until the design-tree frontier is empty, then freeze.
   - If the task is unambiguous, waived, or headless with testable AC, skip grill and freeze immediately.
2. **Immutability During Iteration**:
   - Neither the Maker Agent nor the Devil's Advocate Agent may alter Acceptance Criteria during an iteration loop to make tests pass or bypass critique.
3. **Contract Amendments**:
   - If during implementation a fundamental contradiction or impossible requirement is discovered, the agent must trigger **Human Escalation**. Only a human user may amend the Goal Contract.
4. **Chat is not the contract**:
   - Parent-transcript `setuju` does not freeze AC.
   - Every user-visible grill decision (order of pages, enable flags, layout) MUST appear as AC-1..N in the contract file before Maker starts.
   - `goal freeze --by <name>` records the person who agreed. The name may be a display name with spaces and letters, such as `AEL Round3 Tester` or `José Müller`. An empty name, `agent`, `ael-agent`, and a model id (`deepseek-flash`) are refused. `studio-user` is a human click in Studio and counts.
   - How the human approves depends on `goalFreeze` in `runtime-policy.json` (`ael policy set --goal-freeze host-question|strict`):
     - `host-question` (default): the agent shows the Goal (`goal show --human`) and asks one question with the host's buttons, **Freeze** / **Revise** (Claude Code `AskUserQuestion`, Antigravity, Cursor, OpenCode and others' option UI; a plain chat question where there is none). Only after the human picks Freeze does the agent run `goal freeze --json --latest --by "<human name>"`. It works in a non-interactive shell and needs no code. The Run records `goal.approval: "host-question"`. The CLI cannot see the click; it relies on the skill. Use strict when you need hard enforcement.
     - `strict`: the human clicks Freeze in Studio, or runs `goal freeze` in their own terminal and types the short code it prints (`goal.approval: "studio"` or `"tty"`). A non-interactive shell is refused with `GOAL_FREEZE_NEEDS_HUMAN`.
   - Agents never type the strict code and never set `AEL_GOAL_FREEZE_OK` (the test suite and bench harness only).
   - A cancelled or unanswered question is not agreement. Stop and wait. Do not freeze.
   - `goal draft` returns `repoRoot`, the git toplevel. Draft only when that path is the project the human named.
5. **The Run contract is sealed at freeze** (`ael docs contract-seal`):
   - `goal freeze` records a sha256 of `verification.md`, `rules.json`, `workflow.md` and `runtime-policy.json` (without the kill switch), plus the ids of the rows in `proofs.json`. A missing file is recorded as missing.
   - `gate verification`, `gate review`, `gate judge` and `gate delivery` compare the current files with the seal. A changed, created or deleted file, or a proof row removed without `proofs retire`, refuses the gate with `CONTRACT_CHANGED` and names each change. These files are outside the Run diff, so this is the only check that sees them.
   - `ael contract status [--run <id>] [--json]` shows `sealed`, `changed` or `unsealed` (a Run frozen before seals existed; it is not refused).
   - Only a human accepts a change: `ael contract reseal --run <id> --by "<their name>" --reason "<why>"`. It uses the same approval channel and name check as `goal freeze`, keeps the previous seal in the Run history, and is refused for agent or model names. Agents never reseal to get past the gate.

---

## 4. Verification Mapping

Every single item listed under `Acceptance Criteria` must map to at least one concrete verification method:

| Acceptance Criterion | Primary Verification | Fallback Verification |
|---|---|---|
| Logic / Computation / Parsing | Automated Unit Test | Deterministic script execution |
| Type Safety / Schema Integrity | Compiler / Typechecker | Schema validator (`tsc`, `zod`, etc.) |
| Regression Protection | Existing Test Suite | End-to-end integration test |
| Visual / Interface State | Component / Snapshot / E2E Test | Exact DOM / State inspection |

---

## 5. Anti-Patterns to Avoid

- **The Vague Contract**: "Make authentication work better." (Invalid: lacks testable acceptance criteria). Grill or refuse to freeze.
- **The Missing Seam**: Acceptance criteria with no public interface to test against.
- **The Parallel Glossary**: Using 20 words for a concept that already has a term in `glossary.md`.
- **The Missing Constraint**: Failing to declare out-of-scope files, leading to arbitrary refactoring of adjacent legacy modules.
- **The Self-Serving Goal**: Modifying acceptance criteria post-hoc when tests fail rather than fixing the underlying implementation.
- **The Chat Contract**: Treating "setuju" in the parent transcript as AC. The file is the contract.
- **The Wrong Artifact**: Tests pass on a `/tmp` build while the sample the user opens omits the feature.
- **The Happy-Path Contract**: Only the sunny case is an AC. Coverage % is not a substitute for a failure table.
- **The Sloppy Ship**: Implementing from a vague prompt without a drafted failure table in the Goal Contract file.

## Per-AC verify command (C-07)

An AC may name the command that proves it:

```json
{ "id": "AC-2", "statement": "page 0 is rejected", "evidenceRequired": "unit test", "failureCases": ["page 0 returns items"],
  "verify": { "command": "npm test -- list.test.js", "layer": "L2" } }
```

The harness owns the status: `proven` when that exact command passed on the gated diff (`verification.json` or `final-verification.json`), `failed` when it ran and failed, `pending` when it never ran. `verify` prints each status, and `gate judge` refuses PASS while any AC with a verify command is `pending` or `failed` (`AC_NOT_PROVEN`). ACs without `verify` keep the existing evidence rules.

### Every AC is bound at T1 and up (`ac_binding`, #215)

`- **ac_binding**: T1` in `verification.md` (written by `ael init`) makes every AC at that tier and above carry one of: `verify.command`, `verify.key`, `verify.layer`, a `rubric`, or a written waiver (`verify.waiveBinding: "<why no check can prove it>"`, or `verify.waiveFailOnce`). Without it, an AC with nothing bound is `unbound`, and `AC_NOT_PROVEN` asks nothing of it: it could reach Judge PASS on the claimed-vs-reality prose alone.

- `goal draft` refuses an unbound AC with `GOAL_AC_UNBOUND`, while the Goal can still change. Rows still holding `<fill: ...>` placeholders are left to the freeze, which refuses them anyway.
- `goal freeze` checks again (the tier may have changed since the draft) and records `acBinding: { tier, required }` in the Run, so a later edit of `verification.md` does not change the rule for a Run under way.
- `gate judge` refuses PASS with `AC_UNBOUND` when the rule applied at freeze. A Run frozen before this rule existed carries no `acBinding` and is not refused.
- Values: `T0`, `T1`, `T2`, `off`. A project whose `verification.md` has no `ac_binding` line is unchanged until it adds one.

## Rubric for subjective ACs (C-09)

For ACs that are judged rather than computed (layout, copy, visual design), add a rubric:

```json
{ "id": "AC-3", "statement": "The empty state guides the user", "evidenceRequired": "screenshot", "failureCases": ["blank panel"],
  "rubric": [ { "criterion": "contrast", "pass": ">= 4.5:1 (WCAG AA)" }, { "criterion": "guidance", "pass": "explains how to import a document" } ] }
```

The Devil's Advocate scores every criterion in the ledger as `rubricScores: [{ac, criterion, pass, evidence}]` with observed evidence (screenshot path, DOM snapshot, measured value). `gate judge` refuses PASS while any criterion is unscored or `pass: false` (`AC_RUBRIC`).

## Project feature ledger (C-15)

Optional `.ai-engineering-loop/features.json` lists what the project must do, one triple per feature:

```json
{ "schemaVersion": 1, "features": [
  { "id": "F-1", "title": "Import", "behavior": "user imports a .md file and sees it in the list", "verify": "npm run e2e -- import", "status": "not_started", "priority": 1, "dependsOn": [] }
] }
```

Status moves only through Runs: a Goal Contract with `"featureId": "F-1"` makes it `active` at the Goal gate, and delivery makes it `passing` with the Run as evidence (passing is final). `ael next` prints the highest-priority unblocked feature, VCR (verified / activated), and flags any `passing` feature without a delivered Run behind it. `run --new` warns when an unfinished Run exists and VCR is below 1 (WIP=1).

## Intended flow (C-21)

For UI or multi-step work, add the flow the user should experience as transitions:

```json
"flow": [
  { "from": "List", "event": "click Export", "to": "Exporting" },
  { "from": "Exporting", "event": "file ready", "to": "Done" },
  { "from": "Exporting", "event": "disk full", "to": "Error" }
]
```

`goal draft` returns it as a `From | Event | To` table and a Mermaid `stateDiagram-v2` (`flow.mermaid`), with warnings (a state nothing reaches, a state with no way out that is not Done/Error), so the human checks the intent before freeze. A malformed `flow` fails the Goal gate. The PR receipt shows the same diagram (GitHub renders it) and table under "Intended flow", after "Verification artifacts" and before the acceptance criteria.

## Performance ACs (C-33)

Mark an AC that claims a number (faster, smaller, more throughput) with `"measure": true`. Judge PASS then needs `measurement record` for it with at least 3 runs, a limiter and spread below the effect (`docs verification-loop`, section 3e).

## Ambiguous wording and the goal-critic (C5, #217)

`goal draft` lints each AC statement and failure case for wording a command cannot check: quality words (`properly`, `correctly`, `user-friendly`, `robust`, `as needed`, `if possible`, `dengan benar`, ...), speed or size words with no number in the same text (`fast`, `many`, `cepat`), bare comparatives (`faster`, `more`, `lebih`), open lists (`etc.`, `...`, `dll`) and `and/or`. Each hit names the AC, the field, the phrase and a rewrite hint. `goal show` lists them (JSON `ambiguity`, and an "Ambiguous wording" section with `--human`).

- T0/T1: a warning only.
- T2: `goal draft` refuses with `GOAL_AMBIGUOUS`. Rewrite the phrase, or add `"ambiguityAccepted": "<why this wording is fine>"` to that AC.

The goal-critic subagent has two more kinds: `ambiguous` (one sentence two people could build differently; it gives both `readings`) and `conflict` (two ACs that cannot both hold; `where` names both). At T2, `goal freeze` refuses with `GOAL_CRITIC_MISSING` until `goal critic` has recorded the critic's output for the revision being frozen. A new draft revision needs a new critic read. T0/T1 freezes do not need it.

## Look before you freeze: diagrams (C-27)

Steps may carry more than `from`, `event`, `to`, so the human can see what else a change touches before freezing:

```json
"flowSubject": "order",
"flow": [
  { "from": "Processing", "event": "cancel", "to": "Cancelled", "actor": "user", "guard": "not shipped",
    "effects": [ { "text": "refund to wallet", "ac": "AC-2" }, { "text": "loyalty points revoked?" } ] },
  { "from": "Shipped", "event": "cancel", "to": "Cancelled", "hotspot": "allowed after shipping?" }
],
"forbiddenTransitions": [ { "from": "Delivered", "event": "cancel" } ]
```

- `actor`: who performs the step (user, app, service, db, cron); missing means `user`.
- `effects[]`: what else changes. An effect with `ac` is covered by that AC; one without `ac` is a **side effect** no AC covers.
- `hotspot`: an open question (string) or `true`.
- `flowSubject`: the entity whose status the flow describes.
- `forbiddenTransitions`: state/event pairs the human decided are invalid.
- `plainSummary`: one sentence for non-technical readers (used by `recap --for client`, at most 240 characters).

The Goal gate rejects an `ac` that is not an AC id, more than 40 steps or 12 effects per step, and forbidden pairs naming an unknown state or event.

`goal draft` returns `diagramOptions` (recommended first) and counts in `flow`: `undecided` (state × event pairs nobody decided), `hotspots` (plus conflicting transitions) and `sideEffects`. No file is written. Recommendations: `state` when `flowSubject` is set, `lanes` when steps run across a non-user actor, `storyboard` when every step is a user action. A project sets its default with `- **freeze_diagram**: auto | state | storyboard | lanes | off` in `.ai-engineering-loop/workflow.md` (`off` stops the offer; the command still works).

Render only the view the human picks:

```bash
npx ai-engineering-loop goal diagram --view state|storyboard|lanes [--run <id>] [--lang <tag>] [--open]
```

It writes `runs/<id>/diagrams/<view>-r<revision>.html` (`<view>-frozen.html` after freeze): one offline page, light and dark.
- **state**: a top-to-bottom state machine (`event [guard]`, effect counts, dashed red hotspots) and a transition table over every state × event. A cell is the target, several guarded targets, `conflict`, `invalid` (forbidden) or `?` (undecided).
- **storyboard**: one card per state in flow order, effects under the action that causes them.
- **lanes**: one column per actor, steps from top to bottom, so jobs and cron that run later stand out, followed by the same steps as a full-text list.

Then ask the human: freeze, another view, or turn `?` cells, hotspots and side effects into AC, non-goals or `forbiddenTransitions` (a new draft revision). A diagram never freezes or changes the Run.

## Verification artifacts in the receipt (C-21)

The receipt lists `--evidence AC-N=<https-url>` links first, typed as video, screenshot or diagram from the URL. An AC with `crossComponent: true` or a `rubric` is `MISSING` (❌) until it has at least one such link, because a reviewer should be able to look at the behaviour rather than read the diff.

## Restate

Before acceptance criteria, write the problem in your own words. `goal draft` refuses a Goal whose `restatement` is missing or blank, so a freeze cannot lock the method a human suggested.

| Field | What to write | Leave out |
|---|---|---|
| `problem` | What is wrong or missing, as you understand it | Steps, files, libraries, the human's how |
| `doneWhen` | The outcome that means this is done | The implementation |
| `failIf` | What is still wrong when that outcome is missed | A procedure |
| `unknowns` | What you cannot tell yet, or `None.` | Guesses stated as facts |

`goal.md` prints this block first, under Restate.

## JSON example for `goal draft` (C-50)

`goal draft --file` reads JSON, not the Markdown template above. `ai-engineering-loop scaffold goal [--run <id>]` writes this shape to `.ai-engineering-loop/drafts/goal.json` with `_templateOnly: true`; `goal draft` refuses the file until you replace the placeholders and delete `_templateOnly`. Keep drafts under `.ai-engineering-loop/` so they stay out of the Maker diff.

```json
{
  "schemaVersion": 1,
  "runId": "<runId>",
  "objective": "Users can export the filtered report as CSV",
  "restatement": {
    "problem": "People cannot take the filtered rows out of the report.",
    "doneWhen": "Export saves a CSV of only the filtered rows.",
    "failIf": "The CSV still contains rows the filter hid.",
    "unknowns": "None."
  },
  "acceptanceCriteria": [
    {
      "id": "AC-1",
      "statement": "Export downloads a CSV containing only the filtered rows",
      "evidenceRequired": "unit test output and a CSV sample",
      "failureCases": ["CSV ignores the active filter", "empty report produces an error instead of a header-only file"]
    }
  ],
  "outOfScope": ["PDF export"]
}
```

Then: `goal draft --run <runId> --file .ai-engineering-loop/drafts/goal.json --revision 0`, show the draft to the human, and `goal freeze`.

## Writing for people: STE style (ASD-STE100)

The Goal JSON is for the tools; people read `RUN_DIR/goal.md` (`goal show --human`), written on every `goal draft`. Write the text fields in the style of ASD-STE100 Simplified Technical English (https://www.asd-ste100.org), so a reviewer, a client or a non-native reader understands each line on the first read:

| Rule | Do | Not |
|---|---|---|
| One fact or one action per sentence | "Export saves a CSV file." | "Export saves a CSV and then emails it and logs it." |
| Active voice: say who does what | "The API rejects an empty name." | "An empty name is rejected." |
| Short sentences | Instructions 20 words or fewer, descriptions 25 or fewer | Long sentences with many clauses |
| Words a test can check | "The page loads in 2 seconds or less." | "fast", "robust", "properly", "should", "etc." |
| Same word for the same thing | Use the glossary term every time | Switching between "invoice", "bill" and "receipt" |
| Start with the subject or the verb | "The filter keeps the last value." | "Keeping the last value, the filter..." |

`goal draft` prints `goal.md` and the next step by default; agents and scripts pass `--json` for the full JSON. With `--json` it returns `readability`: warnings for long sentences, passive voice, vague words, several actions in one sentence and sentences that start with an -ing word. They never block the gate; fix them before you ask for the freeze. AEL checks these general writing rules only; it does not ship the ASD-STE100 dictionary.

`goal.md` has these sections: Restate (Problem, Done when, Fail if, Unknowns), What changes, Done when (each AC with its proof and "Fail if" lines), Not in this change, Not confirmed yet (assumptions from `statements`), and the writing checks.

