# AEL Studio

AEL Studio is a localhost-only, read-only window on every bot running on this machine. Open it to see in a few seconds which projects have a Run in progress, where each Run is in the loop, and whether one is waiting for you. The one action it allows is **Freeze** of a Goal that is waiting. It does not run models, shell commands or nodes, and it cannot change a Run, a recipe or a gate. The CLI and the Run artifacts stay the source of truth.

## Start and stop

```bash
ael studio                # start, or reuse the running Studio, and open it
ael studio --background   # keep it running detached (log: ~/.ai-engineering-loop/studio.log)
ael studio --stop         # stop the running Studio
```

| Flag | Effect |
|---|---|
| `--background` | Start detached and print the session URL to your terminal; notifications keep working with the browser tab closed. The log gets only the tokenless URL and is private (`0600`). |
| `--stop` | Stop the Studio recorded in `~/.ai-engineering-loop/studio.json` (only that process) and remove the file. |
| `--no-notify` | Do not send OS notifications. |
| `--port <0-65535>` | Port to bind (default `4317`; `0` lets the OS choose). |
| `--no-open` | Print the URL instead of opening the browser. |

There is one Studio per machine. It writes its pid, port and URL to `~/.ai-engineering-loop/studio.json` (never the token). A plain `ael studio` that finds a running instance prints its URL and opens it instead of starting a second one. If the browser then asks for a session, run `ael studio --stop` and `ael studio`. `status --json` and `run --json` report a tokenless `studioUrl`; it returns 401 without a session.

## Security

- Binds `127.0.0.1` only and rejects a non-local `Host` header.
- A random per-process token is printed once in the URL on the terminal that started Studio (with `--background` the detached process hands it to that terminal over an IPC channel); the server exchanges it for an `HttpOnly; SameSite=Strict` cookie and removes it from the address bar. The token is never written to disk: not to `studio.json`, not to `studio.log`. A request target that is not a valid URL gets `400 Bad request`.
- CSP `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`. Static files come only from the built app bundled in the package (`studio/app/`: the page, its hashed `assets/` (JS, CSS, woff2 fonts) and `diners.json`): no CDN, analytics or remote fonts. The interface is Svelte 5 compiled at build time, with GSAP for motion and the Urbanist font bundled in.
- Read scope: each project in the registry (`~/.ai-engineering-loop/projects.json`, `ael projects list`) and each worktree listed in its `.ai-engineering-loop/worktrees.json`, and only the `.ai-engineering-loop/` folder inside them. Symlinks out of that folder are refused. The browser never sends a path: projects are addressed by an opaque id (a hash of the real path).

## What you see

Studio is a workspace with nine areas in the top navigation (on a phone, a floating tab bar at the bottom). The look follows `studio/DESIGN.md`: a warm grey ground, light paper cards and ink cards, pill-shaped controls, the Urbanist typeface (served by Studio itself), and AEL orange used only for things that need you. Light and dark follow your OS; the moon/sun button switches and remembers the choice, with a circular reveal from the button.

