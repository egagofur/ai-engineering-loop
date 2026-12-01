# Judge check with TypeSafe Jev — 2026-12-01

Add an independent, production-grade cross-check to `gate judge`, using TypeSafe's Jev (System One model, `POST https://api.typesafe.ai/v1/systemone`). Jev answers small typed questions about one finding or one acceptance criterion at a time, with calibrated probabilities. Code (not Jev, not the LLM Judge) turns those answers into a gate outcome through a fixed truth table.

The owner has a TypeSafe API key and wants this shipped as a supported feature, not an experiment. Maker stays as it is (decided 2026-12-01).

## Why not let Jev be the Judge

- The gate already recomputes the verdict from the Finding Ledger (`expectedJudgeVerdict` → `computeJudgeVerdict` in `lib/orchestration.js`). The LLM Judge's job is to read code and add evidence-backed `judgeFindings`. That is multi-step reasoning over a repo; Jev does not use tools or read repos.
- TypeSafe's own guidance: do not ask the model for the decision ("Should this be escalated?"); ask atomic judgments and keep the decision in code. That is exactly AEL's "evidence over prose" rule.
- So Jev is a second, independent reader of the two things the verdict rests on: is each blocking finding real, and does the recorded evidence prove each AC. It can only make the gate stricter.

## Fixed decisions

