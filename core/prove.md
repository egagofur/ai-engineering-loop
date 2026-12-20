# Prove: formal verification as a gate

Tests sample behaviour; a model checker or a proof covers every state or input it is given. Prove is the stage between Verify and Review that lets an acceptance criterion rest on a formal model, with the same rule as the rest of AEL: a gate decides from recorded evidence, never from a claim. A checker that exits 0 is not enough.

```
Goal (properties frozen) -> Maker -> Verify -> Prove -> Review -> Judge -> Deliver
```

## What it closes

The older `formal` key (layer `LF`, see `docs formal-statechart`) still works, but it proves an AC with an exit code only, so `ael prove status` lists such ACs as **LF unaudited**. Prove adds what an exit code cannot show:

| Gap | Check |
|---|---|
| The model no longer matches the code | `sync`: the adapter compares the model's `Source read at <commit>` header with git history; the proof row also hashes the model, so a later change to code or model makes it stale |
| A property holds because its hypotheses are impossible | `vacuity`: a witness (Lean), a reachable boundary state (TLA+ `reach`), a reachable cover (Kani) |
| A property was weakened during the Run | the model's property files are sealed with the Goal (`CONTRACT_CHANGED`), and the adapter's `baseline` check compares against the pre-edit record |
| A property cannot fail | `mutations`: each property must catch a planted bug in the model; `replay`: past bug-fix commits replayed as mutations |
| The model was written from the wrong reading of the callers | `contract`: input and output examples from callers and tests, rerun on the implementation |
| The code does not follow the model | `trace`: recorded runs checked against the model, or model traces replayed into the code (Quint model-based testing for TypeScript) |
| Nobody knows how far the model is from the code | the Approximations ledger: each modelled construct is `exact`, `over`, `under` or `divergent`, with a `path:line` that ael checks exists |

## Bind a model in the Goal

```json
{
  "id": "AC-2",
  "statement": "A refund never leaves an order both paid and refunded",
  "evidenceRequired": "TLC checks NoDoubleRefund on every state of the model",
  "failureCases": ["two refund requests race"],
  "verify": {
    "formal": {
      "engine": "tla",
      "model": "formal/Refund.tla",
      "properties": ["NoDoubleRefund", "RefundEventuallySettles"],
      "reach": ["BothRequested"]
    }
  }
}
```

- `engine`: `tla`, `quint`, `lean`, `kani`, `dafny`, `lemmascript`, `rattle` or `external`.
- `model`: the model file (for Kani, the Rust file that holds the harnesses).
- `properties`: frozen with the Goal. Each must be reported as `pass`; a missing or renamed one fails (`FORMAL_PROPERTY`).
- `reach` (optional): boundary states, passed to the adapter as `{reach}`.
- `sealed` (optional): more property files to seal at freeze. The defaults are `<model>.cfg` and `<model>.matrix` for `tla`, `<model>.matrix` for `quint`, `<model>.statements` for `lean`, when they exist at freeze.

`verify.formal` is a binding for `ac_binding` and `fail_once`. A formal AC has no shell command to revert-check; its properties are mutation-tested by the adapter instead, so its proof row records `failedOnce: yes` only after a complete result.

## Configure an adapter

AEL ships no formal tool and never loads adapter code. The project names a command in `.ai-engineering-loop/verification.md`:

```
- **prove**: `ael-prove check {model} --engine {engine} --properties {properties} --reach {reach} --json`
- **formal_tier**: T2
```

Placeholders (`{model}`, `{engine}`, `{properties}`, `{reach}`, and `{base}`, the revision the Run started from) are replaced as whole arguments; there is no shell. The command must print one JSON object on stdout (`schemas/prove-result.schema.json`) and exit 0 only when the target is complete, 3 when a required tool is unavailable. Diagnostics go to stderr.

### Built-in adapters: Quint, Dafny, LemmaScript

`ael prove adapter` runs three engines that AEL can drive itself (MIT, no tool bundled; install the tool yourself):

```
- **prove**: `npx ai-engineering-loop prove adapter {engine} {model} --properties {properties} --reach {reach} --base {base}`
```