- **Studio** (the dashboard): today's facts in one line; four tiles (Runs moving, Waiting for you, Cards for you from GitLab, Delivered this week); **On the loop**, one pill per moving Run showing the stage it has reached (orange when it waits for you, ×n when it went back for another iteration); **Needs you**, the oldest wait with Freeze when it is a Goal freeze and the waits after it; **Projects** with six stage dots per current Run; **Recent Runs**; **Where the time went** (time per stage over the last 7 days, and time spent waiting for you); **Your cards**.
- **Inbox**: the GitLab cards assigned to you, grouped by board column, each tagged "Not worked yet", "Worked once" or "Worked n times"; an Activity tab with new and moved cards by day. Open a card to see the Runs that worked on it and to comment, move it, assign yourself or link a merge request (each previewed, then confirmed).
- **Tasks**: the cards assigned to you as a board. Columns are the project's watched columns when configured, else its GitLab board lists (the project's boards, or the nearest parent group's), read at most every 6 hours. Filter by project, label, worked or not, and words. Drag a card to another column (or focus it and press Alt+← / Alt+→): Studio shows the move preview and sends nothing until you press **Send to GitLab**. A column the card's project does not have is not a drop target.
- **Runs**: every Run by day, newest first, in one plain sentence ("Delivered in 28 min · waited 18 min for you · 1 iteration"), with tags for blocking findings and for cards worked more than once. Filter by project, running, delivered or stopped. Three views over the same filter: **List**, **Board** (by outcome) and **Timeline** (the last seven days with Runs, as day lanes).
- **Planner**: one day at a time, a row per project and a bar per Run on an hour axis, with the time it waited for you striped and a line for now; the sentence above it says how many Runs ran, how long something was running, and how many ran at the same time. A Run left open without activity ends at its last activity instead of filling the day.
- **Specbook**: see below. Filter by project; a project without a specbook can link one you already added.
- **Timeline**: the project plan against what ran. Import it once in the project folder with `ael timeline import plan.xlsx [--sheet <name>]` (or a `.csv`); it is written to `.ai-engineering-loop/timeline.json` with only the file name, not its path. The importer finds the header row itself in the first 15 rows (Task/Pekerjaan, Start/Mulai, End/Selesai, and optional PIC/Owner, Issue/Card, Phase/Epic/Modul) and reads Excel dates, `YYYY-MM-DD`, `dd/mm/yyyy` and "12 Nov 2026" / "12 Agustus 2026"; a row with a name and no dates becomes a phase heading, rows ending before they start are swapped and noted. Each row shows its plan bar and an actual bar from the Runs that worked on it: linked by the issue number (certain) or, without one, by at least two shared title words (marked **check match**). Status is Done, In progress or Not started, with days late against the planned end; a row that is due and not started counts as late. Weeks or Months zoom, a line for today; click a row to open its latest Run. `ael timeline show [--json]` prints the same; `GET /api/timeline?project=`.
- **Reports**: eight numbers for the last 7 days, each against the median of the four 7-day windows before, with a sparkline and a plain sentence ("Cycle time in the last 7 days: 31 min, down from 39 min, which is better."). Lead time (card created → its last delivered Run; only cards whose creation time Studio has seen), cycle time (Run start → delivery, median), waiting on you (median per finished Run), first-pass rate (delivered Runs with one iteration), iterations per Run, blocking findings per Run, rework (cards with more than one Run) and throughput (Runs delivered). A summary lists up to three changes with at least three samples, worse ones first; a table shows every window. Filter by project and 4, 8 or 12 weeks; **Markdown** and **CSV** download the same report (`GET /api/reports?project=&weeks=`, `GET /api/reports/export?format=md|csv`). Computed in Node from the run log and the inbox; no model is called.
- **Projects**: each watched project with its current Run, counts and its specbook; **Add project** scans your development folder and sets a repository up with `ael init` in the background.
- **Run drawer** (open any Run): outcome and stage dots, start and finish with weekday and date, time per stage and time waiting for you, card, merge request, Judge verdict and findings, the Goal, and the order sketch while a Goal waits for Freeze. Technical fields (run id, state, tier, branch, agent host and model, receipt, card source) are behind **Show advanced**. **Cancel Run** (also on the Needs you card) asks for a reason and follows the rules of `ael run --abandon`: your name is recorded, the Run moves to Cancelled and nothing is deleted; a Run with activity in the last minutes needs a second **Cancel anyway**; an UNATTENDED Run is refused (use the CLI with `--yes`). A Run that already finished but still holds an unanswered question (for example one asked after delivery) can be cancelled too: Studio closes that question with your reason and leaves the Run's state as it is. Each cancel is written to the audit log.

Keyboard: `⌘K` or `/` opens search across Runs, cards, projects and pages; `g` then `s`, `i`, `r` or `p` jumps to a page; `n` opens the oldest wait; `Esc` closes the top layer. Motion follows `studio/DESIGN.md` §6 (GSAP, transform and opacity only); with `prefers-reduced-motion` every animation is skipped and the final state shows at once.

## Workspace: cards, run log, audit

