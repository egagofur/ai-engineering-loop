# Deterministic Verification Loop & Evidence Contract

## 1. Overview & Core Laws

The Verification Loop is the deterministic machine gate of the AI Engineering Loop:

> **"Code cannot enter Devil's Advocate review until it achieves 100% green machine verification backed by explicit, verifiable execution evidence."**

Maker reaches that green via [TDD Policy](../policies/tdd-policy.md): red at a named seam, then green. "We did TDD" without logs is not a PASS.

---

## 2. Verification Evidence Contract

A verification `PASS` is **strictly invalid** without concrete execution evidence. The system categorically rejects vague statements such as *"command was launched"* or *"test appears to have passed"*.

### Required Evidence Properties:
1. **`command`**: Exact shell string executed (e.g. `npm test -- --runInBand`).
2. **`executionIdentity`**: Process ID (PID), execution hash, or system execution identifier.
3. **`startTime` & `endTime`**: ISO timestamps documenting execution duration.
4. **`exitCode`**: Must be `0`. Any non-zero exit code immediately halts the gate.
5. **`stdout` & `stderr`**: Raw machine logs captured from execution.
6. **`timeoutStatus`**: Must be `"COMPLETED"` (not timed out or backgrounded without completion).
7. **`testCounts`**: Explicit counts of passed, failed, and skipped tests.
8. **`assertionEvidence`**: Specific assertion proof matching the active Goal Contract's Acceptance Criteria, observed at a named test seam. Must include a non-happy-path AC when the contract has a failure table. Coverage percent is not assertionEvidence.

```json
{
  "command": "npm test",
  "executionIdentity": "exec-d4f1a2",
  "startTime": "2026-08-25T10:00:00.000Z",
  "endTime": "2026-08-25T10:00:04.500Z",
  "exitCode": 0,
  "stdout": "PASS src/services/payment.test.ts (14 tests passed, 0 failed)",
  "stderr": "",
  "timeoutStatus": "COMPLETED",
  "testCounts": {
    "passed": 14,
    "failed": 0,
    "skipped": 0
  },
  "assertionEvidence": "AC-1: Lock payment row before update verified in test_concurrent_payment_locking"
}
```

## 3. Verification Layers & Command Mapping

Verification terminates through three explicit layers of evidence. Unit tests alone have systematic blind spots for cross-component and integration defects. An acceptance criterion crossing component boundaries requires Layer 3 verification or written justification if Layer 3 is unavailable.

| Layer | Scope | Configured Command (`verification.md`) | Purpose |
|---|---|---|---|
| **L1: Static / Syntax** | Syntax, static types, style, compilation | `typecheck`, `lint`, `build` | Fast static catch before runtime. Rejects type errors, lint regressions, and compilation breakage. |
| **L2: Behavioral / Runtime** | Functions, units, modules, regressions | `test_unit`, `test_related`, `test_all` | Fast behavioral feedback at named seams and regression verification. |
| **L3: End-to-End** | Cross-component flows, integrations, browser/API | `e2e` (optional) | Realistic integrated proof across boundary seams. |

Unit tests isolate and mock by design, which is exactly why they miss interface mismatches, state propagation errors, resource leaks, and environment dependencies between components.

| Tier | Required layers |
|---|---|
| T0 | L1-L2 (L3 when an AC is `crossComponent: true`) |
| T1 | L1-L2, plus L3 for every `crossComponent: true` AC |
| T2 | L1-L3 on every AC |

Enforcement (`lib/claimed-vs-reality.js`, `gate review`):
- The Layer cell accepts `L1`, `L2`, `L3`, combos such as `L2+L3`, and `L3 waived: <reason>` (at least 15 characters). Unknown tokens fail the gate.
- An AC that needs L3 without L3 or a reasoned waiver fails `gate review` on every tier, with a FIX line that says what to run.
- Legacy 3-column files stay valid when no AC needs L3.
- Tags are bound to recorded evidence (C-01): `L1` needs a passing L1 command in `verification.json`/`final-verification.json`; `L3` needs a passing `e2e` command, or Reality that describes a manual end-to-end flow (steps, URL, screenshot path). Commands not mapped in `verification.md` count as L2. Waivers need no command.
- When `e2e` is empty in `verification.md`, run the AC's real user flow and cite the observation, or write the waiver. Devil's Advocate and Judge challenge waivers like any other claim.

