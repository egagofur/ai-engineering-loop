# Proof ledger and fail-once proof

A proven acceptance criterion should stay proven after its Run ends, and a check should count only once it has been seen to fail. Three pieces do this: the proof ledger, the stale-proof gate, and `verify mutate`.

## Proof ledger (`.ai-engineering-loop/proofs.json`)

`gate delivery` writes one row per AC proven by a command that passed on the gated diff (an exact `verify.command`, or the command that satisfied its `verify.key` or `verify.layer`). A row holds:

| Field | Meaning |
|---|---|
| `id` | `<runId>:<AC-n>` |
| `command` | the exact command that proved it |
| `covers` | the files the proof covers, each with its git blob hash (same value as `git hash-object`) |
| `failedOnce` | `yes` (the command failed with the change reverted), `no` (it still passed), `waived`, or `unknown` (no `verify mutate` result) |
| `syncedRunId` | the last Run that re-proved it |

Covered files are the AC's `covers` globs when the Goal sets them, else the non-test files of the gated diff. Test files, fixtures and `.ai-engineering-loop/` are never covered code.

The file is tracked in git: `ael init` writes `.ai-engineering-loop/*` and `!.ai-engineering-loop/proofs.json` to the project `.gitignore`, so the rest of the folder (including `debt.json` and `features.json`) stays private while teammates and CI see the proofs. A directory ignore (`.ai-engineering-loop/`) hides the file, because git cannot re-include a file inside an ignored folder; `ael doctor` warns about it and `ael proofs track` rewrites that line in place. It holds commands, paths and hashes, never command output. Only the CLI writes rows; no command marks a row fresh by hand.

When `gate delivery` cannot write a ledger (`proofs.json`, `features.json`, `debt.json`), the Run is still delivered, but the failure is kept in the Run history as `ledgerWarnings` and printed (`! Ledger: ...`, and `ledgerWarnings` in `deliver --json`).

```bash
npx ai-engineering-loop proofs status            # fresh | stale | missing, and rows never seen failing
npx ai-engineering-loop proofs status --check    # exit 1 when a row is stale or missing (CI)
npx ai-engineering-loop proofs cover src/split.js   # the proofs that guard a file, or NO RULE
npx ai-engineering-loop proofs retire <row> --reason "<why the behaviour is gone>"
npx ai-engineering-loop proofs track            # let git track proofs.json when .gitignore hides the whole folder
```

`NO RULE` means no delivered proof covers that file: a change there should state its AC and prove it with a command.

## Stale proofs block the gate

When a Run's gated diff touches a file an earlier row covers, that row's command must pass on this diff:

- Default `verify` (no `--cmd`) adds the touched rows' commands to the plan.
- `gate verification` refuses with `PROOF_STALE` until each touched row's command passed. The fix names `verify --run <id>` or the exact `--cmd`.
- `gate judge` repeats the check as a backstop (a row that arrived after verification, for example from a merge). Its fix is `run --reopen`, because verification evidence is already gated.
- `gate delivery` re-hashes the touched rows and records the Run in `syncedRunId`.

If the old behaviour is meant to go away, retire the row with a reason. The reason stays in `proofs.json` under `retired`.

## Fail-once proof (`verify mutate`)

```bash
npx ai-engineering-loop verify mutate --run <id> [--max 20] [--timeout-ms <n>] [--json]
npx ai-engineering-loop verify mutate --run <id> --equivalent <mutantId> --reason "<why no behaviour changes>"
```

After the ACs are proven on the gated diff:

1. **Baseline.** Each AC command must pass on the gated code first.
2. **Revert check.** The changed production files are restored to the Run's base revision (new files are removed) and each AC command runs. It must fail. A command that still passes cannot tell the old code from the new.
3. **Planted mutants.** Small operator swaps on the lines the change added (`===`/`!==`, `<`/`<=`, `&&`/`||`, `+`/`-`, `*`/`/`, `true`/`false`, `Math.floor`/`Math.ceil`, `0`/`1`), never inside strings or comments, spread round-robin over the changed lines and capped by `--max`. Each mutant runs against the commands whose AC covers that file; a failing (or timed-out) command catches it.

Files are changed in place and always restored. Original bytes are saved under `RUN_DIR/mutation-backup/` first; a lock left by a crash or Ctrl-C is restored before the next `verify mutate` does anything. The result is `RUN_DIR/mutation.json`, bound to the gated diff hash: a new diff needs a new run.

A surviving mutant that cannot change behaviour can be recorded as equivalent with a reason. A reviewer can see each reason in `mutation.json`.

This is a small built-in mutator for the changed lines, not a replacement for Stryker, mutmut, PIT or cargo-mutants. A project's own `mutation` key in `verification.md` still runs as a verification command.

## The fail_once gate

```markdown
- **fail_once**: T2
```

In `.ai-engineering-loop/verification.md`, `fail_once` names the lowest tier the gate applies to (`T0`, `T1`, `T2`, or `off`). New projects get `T2` from `ael init`; existing projects are unchanged until they add the line. At that tier and above, `gate judge` refuses PASS until:

- `mutation.json` exists for the gated diff (`FAIL_ONCE_UNPROVEN`);
- every AC has a proof binding (`verify.command`, `verify.key` or `verify.layer`) whose check passed on the gated diff (`FAIL_ONCE_UNBOUND`);
- every AC command failed its revert check (`FAIL_ONCE_UNPROVEN`), unless the AC carries `verify.waiveFailOnce: "<reason>"` (a behaviour-preserving refactor). `verify mutate` skips the revert run for a command whose ACs all waive it;
- no planted mutant survived, unless it is recorded as equivalent (`MUTANT_SURVIVED`).

A frozen Goal cannot gain a binding, so `goal draft` checks it first: at the `fail_once` tier it refuses an AC with no binding and no waiver (`GOAL_PROOF_UNBOUND`). Planted mutants are tried against the fastest covering command first.

`ael step` names `verify mutate` while the result is missing. `ael docs fail-once` (or `mutate`) opens this page. Bench ablation can switch the gates off inside bench repos only: `bench --without ledger` and `bench --without mutation` (see `docs bench`).
