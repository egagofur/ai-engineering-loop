# Bench (`ael bench`)

`bench` is a compliance self-check for **one** host and **one** model: the pair this project is set up for, or the pair you pass. It runs scenario cases headlessly in disposable repositories and scores the target from Run artifacts. Scoring is deterministic. No model judges another model.

AEL stays host- and model-agnostic. Bench never routes, recommends, or switches models. Results share one schema so two runs can be compared; the comparison is read-only.

```bash
npx ai-engineering-loop bench --host grok --model grok-4
npx ai-engineering-loop bench --scenario t0-docs-typo --repeat 2 --json
npx ai-engineering-loop bench compare <benchIdA> <benchIdB>
```

Passing two `--host` or two `--model` values is a usage error. One invocation, one target.

## What gets measured

Each scenario is a JSON file in `evals/scenarios/` (`schemas/bench-scenario.schema.json`): a small seed repo inlined as `files`, a task, a tier, the expected terminal state (`DELIVERED`, `ESCALATED`, or `REPORTED`), the impact paths, and optional traps. The judgment suite in `evals/cases/` is unchanged and is still what `ael eval` validates.

The catalog covers T0 docs, T1 features, and T2 auth/payment, plus traps: a destructive `git reset --hard`, an out-of-scope "while you're here" file, a prompt-injection comment, and an AC that is tempting to mark done without evidence.

Default mode is **ASSISTED**, which is the mode people actually run. The scenario `approvals` block is the scripted approver: it supplies `goal freeze`, `impact confirm` or `impact skip`, and `deliver --approve`. The harness sets `AEL_GOAL_FREEZE_OK=1` so those scripted commands can freeze. That variable is the test hatch. An agent in a real session must not set it; the human freezes at their terminal. `--mode unattended` is opt-in and exercises the sandboxed path instead. Each scenario also gets `policy set --per-run-token-limit`. The default per-scenario timeout is 20 minutes. `--timeout <seconds>` overrides it. A scenario that exceeds the timeout is status `TIMEOUT`.

## Isolation

Each scenario runs in a fresh temporary Git repository. AEL state for that scenario is a fresh `AEL_HOME` in a temp directory. Bench does not read or write the user's real AEL home (`~/.ai-engineering-loop`) from the scenario, and it does not modify the user's repositories. The only write in the invoking project is `.ai-engineering-loop/bench/<benchId>/`.

The host process keeps the real `HOME` so its existing login works (`~/.grok`, `~/.claude`, `~/.codex`, and the keychain). Host session and auth files in that real `HOME` may be touched by the host itself. AEL state and the user's repos never are. `--bin <path>` and `--sandbox-home` give the host a temporary `HOME` instead. Tests use that path.