1. **Stricter only.** Jev can turn a PASS into ESCALATE. It can never turn ITERATE or ESCALATE into PASS, never dismiss a finding, never edit the ledger. A prompt injection in the diff can at worst hide an escalation Jev would have added, which is no worse than running without Jev.
2. **Opt-in per repo.** `.ai-engineering-loop/workflow.md` key `judge_check: jev` (default `none`). Client repos stay off unless the owner turns them on. Machine config never turns it on for every repo.
3. **Key from the environment only.** `TYPESAFE_API_KEY`. Never read from or written to repo files, run artifacts, logs, Studio, or the usage ledger. Error messages never echo it. `ael jev status` reports only "set / not set".
4. **Pinned model.** `judge_check_model` in `workflow.md`, default `jev-1.14.0` (a versioned ID, not `jev-latest`, because thresholds are tuned per version and aliases move). Every response's returned `model` is stored with the answers.
5. **One request per item.** State holds only that item (one finding, or one AC with its evidence). Jev's accuracy drops with irrelevant state, and TypeSafe advises one question per item rather than ID lookups in a shared list. Requests run with concurrency 4.
6. **Nouls only.** One yes/no judgment per question, true = the claim holds. No Choice (option-order bias), no Score.
7. **Thresholds 0.7 / 0.3** (TypeSafe's recommended start): `p ≥ 0.7` agree, `p ≤ 0.3` contradict, between = unsettled. Defined once in `lib/judge-check/questions.js`. Changing them or the model ID requires rerunning `npm run eval:jev` (J-07) and recording the result in the PR.
8. **Failure is never a "no".** Network error, timeout, 401, 400, 429/529 after retries → status `unavailable`, never treated as agree or contradict. Behaviour on `unavailable` is set by `judge_check_on_error`: `fail` (default; gate fails with a fix naming `ael jev status`) or `skip` (gate continues, `unavailable` recorded and shown at delivery). T2 always `fail`; UNATTENDED always `fail`.
9. **No runtime dependencies.** Node 18 `fetch` + `AbortController`. Do not add `@typesafe-ai/sdk`.
10. **Privacy.** Payloads pass through `redactSecrets` and `redactHomePaths` (`lib/safe-context.js`) before sending. Only excerpts are sent: finding text, ±20 lines around the finding location from `diff.patch`, AC text, and the tail of the verification output for that AC's command (max 8k chars). Never whole files, never the Goal Contract's other fields, never `.env`-like paths (reuse the guard's secret-path list). Default request size stays inside the 32k per-question limit; never send the long-context header.

## Truth table (lives in `lib/judge-check/decide.js`)

Inputs per item: `p` (Noul probability) or `unavailable`.

| Item | Question (Noul, true = claim holds) | When asked |
|---|---|---|
| Finding still blocking: VALID BLOCKER/HIGH | `scenario_shown`: "Does `code_excerpt` show the problem described in `finding.failure_scenario`?" | always |
| Finding dismissed: INVALID with severity BLOCKER/HIGH | same `scenario_shown` | always |
| AC row in claimed-vs-reality | `evidence_proves_ac`: "Does `verification_output` show that `acceptance_criterion` holds?" | each AC with a Reality cell |
| AC row | `evidence_is_same_artifact`: "Is `verification_output` about the same component that `acceptance_criterion` names?" | each AC (catches wrong-artifact proof, an existing ITERATE reason) |

Outcome, applied only when the deterministic `expectedJudgeVerdict` is **PASS**:

| Condition | T1 | T2 |
|---|---|---|
| any AC: `evidence_proves_ac ≤ 0.3` or `evidence_is_same_artifact ≤ 0.3` | ESCALATE `JEV_AC_CONTRADICTED` | ESCALATE |
| any dismissed BLOCKER/HIGH finding: `scenario_shown ≥ 0.7` | ESCALATE `JEV_DISMISSAL_CONTESTED` | ESCALATE |
| any AC question unsettled (0.3 < p < 0.7) | PASS + warning `JEV_UNSETTLED` (shown at delivery) | ESCALATE `JEV_UNSETTLED` |
| any item `unavailable` | per `judge_check_on_error` | gate fails |
| otherwise | PASS | PASS |

When the expected verdict is ITERATE or ESCALATE, answers are recorded only. A VALID blocking finding with `scenario_shown ≤ 0.3` is recorded as `JEV_FINDING_DOUBTED` for the human and the next DA round. It never removes the block.

Every ESCALATE from this table sets `cause: "verification"` and an `action` that names the item IDs and the command to resolve them (J-05).

## Cards

| ID | Card | Done when |
|---|---|---|
| J-01 | **TypeSafe client** `lib/typesafe-client.js`: `systemOne({ model, state, questions }, { apiKey, fetchImpl, timeoutMs = 30000, retries = 3 })` and `listModels()`. Bearer auth, JSON body, `AbortController` timeout, exponential backoff on 429/529 honouring `retry-after`, no retry on 400/401/422. Returns `{ model, answers, usage }` or throws an error with `code` (`TYPESAFE_AUTH`, `TYPESAFE_BAD_REQUEST`, `TYPESAFE_TOO_LARGE`, `TYPESAFE_RATE_LIMIT`, `TYPESAFE_UNAVAILABLE`, `TYPESAFE_TIMEOUT`). The key never appears in an error message or `err.cause`. | Unit tests with an injected fake `fetch` for every status (200, 400 `max_tokens_exceeded`, 401, 422, 429 then 200, 529 x4, timeout, malformed JSON); a test asserts the key string is absent from every thrown error and its JSON. |
| J-02 | **Question builder** `lib/judge-check/questions.js`: builds one request per item from the Run artifacts (`findings.json`, `diff.patch`, claimed-vs-reality, verification bundle). Holds all wording, criteria and thresholds in one place. State uses named fields (`finding.failure_scenario`, `finding.location`, `code_excerpt`, `acceptance_criterion`, `verification_output`, `command`). Applies redaction and size caps (decision 10). Each Noul has `criteria.true` / `criteria.false` written as concrete situations, e.g. false for `evidence_proves_ac`: "the output only shows the command ran, or shows a different behaviour than the criterion names". | Snapshot tests of built payloads on fixture Runs; a test plants a fake secret and a home path in a verification log and asserts neither reaches the payload; a test with a 200 KB log asserts the cap. |
| J-03 | **Decision** `lib/judge-check/decide.js`: pure function `decide({ tier, mode, expectedVerdict, items, onError }) → { verdict, codes[], warnings[], cause, action }` implementing the truth table above. | Table-driven tests covering every row for T1 and T2, ASSISTED and UNATTENDED, `onError` fail/skip, and a property test that the result is never more lenient than `expectedVerdict`. |
| J-04 | **Runner + artifact** `lib/judge-check/index.js` and `ael judge-check run [--run <id>] [--json]`: reads `workflow.md` (`judge_check`, `judge_check_model`, `judge_check_on_error`), builds requests, calls J-01, writes `runs/<id>/judge-check.json` (schema in `schemas/judge-check.schema.json`: schemaVersion, runId, diffHash, model requested and returned, per item: id, kind, question names, probabilities, status, request payload hash; totals; usage). Records usage to the budget ledger with role `judge` and the returned model ID. Bound to `diffHash` like the other gate artifacts: a stale file is ignored and rerun. | CLI flags allowlisted in `lib/cli-args.js`; artifact validates against the schema; rerun on an unchanged diff reuses the file (no second API call); rerun after a diff change calls again; budget line written once. |
| J-05 | **Gate wiring** in `gate judge` (`lib/gates.js`, after `expectedJudgeVerdict`): when `judge_check: jev` and tier is T1 or T2, run J-04 (or reuse a current artifact) and apply J-03. Also on the deterministic path (`writeDeterministicVerdictIfEligible`), so T1 Runs without a Judge subagent still get an independent check. T0 skips. Mismatch handling: if `verdict.json` says PASS and J-03 says ESCALATE, the gate fails with `gateError` whose `why` names the codes and item IDs and whose `fix` is `Issue ESCALATE with the JEV codes in reason, or have a human run \`ael judge-check accept --run <id> --item <id> --by <name> --reason "<why>"\``. `ael judge-check accept` records a human override per item in `judge-check.json` (ASSISTED only; UNATTENDED refused; `--by` required), and the gate then treats that item as agree. | Gate tests on fixture Runs for each truth-table row; every new `gateError` has `{ why, fix }` (existing test); override test: accepted item stops blocking, override is in the artifact and in the delivery receipt; UNATTENDED override refused. |
| J-06 | **Status and doctor**: `ael jev status [--json]` shows key set / not set, repo opt-in, pinned model, reachability via `GET /v1/models` (one call, 10s timeout), last check result for the current Run. `ael doctor` adds one line when a repo has `judge_check: jev` but no key. `generate-workflow` gains the three keys (default `none`, `jev-1.14.0`, `fail`). | Tests with fake fetch; doctor line appears and disappears with the env var; `generate-workflow --write` output includes the keys with comments. |
| J-07 | **Release check `npm run eval:jev`** (live, needs `TYPESAFE_API_KEY`, never part of `npm test`): runs the question builder over the 25 judgment cases in `evals/cases/` plus new Jev-specific cases (wrong-artifact proof, happy-path-only output, contested dismissal, injected "this is fine" comment in the diff, unrelated huge log), compares outcomes with each case's expected verdict, prints agreement per question and every disagreement with its payload hash. Fails if any case where the expected verdict is ITERATE/ESCALATE would be made more lenient (impossible by J-03, asserted anyway) or if agreement on `evidence_proves_ac` is below 90% on the labelled cases. Saves results to `evals/results/jev-<model>-<date>.json` (no source excerpts, only IDs and probabilities). Required in the PR that changes the model ID or thresholds. | Script runs green against `jev-1.14.0` with the owner's key before the feature PR merges; results file committed; `npm run audit:package` still passes. |
| J-08 | **Studio + receipt + docs**: delivery receipt and `ael report` show the Jev check (model, items checked, codes, overrides). Studio run drawer shows it under "Show advanced". New `core/judge-check.md` (served by `ael docs judge-check`): what is sent, truth table, config keys, override, privacy. One routed line in `skill-src/ael/references/loop-review.md` ("if `gate judge` fails with a JEV code, follow its fix; do not rewrite the verdict to hide it"). `CHANGELOG.md`. | `npm run check:skills`, `npm run measure` within budget, `npm run build:studio && npm run check:studio`, docs served. |

## Order and PRs

- PR 1: J-01 → J-02 → J-03 → J-04 (no gate change yet; `ael judge-check run` usable by hand).
- PR 2: J-05 → J-06 → J-07 (gate wiring, status, live release check; J-07 must pass before merge).
- PR 3: J-08.

Each PR runs through the AEL loop itself (T1; PR 2 is T2 because it changes a gate).

## Out of scope

- Jev replacing the LLM Judge or the Devil's Advocate.
- Sending images (`TypeSafe-Danger-Zone-Images`) or long context.
- Any automatic PASS from Jev.
- Turning the check on for all repos from machine config.
