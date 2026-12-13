# Proof ledger, fail-once proof, with/without bench — 2026-12-13

Source: comparison with [100x-engineer-skill](https://github.com/DeadInternetStudios/100x-engineer-skill) (MIT, built from Cursor's pstack). Its loop overlaps AEL's (rewritten brief → build → second-model review → `finish` refuses without evidence). Three of its ideas are worth taking, each one in AEL terms:

1. **Proofs outlive the Run.** 100x keeps `verify/ledger.tsv` in the repo; each row hashes the code it covers, and changing that code makes the row stale. AEL's proof of an AC lives in `runs/<id>/`, which is private and gitignored: the next change can break a proven AC and nothing notices unless the full suite happens to cover it.
2. **A check counts only after it failed once.** 100x's `verify mutate` plants bugs and counts how many the check noticed. AEL's TDD policy says "confirm it fails for the right reason", but nothing records that it did. A test that cannot fail still proves an AC today.
3. **A with/without headline.** 100x's README still has a placeholder for it. AEL's bench scores compliance from Run artifacts, which a host without AEL never writes, so it cannot answer "does AEL make the result better?".

## Fixed decisions

- Evidence over prose. Ledger rows are written and re-synced only by the CLI, only from commands recorded as passing on a gated diff. No command marks a row fresh by hand.
- The ledger is tracked in git (`.ai-engineering-loop/proofs.json`, like `debt.json` and `features.json`). It holds commands, paths and hashes, never command output, so it is safe to commit.
- Hashes are git blob ids computed in Node (`sha1("blob <n>\0" + bytes)`), so they match `git hash-object` and need no git call.
- Mutation testing is built in and small (operator swaps on the changed lines), not a Stryker replacement. A project's own `mutation` key in `verification.md` still works as before.
- Mutants are applied in place and always restored: original bytes are saved under the Run first, and a leftover lock is restored before anything else runs.
- Bench "without AEL" (control) is bench-only and needs no gate switch: it installs nothing in the scenario repo. Outcome is scored by held-out checks the agent never sees. A live with/without number is manual evidence, like any live bench; CI uses the fake host.
- No new runtime dependencies.

## Cards

| ID | Card | Done when |
|---|---|---|
| P-01 | **Proof ledger.** `gate delivery` writes one row per AC proven by an exact command (or a key/layer resolved to the command that passed): run, AC, statement, command, layer, the files it covers with their blob hashes, and whether it ever failed (from P-02). Covered files: the AC's optional `covers` globs, else the non-test files of the gated diff. `ael proofs status [--check] [--json]` recomputes hashes (`fresh`, `stale`, `missing`, plus `never-failed`). `ael proofs cover <path>` names the rows that cover a path or prints `NO RULE`. `ael proofs retire <row> --reason` removes a row and keeps the reason. | Tests: delivery writes rows; editing a covered file makes the row stale; `--check` exits 1 on stale; `cover` prints `NO RULE` for an uncovered path; retire needs a reason; schema in `schemas/proof-ledger.schema.json`. |
| P-02 | **Stale proofs block Judge PASS.** When the gated diff touches a file a ledger row covers, `gate judge` refuses PASS until that row's command passed on this gated diff (`PROOF_STALE`, fix names `verify --run <id> --cmd "<cmd>"` or `proofs retire`). `gate delivery` then re-syncs those rows to the new hashes. `doctor --harness` warns on stale rows. | Gate tests: touching a covered file without re-running its command is refused; re-running it passes and delivery re-hashes; untouched rows unchanged; every new `gateError` has `{ why, fix }`. |
| P-03 | **Fail-once proof: `ael verify mutate --run <id>`.** (a) Revert check: for each AC with a command, restore the changed production files to the base revision and run the command; it must fail. (b) Planted mutants: operator swaps on added lines of changed production files (`===`/`!==`, `<`/`<=`, `&&`/`\|\|`, `+`/`-`, `true`/`false`, `Math.floor`/`Math.ceil`, `0`/`1`), capped by `--max` (default 20), run against the commands covering that file. Writes `runs/<id>/mutation.json` bound to the gated diff hash. `--equivalent <mutantId> --reason` records a surviving mutant as equivalent. Crash-safe restore. | Tests on a temp repo: a real test kills the revert check and mutants; a test that cannot fail is reported (`revert: survived`); files are byte-identical afterwards, also after a simulated crash; diff hash mismatch makes the result stale. |
| P-04 | **Fail-once gate (opt-in).** `- **fail_once**: T2` (or `T1`) in `verification.md` makes `gate judge` refuse PASS at that tier and above until `mutation.json` is current, every AC command failed its revert check (or the AC carries `verify.waiveFailOnce: "<reason>"`), and no mutant survived unless marked equivalent (`FAIL_ONCE_UNPROVEN`, `MUTANT_SURVIVED`). `ael init` writes `fail_once: T2` for new projects; existing projects are unchanged until they add it. Ledger rows record `failedOnce`. | Gate tests for each refusal and for the waiver; init template test; schema allows `waiveFailOnce`. |
| P-05 | **Bench outcome checks and control arm.** Scenario `hiddenChecks: [{ name, command, files }]`: files the agent never sees, written after the host exits, then run; scored as `outcome.hiddenPassed/hiddenTotal`. `ael bench --control` runs the same scenarios with no AEL in the repo (no skill, no shim, no hooks; plain task prompt); compliance metrics are `n/a`, outcome, scope drift (from the git diff), time and tokens are scored. `ael bench headline <withId> <controlId> [--json]` prints the one-line comparison. Hidden checks added to the T1/T2 scenarios. | Fake-host tests: hidden files absent during the host run; control repo has no `.claude/skills` or shim; headline numbers computed from both result files; schema updated. |
| P-06 | **Docs.** `core/proof-ledger.md` (served by `ael docs proof-ledger`) for P-01..P-04; `core/bench.md` for P-05; one routing line in the skill only if `measure` has headroom; README; CHANGELOG. | `check:skills`, `measure`, `audit:package` pass. |

## Order

P-01 → P-02 → P-03 → P-04 in one change (they share the ledger and `mutation.json`), P-05 separately, P-06 alongside each.

## Out of scope

- A model checker of our own (100x builds one). AEL's `formal` verify key stays the path for exhaustive proofs. Lean 4 work stays on its research branch and is not part of these cards.
- Mutating whole files or untouched code. Only changed lines, so the cost stays per change.
- Publishing a live headline number in the README before an owner-run live bench.