- **Run log.** Every Run becomes one readable record built from its own files: when it started and ended, time spent in each stage (from the gate times in `state.json`), time spent waiting for you (freeze and other questions, and delivery approval), iterations, the last Judge verdict, findings (total and blocking), the merge request from `delivery.json`, and the agent host and model when the receipt names them. Records are cached until the Run's `state.json` or `events.jsonl` changes. `GET /api/runs` (optional `?project=<id>&limit=<n>`).
- **Run ↔ card.** `ael run --issue <n|#n|issue url> "<task>"` stores the card on the Run (`state.json` `card`). Runs without it are matched from `#n` in the task, an issue number in the branch name, or `Refs #n` in the delivery summary, and are marked `inferred`. A card that was worked more than once lists every Run.
- **GitLab inbox.** While Studio runs, it polls GitLab every 2 minutes through your own `glab` login (no token in AEL): the open issues assigned to you in every registered project whose `origin` is a GitLab host. The first poll only records what is already there. Later, a new card, or a card moved into a watched column, is an inbox event and an OS notification; after Studio was off, the catch-up sends one summary ("3 new cards since Mon 21:00"). Watched columns are board labels per project in `~/.ai-engineering-loop/config.json`: `{ "studio": { "gitlab": { "projects": { "group/repo": { "columns": ["To Do", "Doing"] } } } } }`; no list means every assigned card. `"enabled": false` stops polling. The inbox lives in `~/.ai-engineering-loop/studio/inbox.json` (private). `GET /api/inbox`, `POST /api/inbox/refresh`, `POST /api/inbox/read`.
- **Card actions.** Studio can comment on a card, move it to another board column (label), assign you (keeping the other assignees) or link a merge request (a `Related to !n` note). Each action is previewed first: `POST /api/cards/preview` returns what will be sent and a signed confirmation that expires after 10 minutes; `POST /api/cards/action` sends only that previewed payload. Studio never edits a card description and never closes a card. Every write, successful or not, is appended to `~/.ai-engineering-loop/studio/audit.jsonl` (`GET /api/audit`).
- **Specbook.** A specbook is a folder of Markdown specs (requirements, FSDs, test scenarios) registered once per machine: `ael specbook add <folder> [--name <n>] [--project <path>]`, or **Add** on the Specbook page, which offers spec folders found inside your registered projects. Studio indexes it without AI: each document's kind (from its folder: requirement, fsd, test, decision, other), title, `Status:`, headings, Feature IDs (`**Feature ID:** MDAA-001` and codes like `MDAA-001`), test ids (`TS-12`), gap ids (`GAP-044`), routes in backticks and links to other documents. The index lives in `~/.ai-engineering-loop/specbooks/<id>/index.json` and is rebuilt only when a file is added, removed or changed. The Specbook page lists documents by kind, searches titles, headings and ids, and shows a document with its contents, the GitLab cards that match it and the documents that link to it. Cards are matched to specs by shared ids and title words (a weak match is not shown), so a card drawer lists its specs. For agents, the cheap way to use the specbook as the source of truth is `ael specbook find "<words or ids>"` (paths and headings only) and `ael specbook show <path> --section <heading>` (one section), instead of reading whole files. A specbook belongs to the projects you link (`--project`, or **Link** in Studio) and to the project it sits inside. `GET /api/specbooks` (with each specbook's project ids; folder paths are not sent), `POST /api/specbooks`, `POST /api/specbooks/:id/projects {projectId, link}`, `GET /api/specbooks/candidates`, `GET /api/specbooks/:id/doc?path=`, `GET /api/specbooks/:id/search?q=`.
- **Add a project.** `GET /api/projects/candidates` lists git repositories under the scan roots (default `~/Development`, three levels; set `studio.scanRoots`) that are not registered yet. `POST /api/projects/init {"path"}` runs `ael init` in that folder in the background; `GET /api/projects/init` shows each job and the end of its log. Studio never starts an agent.

Studio polls the registered projects every 2 s and pushes a `projects` snapshot over server-sent events only when something changed. Each poll walks a Run's directory once to refuse symlinks that leave `.ai-engineering-loop/`. Studio's page is sent with an `ETag` and `cache-control: no-cache`, so a reload revalidates and picks up a new build; its content-hashed `assets/` files (JS, CSS, fonts) are cached for a year (`private, max-age=31536000, immutable`) and also answer `304 Not Modified` to a matching `ETag`; files of 1 KiB or more are brotli- or gzip-compressed when the browser accepts it. API responses stay `no-store`.

## Freeze

A Run whose Goal draft waits for approval shows **Freeze as &lt;name&gt;** in the project list and in the Run view. The freeze question that `goal draft` posts is shown as this Freeze wait, not as an agent question; any other pending question still shows as a question. A Freeze from Studio, or a repeat `goal freeze` of an already frozen draft, answers that freeze question, so the Run stops waiting. A repeat `goal freeze` still refuses an agent-like `--by` and records nothing. The name is `studioActor` from `~/.ai-engineering-loop/config.json`, else git `user.name`, else the OS user name. If that name does not pass the human-actor check, Studio asks for a name once and stores it (`PUT /api/me`).

Freeze works in both `goalFreeze` modes. It records `goal.approval: "studio"`. Studio sends the content hash of the draft you saw (the list button carries the hash it was rendered with); if the draft changed since, the freeze is refused (409) and the view reloads. In the default `host-question` mode the agent may be asking Freeze/Revise in the host at the same time: whichever answer comes first wins. `goal freeze` is idempotent: when the same draft is already frozen it succeeds with `alreadyFrozen: true` and the original approval channel and actor, and the agent continues. A frozen Goal whose hash differs from the draft still fails.