---

## 3a. Baseline and Default Plan

**Baseline (C-10).** After the Goal gate and before the Maker gate, `verify --baseline --run <id>` runs the default plan on the untouched tree and writes `runs/<id>/baseline.json` with status `GREEN`, `RED`, or `BROKEN`.
- `BROKEN` (a command exits 127, i.e. it does not exist): the command fails with a FIX to correct `verification.md`. Verification cannot prove anything with a broken command.
- `RED`: the tree was already failing. Later, when `verify` fails, each failing command is labelled `pre-existing` (every failing test name was already failing at baseline) or new. Unnamed failures are always treated as new. The gate still blocks; the label tells the Maker whether the change caused it.

**Default plan (C-02).** `verify` without `--cmd` runs `build -> typecheck -> lint -> test_unit` (whichever are configured), serially, and stops at the first failure. Commands that rewrite files (`--fix`, `--write`) are never run by default. Each record carries its layer (`L1`/`L2`/`L3`).

**Verification catalog (C-23).** AEL does not ship test tools; it recognises the ones a project has. Any of these keys in `verification.md` is mapped to a layer and recorded with it: `security` (L1); `property`, `fuzz`, `mutation`, `coverage`, `benchmark` (L2); `contract`, `pentest` (L3); `formal` (LF, a separate layer for model checking and proofs). Only `property` joins the default plan (after `test_unit`); the rest run when an AC requires them with `"verify": { "key": "<key>" }`, or with `--cmd`. An AC that requires only a layer (`"layer": "LF"`) makes default `verify` add the first configured catalog key of that layer when no step covers it (for `LF`, `formal`; see `docs formal-statechart` for model checking with pstack `/statechart`). `gate judge` refuses PASS until each required key passed on the gated diff (`AC_NOT_PROVEN`). Claimed-vs-reality accepts `LF` as a Layer tag. An AC that binds a model with `verify.formal` is proven by the Prove stage instead (`ael prove run`, after the verification gate), which checks the properties, not only the exit code (`docs prove`). Testing in production (canary, shadowing, monitoring) stays outside AEL; its outcomes come back through `outcome record` (C-13).

**Feature map (C-22).** Optional `.ai-engineering-loop/feature-map.md` is a site map of what users can do, one Markdown table: `| Feature | Where (UI or endpoint) | Paths (globs) | How to reach | Driver |`. `review-pack` appends the entries whose `Paths` the diff touches, so the Devil's Advocate and L3 evidence use the same names ("export-csv", not "the button on the left"). `Driver` is an optional reusable command that runs the flow (cheaper and more repeatable than an agent clicking around). `doctor --harness` warns when `e2e` or `smoke` is configured but the map is empty.

`ael feature-map scaffold` drafts that table from routes (the same declarations the impact map reads, plus Next.js route handlers), an OpenAPI or Swagger document, page files, or README headings when nothing else exists. No signal produces a stub table with no rows. An existing `feature-map.md` that differs is left in place and the new draft is written to `feature-map.md.ael-new`. `init` and project onboarding only offer the command; they do not write the map unless you say yes.

**L1 at T1/T2.** When `verification.md` configures `typecheck` or `lint`, the verification gate at T1/T2 refuses a full-scope bundle with no L1 record (`L1_MISSING`). The related lane is exempt; `verify --final` runs the full plan.

`init` writes only commands the project really has: `typecheck` from a script or a TypeScript setup, `lint` and `build` only from package scripts.

**Smoke (C-03).** An optional `smoke` key in `verification.md` is a command that starts the app, probes readiness (a health URL, a golden journey), stops it, and exits. It counts as L2. When the gated diff touches startup-risky files (migrations, `.env*`, `config/`, `*.config.*`, Docker/Procfile, `main|index|server|app` entrypoints, dependency manifests), default `verify` runs it after `test_unit`, and the verification gate fails with `SMOKE_MISSING` when it did not run. A smoke command that times out or exits non-zero blocks the gate; on timeout the recorder kills its process group.

## 3b. Verification Integrity (C-11)

