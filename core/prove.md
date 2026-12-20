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

Placeholders are replaced as whole arguments; there is no shell. The command must print one JSON object on stdout (`schemas/prove-result.schema.json`) and exit 0 only when the target is complete, 3 when a required tool is unavailable. Diagnostics go to stderr.

`ael-prove` is a separate package: a fork of [agent-formal-verify](https://github.com/michael-denyer/agent-formal-verify) for TLA+, Lean 4 and Kani. It keeps that project's GPL-3.0 licence, so it is installed on its own and never bundled with AEL (MIT). `npm run audit:package` fails if a file from it, a GPL licence text or an SPDX GPL identifier lands in the AEL tarball. Any other program that prints the same JSON works too.

## Run it

```bash
ael prove plan --run <id>                    # targets, engines, the adapter command per target
ael prove run --run <id> [--target <model>]  # run the adapter, check its JSON, write RUN_DIR/prove.json
ael prove status --run <id> [--check]        # per target: complete, incomplete, unavailable, not_run
```

`prove.json` is bound to the gated diff like `mutation.json`: a new diff needs a new run. `--target` re-runs one model and keeps the others. `ael step` names `prove run` once the verification gate has passed.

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
- At delivery, each formal AC becomes a proof row whose `covers` include the model and its property files, and whose `formal` field names the engine, model and properties. A later Run that touches any covered file must prove the model again before Judge PASS (`FORMAL_UNPROVEN` or `PROOF_STALE`).

## formal_tier

`- **formal_tier**: T2` (or `T1`, default `off`) makes `goal draft` and `goal freeze` refuse a Goal that names `forbiddenTransitions` but binds no formal model (`GOAL_FORMAL_MISSING`), unless the Goal sets `formalWaiver: "<why>"`. A forbidden transition a person decided on is an invariant; tests only sample it.

## What stays unproven

A complete result proves the stated properties of the model under its assumptions and bounds. It does not prove that the properties are the ones you want (the Goal freeze does that), that the model matches the code beyond what the Approximations ledger and the trace check show, or anything about sizes outside the matrix, memory ordering below a mutex, floating point, dependencies or infrastructure. For ordinary JavaScript and TypeScript there is no checker that proves the code itself the way Kani does for Rust: model the critical part (TLA+, Quint, Lean), bridge it with a trace check, or write small contract-carrying functions in LemmaScript or Dafny. An adapter running as the same user can still lie or edit its own records; AEL limits what it trusts to recorded JSON and its own recomputation, the same limit the contract seal has.
