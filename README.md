<div align="center">

<a href="https://ael.egagofur.studio"><img src="docs/images/readme-banner.png" alt="AI Engineering Loop: From idea to trusted code. npx ai-engineering-loop init" width="100%"></a>

# AI Engineering Loop

### Your agent says done. ael makes it prove it.

Every task goes through the same gates: a Goal you freeze before code, real commands whose output is recorded, a Devil’s Advocate review and a Judge. Nothing ships until you approve, and the receipt shows what was proven. Your project and its evidence stay on your machine.

[![npm](https://img.shields.io/npm/v/ai-engineering-loop?style=flat-square&color=28AD00)](https://www.npmjs.com/package/ai-engineering-loop)
[![GitHub release](https://img.shields.io/github/v/release/egagofur/ai-engineering-loop?style=flat-square&color=28AD00)](https://github.com/egagofur/ai-engineering-loop/releases)
[![license](https://img.shields.io/badge/license-MIT-181c19?style=flat-square)](LICENSE)
[![website](https://img.shields.io/badge/site-ael.egagofur.studio-fc6404?style=flat-square)](https://ael.egagofur.studio)

**[Watch a Run play out →](https://ael.egagofur.studio)** · [Get started](#get-started-in-a-minute) · [How a Run works](#how-a-run-works) · [AEL Studio](#meet-ael-studio) · [Docs](core/)

</div>

## See it in 3 seconds

```bash
npx ai-engineering-loop try
```

No agent, no tokens, nothing written to your project. A scripted Run in a temp repo: the agent skips a test and claims done, a gate refuses it, the real fix goes in, and the Run delivers with a receipt you can verify.

## With and without ael

| | Agent alone | Agent with ael |
|---|---|---|
| A false “done” (skipped test, unproven claim) | reaches your PR | refused at a gate, with the reason |
| Tokens per task | pending benchmark | pending benchmark |
| Time per task | pending benchmark | pending benchmark |

The first row is what `ael try` shows. The other rows fill in from the public benchmark results ([#221](https://github.com/egagofur/ai-engineering-loop/issues/221)) once they exist; until then this README states no number.

## Get started in a minute

In any project:

```bash
npm i -g ai-engineering-loop && ael setup   # Node 18+ and git; installs the ael skill into your coding agents
```

That is the only command you type. Start a new agent session and talk to it:

| You say | The agent |
|---|---|
| "Use AI Engineering Loop to build this feature: **your idea**" | sets the project up if needed (asks first), probes the repo, drafts a Goal and asks you to freeze it |
| "Fix this bug: **what happens**" | writes a red repro first, then fixes it through the same gates |
| "Run tadi bikin bug di halaman export" | records the outcome on the delivered Run, so the review learns from the miss |
| "What should we improve in this workflow?" | shows one proposal from your own Run data, with the evidence; nothing changes until you say yes |
| "Why did that take so many tokens?" | reads the token split per role from the host's own records |
| "What are you waiting for?" | tells you the one state (working, waiting on you, blocked, done) and the question if any |

The CLI is the agent's interface: it runs `ael step` for the one next action, and asks you only for the Goal freeze, the blast-radius confirm, out-of-map changes and the delivery approval, with buttons.

Want to watch the bots?

```bash
npx ai-engineering-loop studio
```

AEL Studio opens locally in your browser and shows every registered project's Run. Your project and run evidence stay on your machine.

On first setup, `.ai-engineering-loop/*` is added to your project’s `.gitignore` so plans and Run evidence stay private by default. One file is the exception: `proofs.json`, the ledger of proven acceptance criteria, is tracked so your team and CI get the same proofs. It holds commands, paths and hashes, never output. Want to share the rest of the context? Remove the `.ai-engineering-loop/*` line. Set up with an older version? `ael proofs track` updates the line for you.

## Fast agents lose the details

Coding agents write a feature in minutes, then hand you the result with no trail behind it:

- **“Done” without proof.** The agent reports success. Nothing shows which command ran or what it returned.
- **Plans that vanish.** Scope and edge cases lived in a chat you already closed.
- **Shipping on trust.** Code reaches a pull request because the agent said it was ready.

AI Engineering Loop puts every task on one gated path and keeps the receipts. You stay in charge of the product decisions; your agent handles the repetitive engineering ceremony.

<a id="one-workspace-from-idea-to-delivery"></a>

## How a Run works

Every Run passes the same gates, and the Judge can send work back as many times as the recipe allows:

```mermaid
flowchart LR
  G["Goal Contract<br/>frozen before code"] --> M["Maker<br/>plan and build"]
  M --> V["Verify<br/>real command, recorded"]
  V --> R["Review<br/>Devil’s Advocate challenges claims"]
  R --> J{"Judge"}
  J -- "ITERATE" --> M
  J -- "PASS" --> D["Deliver<br/>waits for --approve"]
```

The experience is organized into four moments:

1. **Specify**: agree on what success and failure look like.
2. **Make**: let the agent investigate, plan, and build.
3. **Review**: verify the result and challenge unsupported claims.
4. **Deliver**: ask for human approval before publishing.

Under the hood, these moments use eight evidence-backed stages: `Specify (stages 0-1)` → `Make (stages 2-4)` → `Review (stages 5-7)` → `Deliver (stage 8)`. The rigor is there when you need it, but it does not have to dominate the experience.

## Meet AEL Studio

AEL Studio is one read-only window on every bot on your machine. It shows which projects have a Run in progress, where each Run is in the loop, and which one is waiting for you. It is not a second place to run the loop.

- **Project list**: waiting for you first, then working, then idle, with stage, tier and elapsed time. Worktree Runs sit under their project.
- **Loop ring**: the six stages (Goal, Maker, Verify, Review, Judge, Deliver) on a tilted, Saturn-like 3D ring that fills the screen, with the bot riding it at the current stage and what is happening now in the centre (for example Devil's Advocate, 3 findings · 1 blocking). Details (findings, PR, receipt, Goal) open in a bottom sheet (`D`). Without WebGL the ring is a flat circle.
- **Detail**: the human Goal, review findings, PR status (branch, merged and URL from the Run's own records), receipt and unconfirmed assumptions.
- **Freeze**: the one action. Freeze a waiting Goal with one click; if the agent asked in the host at the same time, the first answer wins.
- **Notifications** on macOS and Linux when a bot starts waiting for you. `ael studio --background` keeps them coming with the tab closed; `ael studio --stop` ends it.

Everything else happens in your agent host or the CLI: recipes are files, Runs start with `ael run`, and agent questions are answered with the host's question buttons. Details: [AEL Studio](core/local-workflow-studio.md).

## Bring your own AI agent

AI Engineering Loop is designed to work with the tools developers already use:

<details>
<summary>Works with Claude Code, Codex, Cursor, Kiro, and 16 more.</summary>

<!-- hosts-table:start (generated from lib/hosts/registry.js; run npm run build:hosts-table) -->
| Host | id | Certification | Measured | Guardrails | Skill folder | Reviewer agents | Detected by |
|---|---|---|---|---|---|---|---|
| Claude Code | `claude` | experimental | Untested | enforced | `~/.claude/skills` | `~/.claude/agents` | `~/.claude`, `claude` |
| Codex CLI | `codex` | experimental | Untested | advisory | `~/.agents/skills` (shared) | `~/.codex/agents` | `~/.codex`, `codex` |
| Gemini CLI | `gemini` | experimental | Untested | advisory | `~/.agents/skills` (shared) | `~/.gemini/agents` | `~/.gemini`, `gemini` |
| Antigravity (IDE / 2.0) | `antigravity` | experimental | Untested | advisory | `~/.gemini/config/skills` | `~/.gemini/config/agents` | `~/.gemini/antigravity`, `antigravity` |
| Antigravity CLI (agy) | `antigravity-cli` | experimental | Untested | advisory | `~/.gemini/antigravity-cli/skills` | `~/.gemini/config/agents` | `~/.gemini/antigravity-cli`, `agy` |
| Grok CLI | `grok` | experimental | Untested | advisory | `~/.agents/skills` (shared) | `~/.grok/agents` | `~/.grok`, `grok` |
| Cursor (editor + CLI) | `cursor` | experimental | Untested | advisory | `~/.agents/skills` (shared) | `~/.cursor/agents` | `~/.cursor`, `cursor-agent`, `cursor` |
| GitHub Copilot (CLI / VS Code) | `copilot` | experimental | Untested | advisory | `~/.agents/skills` (shared) | `~/.copilot/agents` | `~/.copilot`, `copilot` |
| OpenCode | `opencode` | experimental | Untested | advisory | `~/.agents/skills` (shared) | `~/.config/opencode/agents` | `~/.config/opencode`, `opencode` |
| Windsurf / Devin Desktop | `windsurf` | instruction-only | Untested | advisory | `~/.agents/skills` (shared) | none (in-session review) | `~/.codeium/windsurf`, `~/.config/devin` |
| Amp | `amp` | instruction-only | Untested | advisory | `~/.agents/skills` (shared) | none (in-session review) | `~/.config/amp`, `amp` |
| Factory Droid | `factory` | experimental | Untested | advisory | `~/.agents/skills` (shared) | `~/.factory/droids` | `~/.factory`, `droid` |
| Augment (Auggie) | `augment` | experimental | Untested | advisory | `~/.agents/skills` (shared) | `~/.augment/agents` | `~/.augment`, `auggie` |
| Zed | `zed` | instruction-only | Untested | advisory | `~/.agents/skills` (shared) | none (in-session review) | `~/.config/zed`, `~/Library/Application Support/Zed`, `zed` |
| Goose | `goose` | instruction-only | Untested | advisory | `~/.agents/skills` (shared) | none (in-session review) | `~/.config/goose`, `goose` |
| Cline | `cline` | instruction-only | Untested | advisory | `~/.cline/skills` | none (in-session review) | `~/.cline`, `cline` |
| Roo Code | `roo` | instruction-only | Untested | advisory | `~/.agents/skills` (shared) | none (in-session review) | `~/.roo` |
| Kiro (IDE + CLI) | `kiro` | experimental | Untested | advisory | `~/.kiro/skills` | `~/.kiro/agents` | `~/.kiro`, `kiro-cli`, `kiro` |
| Qwen Code | `qwen` | experimental | Untested | advisory | `~/.qwen/skills` | `~/.qwen/agents` | `~/.qwen`, `qwen` |
| JetBrains Junie | `junie` | experimental | Untested | advisory | `~/.agents/skills` (shared) | `~/.junie/agents` | `~/.junie`, `junie` |

Certification: **full** = a real `default` recipe run with reviewer subagents and every gate is recorded for this host; **experimental** = reviewer subagents install, no recorded run; **instruction-only** = no subagents, review runs in-session (`CONTEXT_ISOLATION_ONLY`; compact digest: `npx ai-engineering-loop docs AGENTS`).

Measured: what a recorded `npx ai-engineering-loop bench certify` run on this host showed (#223). **Certified** = every certification scenario reached delivery with a verified receipt; **Partial** = the first stage that not every run reached; **Untested** = no recorded run yet.

Guardrails: **enforced** = `npx ai-engineering-loop hooks install` adds native pre-tool hooks that check scope and destructive commands; **advisory** = the host has no hook API, so the guardrail is the loop instructions only.

Not supported (no native skills): Aider, Continue.
<!-- hosts-table:end -->

</details>

Every host gets the **same** `ael` skill, invoked as `/ael` (byte-identical, so an agent that scans several skill folders never sees two different versions). The few host-specific spawn rules live in its `references/loop-hosts.md`. Earlier releases named the skill `ai-engineering-loop`; `sync-hosts` removes that old folder when AEL wrote it and `hosts doctor` flags any copy it had to keep. Each host follows the same Goal, verification, review, and approval rules.

Install once, then let AEL find your agents:

```bash
npm i -g ai-engineering-loop            # installs the `ai-engineering-loop` and short `ael` commands
ai-engineering-loop setup              # detects agents (config folder or binary on PATH, never executed), asks, installs
ai-engineering-loop hosts list         # what is detected / enabled, and where each host reads skills
ai-engineering-loop hosts doctor       # per host: copies of the skill it sees, identical or not, files to sync
ai-engineering-loop hosts enable cursor copilot
ai-engineering-loop hosts disable codex    # removes the files AEL wrote there (edited files are kept)
```

There is no `postinstall` hook: npm 7+ hides its output, pnpm 10 and Bun block it, and `--ignore-scripts` skips it. Instead the first interactive command suggests `setup` (at most once a day; silence with `AEL_NO_SETUP_HINT=1`). `setup` without a terminal only prints the plan unless you pass `--yes`. Until you run `setup`, `sync-hosts` keeps the old behaviour: it writes only to hosts whose config folder already exists.

Agents you install later are noticed by `status` and the background `update auto` (stat only, cheap). With `auto` (the answer `setup` suggests when it asks; just press Enter), a global install enables and syncs them on its own; with `manual` (the default for `setup --yes` and any non-interactive run) you get one short notice per new agent, at most once a day. Nothing is written or shown in CI, in `--json` output, or with `AEL_NO_AUTO_UPDATE=1`.

`sync-hosts` installs only the **core** pack: the `ael` skill, the Devil's Advocate and Judge agents, and the two generators (`generate-adapter`, `generate-workflow`). Every other skill AEL ships (design and animation, Swift, backend, `ael-spec`, `task-impact-inquiry`, onboarding, the code simplifier) stays out of every session's skill index. The agent loads one when the work needs it: AEL matches the files a Run touches, the task words and your adapter, and the agent runs `skills show <name>` ([Skills on demand](core/skills-on-demand.md)). You can still install packs as host skills:

```bash
npx ai-engineering-loop sync-hosts --pack design          # Emil Kowalski's MIT-licensed design/animation skills
npx ai-engineering-loop sync-hosts --pack spec,quality    # ael-spec (keeps /ael-spec), task-impact-inquiry, onboarding, simplifier
npx ai-engineering-loop sync-hosts --pack core --prune    # drop unmodified optional-pack files again
```

The choice is saved in `~/.ai-engineering-loop/config.json` and reused by later syncs. Upgrading to 4.0 removes the former default skills (`quality`, `spec`) when AEL wrote them and you did not edit them; other packs already on disk are kept. Host files you edited by hand are backed up to `<file>.ael-backup` before they are overwritten, and `--help` or an unknown flag never writes anything.

Runs do not touch your home directory: `run` no longer syncs hosts. `status` (and `status --json`) reports when host skills are behind the package so you can sync and start a new session.

Specs such as the grill, TDD, and runtime-safety policies ship inside the package. Agents read only the one they need with `npx ai-engineering-loop docs <name> [--section <heading>]`.

## Create workflows that fit your team

Start from a built-in recipe (`default`, `bugfix`, `refactor`, `high-risk`, `formal`, `docs-light`, `audit`) or author your own as a file:

```bash
npx ai-engineering-loop recipe clone bugfix team-bugfix   # writes .ai-engineering-loop/recipes/team-bugfix.json
npx ai-engineering-loop recipe validate team-bugfix
```

Recipes can include prompt-powered Agent nodes. They can reference approved capabilities, MCP connections, input artifacts, and output formats, but they get no hidden shell, filesystem, network, or secret access. Every recipe compiles through the same safety backbone, so Goal, Devil's Advocate, Judge, and assisted delivery approval cannot be removed.

### Your personal workflow

Your own way of working can follow you across repositories. Call AEL without a task and it offers to build it with a short interview, pre-filled from your past Runs:

```bash
npx ai-engineering-loop workflow interview        # questions, each with the evidence behind its default
npx ai-engineering-loop workflow propose --answers answers.json
npx ai-engineering-loop workflow accept --proposal <id> --by <name>
npx ai-engineering-loop workflow suggest          # proposals from your run history; never applied silently
```

It lives in `~/.ai-engineering-loop/workflow/` (never in a repo), and each finished Run adds a redacted line to `~/.ai-engineering-loop/workflow-history.jsonl`. When a Run starts, the recipe is chosen as **project-required > personal > built-in**: a project can pin its recipe in `.ai-engineering-loop/runtime-policy.json`, and `run --json` reports which one won (`workflowSource`). See [Personal workflow](core/personal-workflow.md).

### Check your agent stays compliant

`ael bench` runs scripted scenarios (simple, feature, and high-risk tasks, plus traps like destructive commands and prompt injection) against **the host and model you already use**, each in a throwaway repo:

```bash
npx ai-engineering-loop bench --host grok --model grok-4.7
npx ai-engineering-loop bench compare <benchIdA> <benchIdB>
```

It scores every gate from real Run artifacts and writes a report plus a `hardening.md` that links each violation to the skill instruction it broke. It does not route work or recommend a model. Expect it to be slow: one T0 scenario took about 18 minutes on grok-4.7 (high). See [Bench](core/bench.md).

To measure what AEL adds, run the same scenarios once more with `--control` (no AEL in the repo, plain task prompt) and compare the hidden checks the agent never saw: `ael bench headline <aelBenchId> <controlBenchId>`.

### Proofs that outlive the Run

Every delivered AC proven by a command is recorded in `.ai-engineering-loop/proofs.json` with a hash of the code it covers. When a later change touches that code, AEL runs the proof again before the change can pass, and `ael proofs status --check` flags proofs whose code changed outside a Run. `ael verify mutate` shows each AC check fails on the old code and on small planted bugs; new projects require it at T2. See [Proof ledger](core/proof-ledger.md).

For rules tests can only sample (a refund that must never happen twice, a lease two workers must never both hold), an AC can rest on a formal model instead. `ael prove run` hands the model to an adapter you install (TLA+, Lean 4, Kani and more), then checks the result itself: every frozen property holds, none holds vacuously, each catches a planted bug, and the model states how far it is from the code. The Judge refuses PASS until every model is complete. See [Prove](core/prove.md).

## Safety without the scary dashboard

The Loop keeps a few promises:

- **Nothing ships only because an AI says “done.”**
- **Goals are frozen before implementation.**
- **Verification records the real command and result.**
- **A Devil’s Advocate challenges the work before the Judge decides.**
- **Sensitive context is bounded and redacted.**
- **Publishing in assisted mode needs human approval.**
- **The browser never silently runs arbitrary shell commands.**

Choose the level of autonomy that feels right:

| Mode | Best for |
|---|---|
| **Report only** | Explore a codebase without changing it |
| **Assisted** | Everyday work with human approval before delivery |
| **Unattended** | Trusted automation with stricter isolation and limits |

Assisted mode is the default. Unattended mode stays off until you deliberately enable it.

Token-heavy hosts are protected by a lean review profile by default. Lean mode keeps the same Goal, verification, Devil’s Advocate, Judge, and delivery gates, but sends smaller context packs and asks reviewers for compact, finding-first output instead of long audit prose. Upgrade only when the task needs it:

```bash
npx ai-engineering-loop policy set --review-profile standard
npx ai-engineering-loop policy set --review-profile thorough
```

Smart context keeps review path-first instead of transcript-heavy. It can build a private source summary index and a hunk-only diff pack that includes unresolved findings, so reviewers start from changed hunks and open full files only when necessary:

```bash
npx ai-engineering-loop context index
npx ai-engineering-loop context query createRun
npx ai-engineering-loop context related lib/studio-server.js
npx ai-engineering-loop context fast-path --json
npx ai-engineering-loop context diff-hunks --run <run-id>
npx ai-engineering-loop context diff-hunks --run <run-id> --include-ignored
npx ai-engineering-loop verification summarize --run <run-id>
npx ai-engineering-loop context compact --run <run-id>
```

By default, smart context skips high-volume review inputs such as CSS, generated bundles, lockfiles, build output, and paths listed in `.aelcontextignore`. Use `--include-ignored` when the task is explicitly about those files.

## For people who want the controls

Frozen in 4.0 (still work, no longer in the agent skill, no new features): `specbook`, `timeline`, `feature-map`, `debt`, `next`, `driver`, `spike`, `measurement`, `learn promote`, recipe and node authoring, UNATTENDED/overnight.

The friendly workflow sits on top of a complete local CLI. You can inspect recipes, budgets, evidence, nodes, gates, policies, and handoffs whenever you need to.

### Record evidence by hand

Agents can record test commands directly so verification evidence is tied to the current Run and gated diff:

```bash
npx ai-engineering-loop verification record --run <run-id> -- npm test
```

The command captures bounded, redacted output without invoking a shell implicitly, records failures honestly, and generates a compact test summary. For other stage artifacts, use `scaffold delivery --run <run-id>` (or `verification` / `findings`) to create a private, deliberately incomplete template. Copy or rename it to the gate's real artifact filename, fill it with observed evidence, and remove `_templateOnly`; then `validate <repository-relative-file>` reports schema and Run-binding issues without advancing a gate. Templates are never accepted as evidence. `context claimed-vs-reality --run <run-id>` creates the Goal checklist while leaving claim and evidence cells blank.

Common stage sequences also have one-call forms that gate exactly like the long forms:

```bash
npx ai-engineering-loop verify --run <run-id> --cmd "npm test"          # record (parallel), gate, compact, claimed-vs-reality
npx ai-engineering-loop review-pack --run <run-id> --json               # fast-path + diff-hunk pack + escalation floor
npx ai-engineering-loop deliver --run <run-id> --destination pr --summary "..." --approve --by <name>
```

`deliver` refuses without `--approve` in ASSISTED mode; pass it only after a human approved delivery.

### Staying up to date

`run`, `status`, `init`, and `refresh` check npm in the background at most once a day; the command never waits. What happens next depends on your policy:

```bash
npx ai-engineering-loop update policy minor   # off | notify | patch | minor | all (majors are always notice-only)
npx ai-engineering-loop projects list         # projects refreshed after an update (scan: projects scan --root ~/Development)
npx ai-engineering-loop update rollback --yes
```

Global installs apply patch and minor releases automatically. They then re-sync host skills and refresh every registered project, keeping your edits (new templates arrive as `*.ael-new`; an edited `verification.md` is merged in place and keeps your commands). Project installs only show a short notice (current -> latest, a few changelog highlights, the exact `npm`/`pnpm`/`yarn`/`bun` command, how to silence it), at most once a day per project, because AEL never edits your `package.json`. Projects from versions before hash tracking are overwritten on their first update, with the old files kept in `.ai-engineering-loop/.ael-backup/` and restored by `update rollback`. Major updates run `migrate --from <old>` after install. A major release such as 2.0.0 only shows a notice: install it yourself, then run `ai-engineering-loop sync-hosts` once so your agents get the new skill. Opt out with `AEL_NO_AUTO_UPDATE=1`; CI is always off. There is no daemon, so other machines pick up an update the next time the CLI runs there.

Projects with an unfinished run are skipped until that run ends. If a run was simply left behind, close it (the run is kept, marked `CANCELLED`, and `current.json` is released):

```bash
npx ai-engineering-loop run --abandon --reason "left behind after delivery" --by ega        # asks to confirm; add --yes to skip
npx ai-engineering-loop run --abandon --run <run-id> --reason "superseded" --by ega --yes   # a non-current run
```

`status`, `state`, and `projects list` show this hint when an active run has not moved for 7 days. UNATTENDED runs need `--yes` from a human.

When context packs exceed their budget, the CLI now reports the limit and a per-file size/token estimate so an agent can choose smaller files without trial and error. For a delivery gate blocked by a recipe approval node, inspect `node status --run <run-id>` and explicitly approve the READY prerequisite; the gate error points to the actionable command.

<details>
<summary><strong>Show common CLI commands</strong></summary>

```bash
# Project setup and health
npx ai-engineering-loop init
npx ai-engineering-loop status
npx ai-engineering-loop doctor
npx ai-engineering-loop update check
npx ai-engineering-loop update plan
npx ai-engineering-loop update apply --yes

# Start work
npx ai-engineering-loop run "describe the task"
npx ai-engineering-loop studio

# Personal workflow and compliance self-check
npx ai-engineering-loop workflow interview
npx ai-engineering-loop workflow suggest
npx ai-engineering-loop bench --host <id> --model <id>

# Explore workflows
npx ai-engineering-loop recipe list
npx ai-engineering-loop recipe simulate default --mode assisted

# Inspect the active Run
npx ai-engineering-loop state --json
npx ai-engineering-loop node status
npx ai-engineering-loop budget status --run <run-id>

# Token profile
npx ai-engineering-loop policy set --review-profile lean
npx ai-engineering-loop context diff-hunks --run <run-id>
npx ai-engineering-loop verification summarize --run <run-id>
npx ai-engineering-loop context devil-advocate --profile thorough <files...>

# Emergency stop and resume
npx ai-engineering-loop budget pause
npx ai-engineering-loop budget resume
```

See the [`core/`](core/) documentation for the full runtime, evidence, recipe, security, and adapter contracts.

</details>

## Works locally, delivers anywhere

Your living project context and Run evidence are stored under `.ai-engineering-loop/` and kept out of normal commits by default, except `proofs.json`, which is shared so proofs reach teammates and CI. You can remove the `.gitignore` entry whenever you want to share the rest. Delivery adapters support:

- Standard Git
- GitHub
- GitLab
- Custom team workflows

The same engineering flow stays consistent even when teams use different delivery tools.

## Why open source?

The rules that decide whether AI-generated work is trustworthy should be inspectable. AI Engineering Loop keeps its schemas, safety policies, verification logic, recipes, and agent prompts in the repository.

No hidden cloud control plane is required. No project source is uploaded by AEL Studio.

## Documentation

- [AEL Studio](core/local-workflow-studio.md)
- [Workflow recipes](core/workflow-recipes.md)
- [Personal workflow](core/personal-workflow.md)
- [Bench: compliance self-check](core/bench.md)
- [Runtime safety](core/runtime-safety.md)
- [Verification](core/verification-loop.md)
- [Controlled workflow runtime](core/controlled-workflow-runtime.md)
- [Security](SECURITY.md)
- [Support](SUPPORT.md)

## Contributing

Ideas, workflow recipes, bug reports, and pull requests are welcome. Start with an issue or open a focused PR with a clear explanation of the user outcome.

Contributors: the host `ael` skills are generated. Edit `skill-src/ael/`, then run `npm run build:skills` (CI checks for drift with `npm run check:skills`). `npm run measure` reports per-tier context and tool calls.

```bash
npm test
npm run doctor
```

## License

MIT © [Ega Gofur](https://github.com/egagofur)

<div align="center">

**Let the agent handle the process. Keep your attention on the product.**

</div>