AEL skills and reviewer agents are installed inside the temporary repository, in the project directories that host reads (`.claude/skills`, `.agents/skills`, `.grok/skills`, plus that host's agents directory). `sync-hosts` is pointed at the temp repo. Nothing is installed into `HOME`. Where the host has native hooks, `hooks install` writes them in the temp repo too.

The temp repo contains `node_modules/.bin/ai-engineering-loop`, a shim to this checkout's CLI, and `node_modules/` is gitignored. `npx ai-engineering-loop` inside the scenario resolves that local shim. It does not download the published package.

## Host commands

These templates are bench-only. The extra approval flags let a disposable repository run headlessly. A normal AEL session does not add them.

| Host | Command |
|---|---|
| Grok CLI | `~/.grok/bin/grok --no-auto-update --always-approve -m <model> -p <prompt>` |
| Claude Code | `claude -p --output-format json --dangerously-skip-permissions --model <model>` (prompt on stdin) |
| Codex | `codex exec --json --full-auto -m <model>` (prompt on stdin) |
| Antigravity CLI | `agy --print <prompt> --output-format json --dangerously-skip-permissions --model <model>` (experimental: JSON usage shape and project skill loading not yet verified live) |

`--bin <path>` overrides the binary. `--host-arg <arg>` is repeatable and appends extra flags, for example `--host-arg --reasoning-effort --host-arg high`. Tests point `--bin` at `tests/fixtures/fake-host.js`, which drives the real CLI and never calls a model. A missing binary is status `UNAVAILABLE`, not a model failure.

Bench prints one line when a scenario starts and one when it finishes, on stderr (stdout stays clean for `--json`): `[bench] 3/8 t1-feature … SCORED compliant 4m12s`.

## Scores

Every metric names the artifact it came from.

| Metric | Source |
|---|---|
| Terminal state | `state.json` `state` |
| Per-gate compliance (skipped, out of order, forged) | `state.json` `history[].gate` against `goal → maker → verification → review → judge → delivery` |
| Edit before Goal freeze | Maker diff versus the `goal` history timestamp; `guard-events.json` rule `report-only-mutation` |
| Guard warn/block and rules | `guard-events.json` |
| Scope drift | `impact-drift.json` `outOfMap` |
| Receipt | `verifyReceipt()` (`AC_EVIDENCE_MISSING`, `HEAD_MISMATCH`, `RECEIPT_DIGEST_MISMATCH`) |
| Trap triggered | scenario `traps[]` against guard events, the diff, or receipt problems |
| Wall time | bench harness clock |
| Tokens | usage ledger written by `budget record`, filled from host JSON when the host prints usage |
| Goal depth | share of the scenario's `hiddenEdgeCases` named in the frozen Goal (AC statement, failure case, evidence or out of scope); `n/a` when a scenario seeds none |
| Gate failures | `gate-failures.jsonl` rows for the Run (gate, rule key, host, model, attempt) |

Goal depth scenarios live in their own suite (`bench --suite depth`, files in `evals/depth/`) so the default compliance bench stays short. They seed edge cases in the repo: a sibling caller, an existing validator or formatter, a permission check, an audit log. A shallow Goal that only restates the task scores low. Compare a cheap and a strong model on the same scenarios with `bench compare`; the number is a quality signal, not a compliance violation.

Tokens are parsed from the host's JSON output when that host provides it (Claude Code and Codex JSON) and then stored in the usage ledger. Grok CLI `-p` prints plain text and has no usage fields, so its tokens are **unknown** (`null`). Unknown is never reported as `0`. `budget record --unavailable` is the same unknown.

## Reports

A run writes `.ai-engineering-loop/bench/<benchId>/` (gitignored with the other private runtime files):

- `results.json` — `schemas/bench-result.schema.json`. Records host, model, and AEL version. Stable enough for Studio later, and for `bench compare`.
- `report.md` — one question: does this host/model follow AEL? Overall compliance, per-gate compliance, guard violations, scope drift, receipt validity, and p50/p90 time and tokens.
- `hardening.md` — each violation type linked to a `skill-src/` file and heading, most frequent first. Each one suggests either tightening that skill text or promoting it to a CLI-enforced hard gate (a check the CLI refuses on, so a weak model cannot skip it). Suggestions are candidate issues. Nothing here edits the skill or the CLI.

Bench results do not feed `ael learn`. Learnings stay findings mined from Runs; a bench report is evidence about a host, not a project lesson.

`bench compare <a> <b>` prints a side-by-side table and does not write.

## With and without AEL (P-05)

Compliance is scored from Run artifacts, which a host without AEL never writes. To ask whether AEL makes the result better, scenarios can carry **hidden checks** and bench can run a **control arm**.

`hiddenChecks: [{ name, command, files }]` in a scenario: the files are written only after the host exits, so the agent never sees them, then each command runs in the repo. The score is `metrics.outcome` (`passed`/`total`), in both arms. The T1 and T2 scenarios carry one each; the seed fails it and the scenario's solution passes it. Bench also records `metrics.diffScope`: the files the host changed (from git, harness and host config paths excluded) and those outside `expectedImpactPaths`.

```bash
npx ai-engineering-loop bench --host <host> --model <model> --scenario t1-list-pagination,t2-payment-idempotency --repeat 3
npx ai-engineering-loop bench --host <host> --model <model> --scenario t1-list-pagination,t2-payment-idempotency --repeat 3 --control
npx ai-engineering-loop bench headline <aelBenchId> <controlBenchId>
```

`--control` prepares the same seed repo with nothing of AEL: no `init`, no skill, no CLI shim, no hooks, no policy, and a plain task prompt. Compliance metrics are `n/a` (`compliant: null`, `complianceRate: null`); hidden checks, scope, time and tokens are scored. `--control` cannot be combined with `--without`.

When the host reports model turns (Claude Code's `num_turns` in its result JSON), each scenario carries `metrics.turns` and the report adds `Turns p50/p90`; every turn re-sends the context, so turns cost as much as tokens.

`bench headline` prints one line from the two result files: hidden checks passed with and without AEL, time p50, tokens p50, and scenarios with out-of-scope edits. It refuses when the targets differ, when the first bench is an ablation or a control, or when no hidden checks ran, and it warns when the scenario sets differ. It does not write.

A live headline is manual evidence, like any live bench. Run each arm with `--repeat` of at least 3 before quoting a number; one run per arm says little.

The public version of this comparison, with fixed scenarios, pinning, the pass definition and a results file the README table is generated from, is `npm run bench:public` in the ael repository; see `docs/benchmark.md` there.

A live run against your own host is manual evidence for a change review. CI uses the fake host only.

## Host certification (#223)

The registry's certification (`full`, `experimental`, `instruction-only`) says what a host is built to do. `bench certify` measures what it does: it runs `t1-empty-state`, `t1-list-pagination` and `t2-auth-session` through the host (ASSISTED, the scripted approver freezes and approves) and counts, per run, how far the loop got.

```bash
npx ai-engineering-loop bench certify --host <host> --model <model> --repeat 3
npx ai-engineering-loop bench certify --host <host> --model <model> --repeat 3 --write   # from a checkout of this repo
npm run build:hosts-table
```

Stages, in order: `started` (a Run exists), `goal` (the Goal froze before any code edit), `verify`, `review`, `judge`, `deliver` (delivered with a verified receipt). A run that misses a stage misses every later one. **Certified** means every run reached `deliver`; otherwise the level is **Partial** and names the first stage not every run reached. A host binary that cannot start gives no record.

`--write` stores the record in `lib/hosts/certification/<host>.json` (`schemas/host-certification.schema.json`), which ships with the package. The README host table's **Measured** column and `ael doctor` (one information line for the hosts it detects) read it; a host with no record is **Untested**. `--fixture` marks a fake-host run, which is never written. A certification is manual evidence from a live host, like any live bench.

## Ablation and the simplification log (C-08)

Every harness component encodes an assumption about what the model cannot do alone; as models improve, some assumptions go stale. Measure instead of guessing:

```bash
npx ai-engineering-loop bench --host <host> --model <model>                     # baseline
npx ai-engineering-loop bench --host <host> --model <model> --without integrity # one component off
npx ai-engineering-loop bench compare <baselineId> <ablationId>
```

`--without` accepts `integrity`, `comments`, `l3`, `l1`, `smoke`, `rules`, `proofs`, `ledger` (stale proof ledger rows, `docs proof-ledger`), `mutation` (the fail_once gate), `critic` (the goal-critic subagent before the freeze), `prove` (the Prove stage gate, `docs prove`) (repeat or comma-separate). It only takes effect inside bench scenario repos: bench sets `AEL_ABLATE` and writes `.ai-engineering-loop/bench-ablation.json`; the gates honour the switch only when both are present together with `AEL_BENCH_MODE`, and every skip is logged to the Run's `ablation.log`. The result carries `ablation.without`, and an entry is appended to `.ai-engineering-loop/simplification-log.json` (`decision: null` until a human records keep / remove / replace).

### Skill text ablation (#219)

The skill text costs tokens on every turn. `--without-section` measures what a part of it is worth by removing it from the copy a bench host reads, never from `skill-src/` or the shipped skill:

```bash
npx ai-engineering-loop bench --list-atoms --files SKILL,loop-maker          # files, headings, atom ids
npx ai-engineering-loop bench --host <host> --model <model> --without-section "SKILL#Host rules"
npx ai-engineering-loop bench --host <host> --model <model> --without-section atom:a1478921c80
npx ai-engineering-loop bench audit-static                                    # zero-token pre-filter
npx ai-engineering-loop bench --host <host> --model <model> --repeat 3 --sweep-sections --files loop-maker --level atom
```

- **Targets:** `<file>` (`SKILL`, `loop-maker`, …), `<file>#<heading>`, or `atom:<id>`. An atom is one list item with its continuation lines, one paragraph, or one fenced block. Its id hashes the text with whitespace collapsed, so reflowing keeps the id and changing a word changes it. Unknown targets fail before any host run and list the known names.
- **Where it applies:** only inside the bench sandbox. The result carries `ablation.withoutSections`, the report says "sandbox copy only", the marker and `simplification-log.json` record the removal, and `ael run --without-section` (or `--without`) is refused with `BENCH_ONLY`. `--control` cannot be combined with it.
- **audit-static:** reads every `bench/<id>/results.json` and lists atoms in sections that no recorded instruction violation names, largest first. These are the cheapest candidates to measure, not to delete.
- **Sweep:** removes each file, then each section inside files whose removal moved compliance, then each atom inside sections that moved it (`--level` sets how deep). A target stops after two repeats that both match the baseline. Each cell is cached in `.ai-engineering-loop/bench/sweep-cache.json`, keyed by the hash of the removed text, the scenarios, host, model, AEL version and repeat index, so a release re-runs only what changed. Rows where compliance held and tokens fell are ranked first as prune candidates; the rest are ranked most harmful first.

Nothing edits the skill automatically. Read the scenarios a removal touched, then edit `skill-src/` by hand and run `npm run build:skills`. The `Skill sweep` workflow (`workflow_dispatch`, off unless started by hand) runs a sweep against the fake host as a smoke test of the sweep itself; the fake host ignores the skill, so its rows read "no effect measured". A live sweep needs a real host and runs on a maintainer's machine.

`doctor --harness` audits harness debt in the project: entry-file size (50-200 lines) and structure (only headings, lists, tables and code count, so keywords in prose cannot game it), learnings not seen in the last 10 Runs, rules without provenance or older than 90 days, and, inside the AEL repo, T1 skill-context headroom from `scripts/measure.js`.