At `gate review` the CLI scans the gated diff and adds `source: "verification-integrity"` findings (HIGH; BLOCKER at T2, VALID, with a concrete fix) for:
- a skip/only/todo marker added in a test file (`it.skip`, `xit`, `fit`, `@Disabled`, `pytest.mark.skip`, `t.Skip`, ...);
- a test file deleted without a replacement test in the same directory;
- assertions removed from a test file without replacement;
- an existing assertion whose expected value changed (`toBe(20)` → `toBe(19)`, `assertEqual(x, 20)` → `assertEqual(x, 19)`, `assert x == 20` → `assert x == 19`), unless the Goal Contract names the test file or states the new value (2+ characters);
- a strict assertion replaced by a weaker one on the same subject (`strictEqual` → `ok`, `toEqual` → `toBeTruthy`, `toBe(3)` → `toBeGreaterThan(0)`, `toThrow(RangeError)` → `toThrow()`, `toHaveBeenCalledWith(x)` → `toHaveBeenCalled()`), unless the Goal names the test file;
- an existing snapshot or approval file rewritten (`__snapshots__/`, `*.snap`, `*.ambr`, `*.approved.*`), unless the Goal names it. New snapshots are not flagged.
- a change to verification config (`.ai-engineering-loop/verification.md`, jest/vitest/playwright/cypress config, `pytest.ini`, coverage config) that the frozen Goal Contract does not name.

These findings cannot be dropped or downgraded by the reviewer. Only a human dismissal (`dismissal: {by, evidence}`) can downgrade them; otherwise the review gate fails.

## 3c. Justification Comments and Suppressions (C-18)

Agents write comments to justify not doing the right thing, and comments cannot be enforced. At `gate review` the CLI scans comments added in non-test product files and adds `source: "comment-justification"` findings (`axis: "standards"`):
- a suppression (`eslint-disable*`, `@ts-ignore`, `@ts-expect-error`, `# type: ignore`, `# noqa`, `//nolint`, `NOSONAR`, `istanbul/c8 ignore`): **HIGH** without a reason, **MEDIUM** with one (eslint `-- reason`, or text after the directive);
- a comment that justifies a workaround (`workaround`, `quick fix`, `hack`, `temporary`, `for now`, `band-aid`, `fix later`, ...): **MEDIUM**. Projects add patterns in `.ai-engineering-loop/rules.json` as `"justificationPatterns": ["<regex>"]`.

Docs, changelogs, data files and tests are skipped. Unlike C-11, a reviewer may downgrade these with `dismissal: {by, evidence}` (for example generated code); dropping or downgrading one without evidence fails the review gate.

## 3d. No Comments in Product Code (C-26)

Comments go stale, humans skip them, agents use them to justify not doing the right thing, and nothing enforces them. So AEL bans new comments in product code by default. At `gate review` every other comment line added in a non-test product file (not a suppression or justification, which stay C-18 findings) becomes one `source: "no-comments"` finding per file: `axis: "standards"`, `hardConvention: true`, **HIGH**, VALID, with the line numbers as evidence. It blocks, so the Judge returns ITERATE until the comments are gone.

Where the intent goes instead: names, types, tests and lint rules (`learn promote`); rationale goes in the commit message, PR body or `docs/`.

Detection follows the file's comment syntax: `//`, `/* */` and `*` lines in C-family, JS/TS, Go, Rust, CSS and similar; `#` in Python, shell, Ruby, Terraform, Makefile and Dockerfile; `<!-- -->` in HTML, Vue, Svelte; `--` in SQL and Lua. Markers inside string literals do not count, nor does `#` glued to a name (JS `#private`). Always allowed: shebangs, `SPDX-License-Identifier`, copyright and `@license`, `@generated`, TS `/// <reference`, `//go:build`/`//go:generate`, encoding lines, `#region`. Docs, data and config files (`.md`, `.json`, `.yml`, `.toml`, ...) and tests are skipped.

A reviewer can downgrade a finding (for example public API docs that a doc generator reads) only with `dismissal: {by, evidence}`. A project that needs comments (a library shipping JSDoc, for example) opts out for every Run by having a human add `"comments": "allow"` to `.ai-engineering-loop/rules.json`; C-18 findings still apply.

## 3e. Proof, Not Prose (C-29 to C-35)