| Engine | Tool it runs | Properties | vacuity | mutations | sync |
|---|---|---|---|---|---|
| `quint` | `quint verify --backend=tlc` (every reachable state, via TLC); needs Java 21 or newer for Apalache | `val`/`def` invariants, `temporal` properties | each `reach` name must be reached (`--observation`); none given is a failure | `<model>.mutations.json` | `// Source read at:` header |
| `dafny` | `dafny verify --filter-symbol=<property>.` per property | a lemma, method or function whose contract is the property | `--warn-contradictory-assumptions`: a proof from impossible hypotheses fails | `<model>.mutations.json` | `// Source read at:` header |
| `lemmascript` | `lsc check`, then `dafny verify` on the generated `.dfy` | Dafny symbols such as `abs_ensures` | as Dafny | `<file.ts>.mutations.json`, re-translated with `lsc regen` | `lsc check`: the `.dfy` must still be the translation of the TypeScript |

A hand-written model (Quint, Dafny) starts with a header in `//` comments:

```
// Source read at: 3f2a9c1
// Source: src/refund.ts, src/ledger.ts
// Approximations:
// - exact Refund src/refund.ts:12 status copied one to one
// - over amount src/refund.ts:30 JS numbers modelled as unbounded integers
```

`<model>.mutations.json` lists planted bugs, `[{ "name": "off-by-one", "find": "x < 3", "replace": "x <= 3" }]`; each `find` must occur once, and every mutant must make a frozen property fail. `baseline` compares each frozen property's definition (for LemmaScript, every `//@` annotation) with `{base}`: a changed or removed one fails, a new one does not. `--trace-cmd "<command>"` runs a trace check you name (for Quint, a quint-connect test); without it `trace` is `not_required` with that reason. Tools are found on `PATH`, or named with `--quint`, `--dafny`, `--lsc`, `--solver-path` (Z3) or `AEL_QUINT`, `AEL_DAFNY`, `AEL_LSC`, `AEL_DAFNY_SOLVER`. Every tool call runs in a temporary copy of the target's folder, so the repository is not written (Quint's `_apalache-out/`, LemmaScript's `.dfy.gen`). A missing tool makes the target `unavailable` (exit 3), and so does a Java too old for Quint's Apalache: the reason names the Java version found and the one needed. On macOS with Homebrew, `export JAVA_HOME="$(brew --prefix openjdk@21)"; export PATH="$JAVA_HOME/bin:$PATH"` in the shell that runs ael is enough.

### ael-prove for TLA+, Lean 4 and Kani

