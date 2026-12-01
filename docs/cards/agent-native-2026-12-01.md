# Agent-native AEL — 2026-12-01

Goal: the human never types `ael`. They talk to their agent in plain words; the agent runs every command, proposes improvements on its own, and asks only for decisions (with host buttons). The CLI is an agent interface; the human interface is the prompt.

## What already works this way

- The whole loop (Goal → Maker → verify → DA → Judge → deliver) is driven by the agent through the `ael` skill; humans answer approval buttons.
- No-task start offers "build my workflow" and runs `workflow interview/propose/accept` for the user (`loop-commands`).
- At a no-task start or at Deliver the agent shows at most one pending `workflow suggest` proposal.
- `pr babysit` watches the PR and fixes failing checks.

## Gaps

1. Only one proposal source (`workflow suggest`). Other signals stay pull-only for a human: stale host skills, `doctor` warnings, `calibrate`, lessons from transcripts, bench `hardening.md`, budget/telemetry (S-01..S-03), review profile, missing `init`.
2. Outcomes are recorded only when someone runs `outcome record`. The agent can see most of them itself (PR reverted, reopened, follow-up bugfix on the same files, human says "this broke").
3. Setup still starts with a human typing `ael setup` / `ael init` / `sync-hosts`.
4. README and `core/` teach humans commands, so the product reads as a CLI for people.

## Fixed decisions

- **Never infer approval** (existing invariant). Every change to persistent config (personal workflow, recipe, policy, `workflow.md`, hooks, host skills) is a proposal with evidence; it is applied only after a human yes recorded with `--by`. UNATTENDED never accepts a proposal; it only queues it.
- **Evidence over prose.** Each proposal carries the artifact lines it comes from (Run ids, counts, ledger lines). No proposal from a model's opinion alone.
- **Quiet by default.** At most one proposal per Run, shown at a no-task start or after Deliver, never mid-loop. A declined proposal is not shown again until its evidence changes (fingerprint of the evidence). "Jangan tanya lagi" mutes that kind.
- **Scope of self-improvement.** The agent improves the user's workflow config and project context. Changes to AEL's own skill text or code are only proposed as a PR in this repo, never patched into an installed package.
- No new runtime dependencies.

## Cards

| ID | Card | Done when |
|---|---|---|
| A-01 | **Proposal feed** `ael proposals --json` (`ael next` is taken by the feature ledger): one ranked list from all sources (`workflow suggest`, stale host skills, `doctor` warnings, `calibrate`, transcript lessons, bench `hardening.md`, usage ledger once S-01 lands). Each item: `id`, `kind`, `title`, `why` (evidence refs), `apply` (exact command the agent runs after a yes), `undo`, `fingerprint`. Stored in `~/.ai-engineering-loop/proposals.jsonl` with state `pending/accepted/declined/muted`. `ael proposals accept|decline|mute --id <id> --by <name>`. | Tests per source on fixtures; declined item hidden until fingerprint changes; muted kind never returned; UNATTENDED `accept` refused; flags allowlisted; `apply` never runs inside `next` itself. |
| A-02 | **Skill wiring**: replace the single `workflow suggest` line in `loop-commands` with `proposals --json`; show the top item with buttons (Ya / Nanti / Jangan tanya lagi) at no-task start and after Deliver; on yes run `apply` then `proposals accept`. Deliver also requires `RUN_DIR/follow-ups.json` (items with evidence, or empty with a reason); `gate delivery` checks it exists, and its items feed A-01. | `npm run check:skills`; `npm run measure` within budget; bench scenario: agent shows one proposal after Deliver and never mid-loop; delivery gate fails without `follow-ups.json` (`{ why, fix }`). |
| A-03 | **Auto outcomes**: `pr babysit` and the next Run's start detect revert of a delivered commit, reopened PR, and a new bugfix Run touching a delivered Run's files within 14 days, and write `outcome record` with `source` and evidence. When the human says something like "ini rusak" about delivered work, the skill records `--source bug` after confirming which Run. | Tests on fixture git history; no duplicate outcome per Run+source; outcome lines feed `calibrate` and A-01. |
| A-04 | **Self-setup**: when the skill runs in a repo without `.ai-engineering-loop/`, or `hostSkills.stale`, it proposes `init` / `sync-hosts` as an A-01 item instead of telling the human to type a command. `npx` bootstrap line kept only for the very first install. | Bench scenario on a repo without init: agent proposes, runs `init` after yes, continues the task. |
| A-05 | **Telemetry proposals** (after S-01..S-03): rules that turn ledger data into items, e.g. "verification took >50% of tokens on 5 T1 Runs → try `--related` default" or "lean profile missed 2 findings caught later → switch to standard". Each rule has a threshold and minimum sample size in code. | Rule tests on canned ledgers; no item below the minimum sample. |
| A-06 | **Docs for humans = prompts**: README "Get started" and examples show what to say to the agent ("tolong rapikan workflow-ku", "Run tadi bikin bug", "kenapa token boros?"); command lists move to `core/` and `loop-commands` for agents. CHANGELOG. | README has no command a human must type except the one install line; `ael docs` still serves the command reference. |

## Order

S-01..S-03 telemetry first (A-05 needs it). Then A-01 → A-02 → A-04 (one PR), A-03 (one PR), A-05 + A-06 (one PR). Ablation S-04..S-06 after, its prune candidates becoming an A-01 source for the AEL repo only.

## Out of scope

- Applying any proposal without a recorded human yes.
- Agent editing an installed AEL package or skill copy outside `sync-hosts`.
- Notifications outside the agent conversation (Mattermost, email).