Adapted from pstack (`interrogate`, `blast-radius`, `correct`, `principle-explain-the-number`; MIT, poteto). Each check moves a claim from the agent's word to something the CLI runs. No extra subagents: agents write the command, the CLI runs it.

**Findings must reproduce (C-29).** A VALID BLOCKER or HIGH finding may carry `proof: {command}`: a test or script that exits non-zero while the bug is present. At `gate review` the CLI runs every such proof in the repository (120 s timeout; destructive commands are refused by the guard) and sets `proofStatus`:

| proofStatus | Meaning | Blocks? |
|---|---|---|
| `reproduced` | the command failed: the bug shows | yes |
| `not_reproduced` | the command passed: the bug did not show | **no** |
| `refused` | empty or destructive command | yes |
| `timed_out` | no answer within the timeout | yes |

Results go to `runs/<id>/proofs.json`. Only the CLI writes `proofStatus`; a value written by hand is cleared. A finding without `proof` behaves as before.

**One safety fact (C-30).** A risky change is usually safe because of one fact. Record it with `ael safety record --run <id> --fact "<fact>" --cmd "<script or test that passes only if the fact holds>"`. A passing command records level 4 (5 with `--live`, when it ran against the running app); without `--cmd`, `--level 1|2|3` records stated, pointed at the line, or walked the failure path. A T2 Judge PASS needs level 4 or more (`SAFETY_FACT_UNPROVEN`).

**Rules must catch a real past mistake (C-31).** `learn promote ... --prove <commit>` runs the new check against the commit that introduced the mistake (its added lines for `--scope diff` and forbid rules; its whole tree, in a temporary worktree, for repo rules). The check must fail there, or the promotion is refused (`RULE_NOT_PROVEN`). The rule records `provenBy`; `doctor --harness` lists rules without it.

**Explain the number (C-33).** An AC with `"measure": true` (a speedup, a latency, a throughput) needs `ael measurement record --run <id> --ac AC-n --runs <n> --spread <pct> --effect <pct> --limiter "<what bounds the result>"`. Judge PASS needs at least 3 runs, a limiter, and run-to-run spread smaller than the effect (`MEASUREMENT_UNEXPLAINED`).

**Drift (C-34, C-35).** `doctor --harness` warns when a feature-map path matches no tracked file. `- **formal_covers**: src/payments/**` in `verification.md` makes default `verify` add the `formal` key whenever the gated diff touches covered files.

**Measure it (C-36).** `stats` reports human interventions per Run (answered questions, escalations, problems recorded after delivery) and how many finding proofs reproduced; `recap` shows interventions per Run for me and the lead.

## 4. The 4 Verification Gates

1. **Gate 1: Unit & Integration Tests**: All unit and edge-case tests must pass with 0 failures.
2. **Gate 2: Static Type Analysis**: `tsc --noEmit` or compiler type checking must exit with code `0` (zero type errors).
3. **Gate 3: Linter Analysis**: Linter rules must pass cleanly with 0 errors on modified files.
4. **Gate 4: Production Build**: The build command (`npm run build`, `go build`, `cargo build`) must produce a clean compile.

---

## 5. Rejection Triggers

The Verification Gate immediately halts and returns to the Maker if:
- Any test suite fails or times out.
- Exit code is non-zero.
- The command was sent to the background and not verified to completion.
- Test logs contain zero passing assertions for new acceptance criteria.
- assertionEvidence maps only to a happy path while the Goal Contract lists empty, boundary, sibling, or error AC rows.
- The only new "test" is a source grep or a coverage percentage.

---

## 6. Claimed vs Reality (before Devil's Advocate)

Write `.ai-engineering-loop/tasks/claimed-vs-reality.md` after verification logs exist:

```bash
npx ai-engineering-loop context claimed-vs-reality --run <run-id>
```

This scaffolds one row per frozen acceptance criterion but leaves Claimed, Reality, and Layer empty. Fill them from the implemented change and actual command output; the scaffold is not verification evidence.

```markdown
# Claimed vs Reality

| AC | Claimed | Reality from command log | Layer |
|---|---|---|---|
| AC-1 | <what Maker said is done> | <command, exit code, assertion or log line> | L2 |
```

Do **not** spawn Devil's Advocate if:

- the file is missing
- the table has zero rows
- any Claimed row has empty Reality
- Reality is only `seems green`

Parser: `lib/claimed-vs-reality.js` (`readyForDa`). Pass that path to DA/Judge with the verification log.

## 7. Clean State at Delivery (C-06)

`gate delivery` also checks that the next session starts from a tree it can trust:
- **Always blocks:** a `debugger` statement, merge-conflict marker or interactive breakpoint added by the change; a secret-like file in the change (`.env`, `.env.local`, keys; `.env.example` is fine); a `_templateOnly` scaffold left in the Run directory or `.ai-engineering-loop/tasks/`.
- **Untracked files that are not part of the reviewed diff** (logs, coverage, scratch files): block in UNATTENDED, warn in ASSISTED. Warnings are printed and kept in the Run history as `cleanStateWarnings`.

## 8. Debt Ledger (C-14)

At `gate delivery` the CLI copies two kinds of deferred work into `.ai-engineering-loop/debt.json` (tracked in git, like `learnings.json`):
- VALID `MEDIUM`/`LOW` findings the Judge accepted as trade-offs (file, scenario, risk, "revisit on the next change touching <file>");
- claimed-vs-reality rows with `L3 waived: <reason>` ("revisit when an e2e command exists").

`review-pack` appends open debt on the files the new diff touches to the Devil's Advocate pack and lists it. `ael debt` lists open items (`--file <path>`); `ael debt close <id> --by <name> [--note <text>]` closes one.

## 8b. Proof Ledger and Fail-Once Proof (P-01..P-04)

At `gate delivery` each AC proven by a command becomes a row in `.ai-engineering-loop/proofs.json` (tracked in git) with the git blob hash of every file it covers. A later diff that touches covered code must re-run that command: default `verify` adds it, and `gate verification` (backstop: `gate judge`) refuses with `PROOF_STALE` until it passed. Delivery re-hashes the row. `ael verify mutate --run <id>` shows each AC command fails with the change reverted and catches planted bugs on the changed lines; `- **fail_once**: T2` (written by `init`) makes that a Judge PASS condition at T2. See `ael docs proof-ledger`.

## 8c. Property Checks (#224)

Example tests prove the cases someone thought of; a property test states a rule for every input and lets a generator search for the case that breaks it. AEL runs none itself: put the project's own property command under the catalog key `property` and bind an AC to it with `"verify": { "key": "property" }`. When that command fails, `verify` prints the shrunk input under `- counterexample:` (and `counterexample` in `--json`), lifted from the output of fast-check, Hypothesis, proptest, Go fuzzing and similar runners, so the maker gets the input, not only "failed".

```md
- **property**: `npx vitest run tests/slug.property.test.ts`
- **property_checks**: off
```

- JavaScript (fast-check): `fc.assert(fc.property(fc.string(), (s) => /^[a-z0-9-]*$/.test(slugify(s))))`
- Python (Hypothesis): `@given(st.text())` over `def test_round_trip(s): assert decode(encode(s)) == s`
- Rust (proptest): `proptest! { #[test] fn round_trip(s in ".*") { prop_assert_eq!(decode(&encode(&s)), s); } }`
- Go (native fuzzing): `func FuzzParse(f *testing.F) { f.Fuzz(func(t *testing.T, in string) { ... }) }`, run with `go test -fuzz=FuzzParse -fuzztime=30s`

`property_checks` (default `off`) can be `T0`, `T1` or `T2`. When a Run's tier is at or above it, `goal draft` refuses a Goal with no AC bound to `property` or `fuzz` (`GOAL_PROPERTY_MISSING`); a Goal with nothing to state for all inputs sets `"propertyWaiver": "<why>"` instead. Left `off`, a T2 `goal draft` only answers `propertyHint`, naming ACs whose wording reads like a parser, serializer, sort or other pure function.

## 9. Reviewer Inputs Are Logged (C-16)

"Model-visible means logged": `review-pack` writes `runs/<id>/review-inputs.json` with the sha256 of the review pack, the gated diff, and the Devil's Advocate prompt body. `review ingest` copies them into `findings.json` (`reviewer.inputs`, `reviewer.promptSha256`). `gate review` fails the ledger binding when any recorded input changed after the reviewer saw it, so a missed defect can always be traced to exactly what the reviewer was shown.