### Look before you freeze

When the draft waiting for Freeze has a `flow` and `freeze_diagram` in `.ai-engineering-loop/workflow.md` is not `off`, Studio offers **Look at the order sketch** at the guest table, next to the Freeze chip, and as **Sketch** in the project list. It opens a sheet with the diagram views as tabs (State, Storyboard, Lanes; the recommended one first, as `goal draft` ranks them in `diagramOptions`), the counts ("3 undecided, 1 hotspot, 2 side effects"), the line "To change the Goal, answer Revise in your agent host." and **Freeze as &lt;name&gt;** at the bottom, which sends the same `expectedHash` as every other Freeze; a successful Freeze turns the button into a green check with one soft pulse before the view refreshes. Studio has no Revise button. The sheet opens at once: while a Run waits for Freeze, Studio already loads the recommended view in the background, shows a skeleton until a view has loaded, keeps one iframe per visited tab, and loads the other tabs when the browser is idle. Diagram URLs carry the draft's content hash (`&rev=<hash>`); the server lets the browser cache such a URL only while that hash is the current draft, and serves every other request with `no-store`. The diagram is the same page `goal diagram` writes, rendered on request and never saved (`runs/<id>/diagrams` is not touched). It loads in a sandboxed iframe from `GET /api/projects/:id/runs/:runId/goal/diagram?view=…`, served with its own Content-Security-Policy: no scripts, only its one inline stylesheet allowed by hash, `frame-ancestors 'self'`, and `sandbox`.

## Notifications

When a Run starts waiting for a human, Studio sends one OS notification: title `AEL: <project>`, body `Goal waiting for Freeze`, `Delivery waiting for approval` or `Agent has a question`. The same wait never notifies twice; waits already open when Studio starts do not notify, so a restart does not repeat them; routine progress never notifies. macOS uses `osascript`, Linux uses `notify-send` when it is installed (looked up once per Studio process), other systems get none. The notifier runs asynchronously with a 5 s timeout, so a stuck notifier never blocks Studio. The text never contains file contents. Turn it off with `--no-notify`.

## HTTP API

| Endpoint | Purpose |
|---|---|
| `GET /healthz` | `{ app: "ael-studio", pid }`, no session needed; used to detect a running instance. |
| `GET /api/projects` | Every registry project with its current Run and worktree Runs, summarised. |
| `GET /api/projects/:id/runs/:runId` | One Run's detail (summary, ring, Goal markdown and hash, findings, PR, receipt, assumptions; `diagramOptions` and `flowCounts` while a draft with a flow waits for Freeze). |
| `GET /api/projects/:id/runs/:runId/goal/diagram?view=state\|storyboard\|lanes` | The draft's diagram page (read-only, sandboxed CSP). 400 for an unknown view, 404 without a draft, a flow, or with `freeze_diagram: off`. |
| `GET /api/me`, `PUT /api/me` | The Freeze actor and the diners; `PUT { actor }` stores a valid human name. |
| `POST /api/projects/:id/runs/:runId/goal/freeze` | Freeze. Body `{ expectedHash }` is required. |
| `POST /api/projects/:id/runs/:runId/cancel` | Cancel a Run. Body `{ reason, forceLive? }`; same rules as `run --abandon`; audited. |
| `GET /api/events` | Server-sent events: `projects` snapshots and `ping`. |

Every other `/api/*` path returns 404.

## What was removed, and where it lives now

The old per-project Workflow Studio (up to 2.17) was a control panel. Its controls are gone; do these things in the agent host or the CLI:

| Removed from Studio | Use instead |
|---|---|
| Wiring and recipe editor, layout save | Recipe files and `ael recipe create\|clone\|install` |
| Node start / complete / fail / approve / retry | The agent host runs the loop (`node`, `gate` commands) |
| Run create, cancel, duplicate | The agent host (`ael run`), `ael run --abandon` |
| Goal edit and unfreeze | The agent host (`ael goal draft`, Revise in the host question) |
| Answering agent questions, decisions | The host's question buttons |
| Delivery adapter select | `ael generate-adapter --type standard\|github\|gitlab\|dot` |
| Loop-limit changes | Loop Group limits in recipe files |
| Per-project `<project>/.ai-engineering-loop/studio.json` | The machine file `~/.ai-engineering-loop/studio.json` |