`ael-prove` is a separate package: a fork of [agent-formal-verify](https://github.com/michael-denyer/agent-formal-verify) for TLA+, Lean 4 and Kani. It keeps that project's GPL-3.0 licence, so it is installed on its own and never bundled with AEL (MIT). `npm run audit:package` fails if a file from it, a GPL licence text or an SPDX GPL identifier lands in the AEL tarball. Any other program that prints the same JSON works too.

## Run it

```bash
ael prove plan --run <id>                    # targets, engines, the adapter command per target
ael prove run --run <id> [--target <model>]  # run the adapter, check its JSON, write RUN_DIR/prove.json
ael prove status --run <id> [--check]        # per target: complete, incomplete, unavailable, not_run
```

`prove.json` is bound to the gated diff like `mutation.json`: a new diff needs a new run. `--target` re-runs one model and keeps the others. `ael step` names `prove run` once the verification gate has passed.

## In a recipe

The `prove` node sits between `verification` and the `devil-advocate` node and completes only through `ael prove run`: it passes when every target is complete for the gated diff and otherwise stays ready with the open models as its reason. `default` and `high-risk` run it with `when: { "field": "run.formal", "operator": "equals", "value": true }`, so a Goal that binds no model skips it. `run.formal` is set at goal freeze. The `formal` recipe (critical code: blast-radius analysis, plan approval, Prove, review, Judge, delivery approval) runs it unconditionally, so `goal freeze` refuses a Goal that binds no model (`GOAL_FORMAL_MISSING`). A recipe may skip `prove` only on `run.formal` or `run.tier`, and `validateRecipe` refuses a prove node placed outside verification and review (`BACKBONE_PROVE_PLACEMENT`). The gates enforce Prove whatever the recipe says: a skipped node does not let an unproven formal target past review or Judge.

## How ael decides

A target is **complete** only when all of these hold; ael recomputes this itself and does not trust the adapter's own `status`:

1. The model file exists and the adapter produced valid JSON (`FORMAL_ADAPTER_OUTPUT`, `FORMAL_MODEL_MISSING`).
2. Every frozen property is reported `pass` (`FORMAL_PROPERTY`).
3. `checker`, `vacuity` and `mutations` pass (`FORMAL_CHECK`, `FORMAL_VACUOUS`, `FORMAL_MUTANT_MISSED`).
4. `sync`, `baseline`, `replay`, `contract` and `trace` pass, or are `not_required` with a reason (`FORMAL_STALE`, `FORMAL_WEAKENED`, `FORMAL_TRACE_MISMATCH`, `FORMAL_CHECK`).
5. No counterexample is labelled `reproduced` or `reachable` (`FORMAL_COUNTEREXAMPLE`). A `model-only` one does not block; the Devil's Advocate weighs it.
6. Hand-written models (`tla`, `quint`, `lean`, `dafny`) carry an Approximations ledger whose locations exist (`FORMAL_LEDGER`).
7. An adapter that says `complete` but exits non-zero is not trusted. A tool that is missing makes the target **unavailable**, never complete (`FORMAL_UNAVAILABLE`).

Gates:

- `gate review` refuses until `prove.json` exists for the diff (`FORMAL_UNPROVEN`), so the Devil's Advocate can challenge the non-`exact` approximations and any `model-only` counterexample.
- `gate judge` refuses PASS until every target is complete, with the first problem's code in the message.
- `gate verification` does not ask for formal ACs or formal proof rows, because Prove runs after it.
- The receipt carries a `formal` block (per model: engine, status, properties, check results, model hash) and hashes `prove.json` with the other artifacts. A formal AC is `PASS` there only when its models are complete for the gated diff; `verify-receipt` fails on `FORMAL_INCOMPLETE` or `FORMAL_STALE`. Studio shows the same per-model status in the Run drawer.
- At delivery, each formal AC becomes a proof row whose `covers` include the model and its property files, and whose `formal` field names the engine, model and properties. A later Run that touches any covered file must prove the model again before Judge PASS (`FORMAL_UNPROVEN` or `PROOF_STALE`).

## formal_tier

`- **formal_tier**: T2` (or `T1`, default `off`) makes `goal draft` and `goal freeze` refuse a Goal that names `forbiddenTransitions` but binds no formal model (`GOAL_FORMAL_MISSING`), unless the Goal sets `formalWaiver: "<why>"`. A forbidden transition a person decided on is an invariant; tests only sample it.

## Invariants from forbidden transitions

A Goal with a `flow` can list `forbiddenTransitions`, the state and event pairs a person ruled out. `goal draft` answers `formalHint` with one invariant and one reach state for each pair that no bound model checks yet, for example `Shipped --cancel-->` becomes:

```
NoCancelFromShipped == ~(prevState = "Shipped" /\ lastEvent = "cancel")   \* TLA+
val NoCancelFromShipped = not(prevState == "Shipped" and lastEvent == "cancel")   // Quint
AtShipped == state = "Shipped"   \* reach: the state must be reachable, or the invariant holds vacuously
```

The model records `prevState` and `lastEvent` on every step, so each forbidden transition is a plain state invariant that is checked on every state and can be mutation-tested (plant the forbidden step in `<model>.mutations.json`). When no AC binds a model yet, the hint also carries a `verify.formal` block to start from. The hint is advisory; with `formal_tier` set, the `GOAL_FORMAL_MISSING` refusal lists the same definitions.

## What stays unproven

A complete result proves the stated properties of the model under its assumptions and bounds. It does not prove that the properties are the ones you want (the Goal freeze does that), that the model matches the code beyond what the Approximations ledger and the trace check show, or anything about sizes outside the matrix, memory ordering below a mutex, floating point, dependencies or infrastructure. For ordinary JavaScript and TypeScript there is no checker that proves the code itself the way Kani does for Rust: model the critical part (TLA+, Quint, Lean), bridge it with a trace check, or write small contract-carrying functions in LemmaScript or Dafny. An adapter running as the same user can still lie or edit its own records; AEL limits what it trusts to recorded JSON and its own recomputation, the same limit the contract seal has.
