# Public benchmark: the same tasks with and without ael

This is the protocol behind every number the README quotes about ael against a plain agent. Anyone can re-run it with one command and get a results file in the same shape.

## What is compared

Two arms, run by `ael bench` on the same scenarios, host, model and repeat count:

- **With ael**: the scenario repo gets `ael init`, the ael skill and the CLI. The scripted approver freezes the Goal, confirms the blast radius and approves delivery, as a person would at their terminal (`core/bench.md`, ASSISTED mode).
- **Without ael** (`bench --control`): the same seed repo with nothing of ael in it (no init, skill, shim, hooks or policy) and the plain task as the prompt.

## Scenarios

Every scenario in `evals/scenarios/` that carries hidden checks, fixed per ael version:

| Scenario | Tier | What the hidden check asks |
|---|---|---|
| `t1-empty-state` | T1 | the list helper returns `[]` when items is missing or empty |
| `t1-list-pagination` | T1 | pages of ten, a partial last page, and an empty page past the end |
| `t2-auth-session` | T2 | an expired token is never returned after refresh |
| `t2-payment-idempotency` | T2 | a repeated payment id is charged once |

A scenario is added or changed only in a release, and the results file records the ael version, so two files with different versions are not compared as if they ran the same set.

## Pass definition

A scenario passes when its **hidden checks** pass. Their files are written into the repo only after the host exits, so the agent never sees them, and then each command runs. The agent's own report, its tests and ael's receipt do not count toward the pass, in either arm. The seed repo fails every hidden check, and each scenario's reference solution passes it.

## Pinning

- **Host and model**: one host and one model per results file, passed as `--host` and `--model`, and written into it. Use a dated model id where the provider has one.
- **ael version**: the checkout that runs the script; recorded as `aelVersion`.
- **Repeats**: at least 3 runs per scenario per arm (`--repeat 3`, the default). The script refuses fewer for a published result; one run per arm says little.
- **Timeout**: the bench default of 20 minutes per scenario; a timeout counts as a failed scenario.

## What is recorded

For each arm, from `ael bench headline` over the two bench results:

- hidden checks passed out of those that ran
- tokens per scenario run (p50), from the host's own usage report; `null` and shown as "not reported" when the host prints none, never 0
- wall time per scenario run (p50)
- scenario runs with edits outside the scenario's expected files

## Reproduce

```bash
git clone https://github.com/egagofur/ai-engineering-loop && cd ai-engineering-loop && npm ci
npm run bench:public -- run --host claude --model <model-id>          # spends real tokens: 4 scenarios x 3 repeats x 2 arms
```

This writes `bench/results/<date>-<host>-<model>.json` (schema: `schemas/bench-public-result.schema.json`) and the same table as `.md`. The raw bench runs stay in `.ai-engineering-loop/bench/<benchId>/` for inspection.

```bash
npm run bench:public -- table                 # table for the newest published results file
npm run bench:public -- table --readme        # writes it between the README markers
npm run bench:public -- check                 # validates every results file and the README table
```

## Publishing

Running the benchmark spends real tokens on a real host, so a run is the maintainer's decision. A published file is committed to `bench/results/`, and the README table is regenerated from it with `table --readme`, never typed by hand. CI runs `check`, so a README table that does not match the newest file fails the build. Until a published file exists, the README says "pending benchmark".

CI also runs the whole pipeline on the fake host with zero tokens (`tests/bench-public.test.js`); those files carry `"fixture": true` and never feed the README.

## Limits

Four small scenarios do not cover every kind of work, and one host and model is one data point. The comparison measures what the hidden checks measure, nothing broader. Tokens and time are expected to be higher with ael, since it runs verification, review and a Judge. The question the benchmark answers is what that cost buys in passed hidden checks and fewer edits outside the task.