## 9b. Quality Anchors from Git and the Budget Ledger (C-24)

`ael stats` also reports:
- **Revert rate**: git `Revert "<subject>"` commits matched to DELIVERED Runs, by the reverted sha (the receipt's head) or by subject (squash merges keep it). A stable, low revert rate while throughput rises is the signal that quality held.
- **Verification token share**: tokens recorded with `budget record --role reviewer|judge|verification` over all role-labelled tokens (`maker`, `other` are the rest).

`calibrate` treats each detected revert as an outcome (`by: git`) unless one was already recorded by hand.

## 10. Reviewer Calibration (C-13)

Gates prove the change matches the Goal; only reality proves the reviewers were right. After delivery, record problems people found:

```
ael outcome record --run <id> --source mr-comment|revert|bug|incident --location <file[:line]> --summary <text> --by <name> [--evidence <path|url>]
ael calibrate [--json]
```

`calibrate` compares each outcome with that Run's Finding Ledger: `DA_MISS` (no finding on that file), `FALSE_DISMISS` (a finding on that file was marked INVALID or dismissed), `CAUGHT_BUT_SHIPPED` (a VALID finding was accepted as a trade-off). Results are grouped by the reviewer prompt hash (C-16), so after you tighten `agents/shared/devil-advocate.body.md` for a recurring miss you can see whether the next prompt version misses less. Plan for several tuning rounds; record each prompt change in its commit message.

## 11. Promoting Review Feedback to Rules (C-05)

`learn` lists **promotion candidates**: learnings seen in 3 or more Runs. A human turns one into an executable check:

```
ael learn promote L-abc123 --check "! grep -rq \"require('fs')\" src/renderer" --fix "Move file access to src/preload/file-ops.ts and call window.api" --by <name> [--why <text>]
```

Rules live in `.ai-engineering-loop/rules.json` (tracked). Default `verify` runs every rule as an L1 check after the static checks; a violation prints `Rule <id> violated. WHY: ... FIX: ...`. The verification gate refuses a full-scope bundle in which any rule has no passing record (`RULES_MISSING`). The check must exit non-zero on a violation and is run through the shell unless `--no-shell` is given.

**Ratchet rules (C-17).** `--scope diff` judges only what the change adds, so a rule can be promoted on a codebase that still has old violations. Its check receives `AEL_CHANGED_FILES` (one path per line) and `AEL_ADDED_LINES_FILE` (`path:line:text` for every added line, the `grep -n` format), for example `! grep -E "useEffect\(" "$AEL_ADDED_LINES_FILE"` (POSIX shell) or a small Node script for Windows. New occurrences fail with their `file:line`; old ones do not. `doctor --harness` runs each diff rule against every tracked line and reports the remaining legacy backlog, and says when it is clean enough to switch the rule to `--scope repo`.

**Built-in rule kinds (C-20).** The two most common corrections need no hand-written check:
- `--forbid-import "<fromGlob> -> <toGlob>"`: files under `fromGlob` may not import modules under `toGlob`. Relative specifiers are resolved against the importing file (with common extensions); bare names such as `fs` or `react` match as written, so `"src/renderer/** -> fs"` forbids Node's `fs` in the renderer.
- `--forbid-api "<regex>" [--except "<glob>"]`: the API may appear only inside the excepted paths, for example `useEffect` only in `src/framework/**`.

Both are stored with `kind`, always use `scope: "diff"`, and run as `rules check <ruleId>` through the same CLI (so `rules.json` holds no machine-specific path). Violations print as `file:line: <message>` and the rule's FIX.


## 12. Corrections You Keep Repeating (C-44)

`learn` mines Run artifacts. The corrections a human types in agent chats ("jangan pakai X", "why did you … again") never reach it, so the same intervention repeats across sessions. `learn --transcripts` reads them:

```bash
npx ai-engineering-loop learn --transcripts [--since 30d] [--host claude|cursor|codex|all] [--min-sessions 2] [--dry-run] [--json]
```

- **Sources (read-only, local):** Claude Code `~/.claude/projects/<repo-slug>*/*.jsonl` (this repo and its Claude worktrees), Cursor `~/.cursor/projects/<slug>/agent-transcripts/`, Codex `~/.codex/sessions/**` whose `session_meta.cwd` is this repo. A missing host is reported as `not found`; it never fails the command.
- **What counts:** human turns after the first one in a session (the first is the task), not tool results or system text, that correct the agent (`don't`, `never`, `wrong`, `revert`, `why did you`, `how many times`, `jangan`, `kok`, `salah`, `harusnya`, `malah`, `masih … lagi`, `berapa kali`, `gak usah`, …) and have at least 3 content words. A turn up to 600 characters counts whole; a longer one (up to 4000) keeps only its correction sentences of at most 300 characters each; a larger turn is a paste and is skipped.
- **Rule requests:** a turn that asks for a rule ("jadiin rule", "masukin ke rules.json", "biar gak kejadian lagi", "make it a lint rule", "never let this happen again") marks its group `requested`. A request that names no code of its own belongs to the correction just before it in the same session. A requested group is a candidate after one session, because asking is already the human's decision; it is still promoted only with `learn promote … --by <name>`.
- **Intensity (0-3):** one point each for two or more all-caps words outside code, stacked `!!` or `?!`, a frustration word (`astaga`, `capek`, `duh`, `wtf`, `seriously`, …) and a repeat phrase (`berapa kali`, `udah bilang`, `how many times`, `I told you`). It only orders candidates (requested first, then sessions, intensity, occurrences); it never replaces proof: `--prove` must still fail on the commit that introduced the mistake.
- **Grouping:** corrections sharing at least 3 content words (and 60% of the shorter one) form one group. Groups seen in `--min-sessions` sessions (default 2), or requested, become candidates.
- **Saved:** `.ai-engineering-loop/transcript-lessons.json` (mode 0600) holds per candidate an id `L-T<hash>`, session and occurrence counts, hosts, last seen, one example with secrets and home paths redacted (at most 200 characters), and a suggested fix. No other transcript text is stored anywhere.
- **Suggested fix:** a correction that names code (a backticked token or `a.b` call) suggests `learn promote <id> --forbid-api "<token>" --fix … --by …`, plus `--prove <commit>` when `git log -S` finds the commit that introduced it; a test-related one suggests a test; anything else is a judgment call for `lessons.md` or a skill.
- **Promotion** stays human: `learn promote L-T… ...` works like any lesson. `stats` lists the top three repeated corrections.
- **In the session:** when the human is upset by a repeated mistake or asks for a rule, the agent runs `learn --transcripts` (the live session is already in the transcript; a requested correction is listed first), shows the candidate's `try:` command with the human's name in `--by` and their replacement in `--fix`, and runs it only after they say yes. A non-code correction has no command: offer a `lessons.md` line or a test instead.
- **Run lessons too:** `learn` prints the same suggestion for a lesson seen in 3+ Runs: a lesson that names code gets a ready `--forbid-api` command, with `--prove` when git finds the commit; otherwise the `--check "<command>"` template.

## 13. Reusable Feature Drivers (C-43)

L3 evidence used to be a script written during the Run and thrown away. `ael driver scaffold [--feature <id>] [--surface web|api|cli|launch]` builds one per feature-map row instead, once:

- File: `.ai-engineering-loop/drivers/<feature>.mjs` plus `<feature>.md` (what to fill in, which gaps remain).
- Surface: an endpoint row (`POST /api/...`) gets `api`; a repo with Playwright gets `web`; a package with `bin` gets `cli`; otherwise `launch` (start the app and fetch the page, and the README says what runner is missing).
- Parts: **launch** (start command from `verification.md` `dev`/`start` or `package.json`, skipped when `AEL_BASE_URL` points at a running app), **drive** (the user steps), **observe** (status, body, screenshot or output into `runs/<AEL_RUN_ID>/evidence/`).
- `EXPECT` starts as `null`, so an unfilled driver always exits non-zero. Exit 0 means the observed result matched.
- The scaffold fills an empty `Driver` cell with `node .ai-engineering-loop/drivers/<feature>.mjs`; `review-pack` passes it to reviewers.
- Re-running never overwrites an edited driver: the new template lands next to it as `<file>.ael-new`.
- `doctor --harness`: warning `feature-driver` when a `node <file>` Driver points at a missing file; info when an e2e or smoke lane exists and some features have no driver.
