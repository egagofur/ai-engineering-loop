# AEL Studio — DESIGN.md

The design spec for AEL Studio. The shell and the visual language follow the
layout of one reference dashboard (Software Factory V2, see §0) and map it onto
AEL's own data: projects, Runs, the six loop stages, waits, Freeze, findings,
PRs and run history. Studio stays a local window on Runs; it does not run
agents (`core/local-workflow-studio.md`).

Read §0 before building anything. §1–§7 describe the design language. §8 says
what each area of Studio shows. §9 covers how to build it inside AEL's
constraints. §10 is the acceptance list.

The revamp lands in phases. Phase 1 (this version) is the shell, the tokens
and the type; the pages keep their contents and pick up the new tokens.
Later phases: Runs board by loop stage and a full Run page (phase 2), a
one-at-a-time Inbox and a new Home (phase 3), Usage, Health and Activity
(phase 4). Sections that still describe the earlier bento dashboard say so.

---

## 0. Reference and licence

| | |
|---|---|
| Reference | `https://github.com/ski043/marshal-factory-v2` ("Software Factory V2"), its README screenshots and `apps/web` |
| Licence | MIT, © 2026 Jan Marshal |
| Its stack | Next.js 16, React 19, Tailwind 4, coss ui on Base UI, lucide icons, Geist |
| What it is | A hosted factory that runs coding agents in sandboxes and opens PRs. Only its dashboard's layout and flows are the reference here. |

**Rules for using this spec:**

1. **Same layout language, our own code.** Studio's components are written in
   Svelte for AEL. Do not copy the reference's React components, CSS, images,
   copy text, demo data, name or logo into the repo. The MIT licence would
   allow code reuse with its notice, but the stacks differ and Studio ships no
   runtime dependencies.
2. **Reference screenshots stay out of the repo.**
3. **Geist is fine to ship.** It is SIL OFL 1.1 (`@fontsource-variable/geist`).
   Self-host it, because Studio's CSP allows no remote fonts.
4. **Not carried over:** starting jobs from a composer, steering or taking
   over an agent, merging PRs, auth and teams. Studio watches Runs that a host
   runs; Freeze and Cancel stay its only Run writes.

---

## 1. Design principles

1. **A calm, neutral canvas.** White ground (near-black in dark), white cards
   held by a 1px hairline and a barely-there shadow. Hierarchy comes from
   weight and spacing, not from coloured surfaces.
2. **One brand colour, used with intent.** AEL orange fills the primary button
   and marks what needs you (waits, the active nav marker, badges). Text on
   orange is ink. Everything else is ink on paper plus state colours.
3. **The loop has colours.** Each of the six stages has its own token
   (`--stage-*`) for dots, column heads and chips, so a Run's place in the
   loop reads at a glance.
4. **Navigation you can predict.** A left sidebar with fixed groups (Work,
   Insight, Knowledge, Configure), a breadcrumb bar on top, a status bar at the
   bottom. The page in the middle is the only thing that changes.
5. **Keyboard first, and it says so.** The status bar lists the keys that work
   on the current page. `⌘K` everywhere, `[` folds the sidebar.
6. **Quiet motion.** Motion confirms a change (a page slides in, a count
   updates). No tilting tiles or highlighter marks. Reduced motion stays
   first-class (§6.9).

---

## 2. Foundations

### 2.1 Colour tokens

All values live in `tokens.css`: light first, then the dark override (both
`[data-theme="dark"]` and the system preference). Components use only these
names.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#ffffff` | `#0a0a0a` | page ground, header, status bar |
| `--sidebar` | `#fafafa` | `#0f0f10` | sidebar ground |
| `--card` | `#ffffff` | `#121213` | card, drawer, modal |
| `--card-2` | `#f4f4f5` | `#1a1a1c` | hover fill, active nav item, segmented track |
| `--raised` | `#ffffff` | `#161618` | inputs, chips, icon buttons |
| `--well` | `#ececee` | `#26262a` | meter and bar tracks, avatar |
| `--ink` / `--ink-2` | `#0a0a0a` / `#27272a` | `#ededed` / `#d4d4d8` | text |
| `--muted` | `#6b6b70` | `#a3a3a8` | captions, group headings (5.3:1 on white) |
| `--line` / `--line-2` | 8% / 14% ink | 8% / 14% white | hairlines |
| `--accent` | `#0a0a0a` | `#ededed` | ink fills: bars, segmented thumb on ink cards |
| `--primary` / `--primary-ink` | `#fc6404` / `#0a0a0a` | same | primary button (ink on orange is 6.6:1) |
| `--brand` / `--brand-soft` | `#fc6404` / 12% | same | needs you: badge, needs-you pill, nav marker, waiting dot |
| `--good` `--warn` `--bad` `--info` (+ `-soft`) | green, amber, red, blue | lighter tints | state |
| `--stage-goal` … `--stage-deliver` | violet, cyan, amber, pink, indigo, green | lighter tints | the six loop stages |
| `--ink-card*` | near-black panel | same | the remaining ink cards on Home (phase 3 removes them) |

### 2.2 Typography

- Font: **Geist** variable (`"Geist Variable"`), fallback
  `system-ui, -apple-system, "Segoe UI", sans-serif`. Monospace for ids and
  commands: the system mono stack.
- Body 14px/1.45, weight 500, `tabular-nums`, antialiased.
- Scale (px): `2xs 11 · xs 12 · sm 12.5 · md 13.5 · base 14 · lg 15 · xl 17 · 2xl 20 · 3xl 22 · 4xl 26 · hero 40`.

| Role | Size | Weight |
|---|---|---|
| Page title `h1` | 22px, −0.02em | 600 |
| Breadcrumb | 14px, current page in ink | 600 |
| Card title | 15px | 600 |
| Nav item | 13.5px (current 600) | 500 |
| Nav group heading | 12px muted | 500 |
| Button | 13.5px (sm 12.5px) | 600 |
| Status bar, key hints | 12px muted | 500 |

### 2.3 Spacing, radius, elevation

- Grid gap `16px` (10px on phones). Max content width `1480px`. Page padding
  `24px 28px 40px`.
- Shell sizes: sidebar `248px` (`--side-w`), rail `60px` (`--rail-w`), header
  `52px` (`--head-h`), status bar `34px` (`--bar-h`).
- Radius: `sm 6 · md 8 (buttons, nav items, inputs) · row 10 · lg 12 (cards) ·
  xl 14 (drawer, modal)` and `99px` only for chips, badges and the needs-you
  pill.
- Elevation: a 1px hairline plus `--shadow` (`0 1px 2px`, 4% ink). Overlays use
  `--shadow-lg`. The primary button has only a 1px shadow.

### 2.4 Icons, avatars, focus

- **Icons:** 1.7px stroke, round caps and joins, `fill: none`,
  `stroke: currentColor`. Sizes 16 / 20 / 24 (`sm / default / lg`). Use a small
  in-repo SVG sprite rather than an icon library.
- **Avatars:** circles with initials. Sizes 26 / 34 / 48 / 72. Stacks overlap
  by 6px, with a 2px ring in the card colour.
- **Online dot:** sits bottom-right, green.
- **Focus:** `:focus-visible` uses a 2px ink outline with 2px offset and 8px
  radius. Under `prefers-contrast: more` it becomes 3px and hairlines become
  1.5px. Under `forced-colors` the pills and thumbs use `Highlight`.

---

## 3. Layout

### 3.1 App shell (desktop ≥1101px)

```
┌─ sidebar 248 ─┬──────────────────────────────────────────────────────┐
│ ● AEL Studio  │ Work › Runs                              ● 2 need you │ header 52, sticky
│ ⌕ Search ⌘ K  ├──────────────────────────────────────────────────────┤
│ Work          │ Runs                                                  │
│ ▌Home      2  │ 3 Runs today · 1 waiting for you                     │ page head
│  Inbox     4  │                                                       │
│  Runs         │ (page content)                                        │
│  Tasks        │                                                       │
│ Insight       │                                                       │
│  Reports …    │                                                       │
│ Knowledge     │                                                       │
│ Configure     ├──────────────────────────────────────────────────────┤
│ (E) Ega  ◐ ▯  │ ⌘K search  G S I R P go to  N oldest wait  [ sidebar  ● Live · 2 running │ status bar 34, sticky
└───────────────┴──────────────────────────────────────────────────────┘
```

- **Sidebar** (`Sidebar.svelte`, `.side`). Sticky, full height, `--sidebar`
  ground with a hairline on its right.
  - Brand: the AEL bot (28px) and "AEL Studio".
  - Search row: icon, "Search", `⌘` `K` keycaps; opens the Finder.
  - Groups from `NAV_GROUPS` in `router.svelte.js`: **Work** (Home, Inbox,
    Runs, Tasks, Activity), **Insight** (Reports, Usage, Planner, Timeline),
    **Knowledge** (Specbook), **Configure** (Projects, Health).
  - Item: 34px, icon 16px, label 13.5px. Hover and current use `--card-2`; the
    current item is 600 and has a 2px `--brand` marker on the sidebar's left
    edge. Counts sit on the right: Home shows the number of waits on a brand
    badge, Inbox the unread cards in muted text.
  - Foot: your initial and name (the Freeze actor), the theme switch and the
    collapse button.
  - **Rail.** `[` or the collapse button folds the sidebar to 60px of icons;
    each item keeps its accessible name and shows its label as a tip. The
    choice is kept in `localStorage` (`ael:sidebar`). Tablets (761–1100px)
    always show the rail.
- **Header** (`AppHeader.svelte`, `.head`). Sticky, 52px, hairline below.
  Breadcrumb `group › page`. On the right a **needs-you pill** ("2 need you",
  brand tint with a breathing brand dot) opens the oldest wait; hidden at zero.
- **Page.** Page head (§4.3), then the page's own content.
- **Status bar** (`StatusBar.svelte`, `.sbar`). Sticky at the bottom, 34px,
  hairline above. Left: the keys that work (keycaps plus a word). Right: the
  connection (Live, Connecting, Offline with the live dot) and "n running ·
  n waiting".

### 3.2 Breakpoints

| Width | Changes |
|---|---|
| 761–1100 | Sidebar shows as the rail. |
| ≤999 | Bento cards on Home span 12. |
| ≤760 (phone) | No sidebar and no status bar. The header carries the bot, the breadcrumb, the needs-you pill, search and the theme switch. Pages move to the floating tab bar at the bottom (four pages plus More). Drawers and modals become bottom sheets. Tap targets are at least 44px. |

---

## 4. Components (one by one)

Every entry gives its anatomy, sizes, states and behaviour. Motion is in §6.
§4.4–§4.14 describe the Home dashboard as it is until phase 3 replaces it;
they now use the tokens and radii of §2.

### 4.1 Sidebar navigation (`snav`)
See §3.1. One link per page, `aria-current="page"` on the current one, the
count's exact value in the link's accessible name when it is shown as `99+`.

### 4.2 Buttons and keys
- **Button (`btn`).** 36px (sm 30px), radius 8, 13.5px/600. Default is a
  raised surface with a hairline; **primary** is `--primary` with ink text;
  **brand** is the needs-you variant; **ghost** has no surface; **danger**
  uses `--bad` text.
- **Icon button (`ibtn`).** 36px square (sm 30px), radius 8. Flat variant for
  the sidebar foot and the header.
- **Keycap (`kbd`).** 22px (20px in the status bar), radius 6, 11px/600 on
  `--card-2` with a hairline.

### 4.3 Page head
- Flex row aligned to the bottom, wraps. Left: the title (22px/600) and one
  sentence of live facts in muted text that may end in a link to the most
  urgent queue. Right: the page's actions.
- No highlighter mark. The title's letters still rise in on the first visit
  (§6.3); its accessible name is the plain title.

### 4.4 KPI tile
- 124px minimum height, radius 24, padding `16px 18px 14px`, a flex column.
- **Label:** 17px icon plus 12.5px/600, muted.
- **Value:** 22px/600 with an optional muted suffix.
- **Foot:** sits at the bottom (`margin-top: auto`), 12px/600. It holds one of:
  - a caption,
  - mini chips (22px pill, 11px/700),
  - a sparkline (92×30, 1.8px stroke plus a 12% area fill, current colour),
  - a delta pill (good or bad colour on its soft tint).
- **Variants:** paper (`--card`) or **ink** (`--ink-card`, light text, inverted
  sparkline). The first KPI is ink.

### 4.5 Card
- **Shell:** `--card`, radius 24, hairline plus `--shadow`, padding
  `18 20 20`. Variants:
  - `flush` (padding 0),
  - `ink` (`--ink-card`, ink-card text and lines),
  - `well` (`--card-2`, hairline only).
- **Card head (`chead`):** a flex row, 32px minimum height, 14px margin below.
  It holds a title block (15px/600 title plus 12.5px muted subtitle) and, on
  the right, optional segmented control, small button (34px pill) or small
  icon button (32–34px). On phones a segmented control drops to its own
  full-width row.

### 4.6 Segmented control (`seg`)
- Track: `--card-2`, hairline, radius 99, 3px padding.
- Buttons: 30px tall, padding `0 13px`, 12.5px/600 muted; the pressed one is
  `--ink`.
- The thumb uses the same clip-path inset technique as the nav pill, with a
  raised fill and a soft drop shadow. The accent variant uses an accent thumb.

### 4.7 Timeline (the hero card, "Today on the floor")
- Grid: a sticky name column (118px compact or 160px), then a track at least
  640/780px wide. A 40px header row holds the hour labels (11px/600 muted,
  centred on their tick; the first is left-aligned, the last right-aligned).
- **Rows:** about 46px each, with a 1px top hairline. The name cell holds an
  avatar plus the name in 13.5px/600. Vertical hour lines are 1px `--line`.
  Hovering a row tints it with `--card-3`.
- **Bar:**
  - Shape: a 32px (compact) or 40px pill, minimum width 22, absolutely placed
    by start and duration.
  - Inside: a 24–30px icon disc on a 14% white tint, then two lines of text
    (12.5px/600 title, 11px subtitle at 72%), then an optional guests counter.
    A progress overlay at 16% white shows elapsed time.
  - States:
    - default: accent fill with a soft shadow,
    - `is-maybe`: raised fill with a 1.5px hairline (a pencilled session),
    - `is-done`: `--well` fill in muted text with no shadow,
    - `is-drag`: grabbing cursor and `--shadow-lg`.
  - Width variants: `is-short` (<150px) hides the subtitle and guests;
    `is-tiny` (<80px) hides all text.
- **Dependency links:** SVG elbow paths, 1.4px ink stroke at 55%, with an
  arrow marker. They connect a parent bar's end to the follower's start.
- **"Now" marker:**
  - Line: 2px ink, running from 8px above the grid to the bottom.
  - Label: a pill holding the time (`10:28`) in 11px/700 on ink.
  - Position: the track scrolls so the now-line sits about 120px from the left
    on load.
- **Drag ghost:** an ink tooltip above the bar showing the new time while it
  is dragged.

### 4.8 "Next up" ink card
- Header: "Next up" plus the user's first name, and a **live dot** on the
  right (8px; a breathing 16px halo, 2s loop).
- **Hero sub-panel:** 6% white fill, ink-card hairline, radius 20, 14px
  padding. It holds:
  - when: "In 36 min" or "On now · 12 min left", 12.5px muted;
  - title: 22px/600;
  - meta: icon, time range and project, 12.5px muted;
  - foot: an avatar stack on the left, buttons on the right (`+15 min` as a
    ghost-ink pill and `Open` as a light pill).
- **"After that" list:** an eyebrow label, then rows of 56px. Each row holds a
  time (13.5px/700, at least 42px wide), a two-line title block and a
  chevron; hover gives a 6% white fill.
- **Empty state:** a check icon, "Nothing else today" and one line of
  explanation.

### 4.9 Progress card
- A hero figure (46px) with a muted unit.
- Discipline rows: a 10px dot, the name, a right-aligned percentage, and
  underneath a 6px bar (well track, ink fill set by `--f`).
- A two-series wave chart (billable vs logged, 64px tall) plus a legend.

### 4.10 Project list rows (`prow`)
- Grid `1fr auto 42px 92px`, padding 10, radius 16, hover `--card-2`.
- Columns: a two-line name, **stage dots**, a bold right-aligned percentage,
  and the due date (12px muted, turning ink when it is less than 7 days away).
- **Stage dots (`sdots`).** Six 8px circles, 7px apart, joined by a 1px
  hairline behind them.
  - done: solid ink;
  - now: card fill with a 2px ink ring and a 3px faint halo;
  - pending: card fill with a 1.5px hairline ring.

  > This component is AEL's six-stage loop, almost exactly. It is the most
  > important pattern to carry over.

### 4.11 Ink feature card ("Latest drawing")
- An ink card with a tag pill top-right (24px, 12% white, 11px/700).
- A framed preview (radius 18, 6px padding, 4% white fill) that draws its
  lines on mount.
- File meta, then an author row above an ink-card hairline.

### 4.12 Load rows ("Who has room")
- Grid `26px 128px 1fr 96px`: avatar, name, a 10px pill bar, and a figure
  (13.5px/700 with a muted `/ total`).
- The bar fill is ink. It turns `--warn` above 90% and `--bad` above 100%.
- Rows are buttons with a `--card-2` hover.

### 4.13 File rows (`frow`)
- Raised pill row, radius 16, hairline, padding `9px 10px`.
- Contents: a 34px ink icon tile (radius 10), a two-line title, and a size
  (12px muted).
- Rows stack with a 6px gap.

### 4.14 Overlays
- **Scrim:** `#14120e5c` (warm black at 36%).
- **Drawer:**
  - Floating panel: 10px from top, right and bottom; width `min(480px, 100vw − 20px)`; radius 28; `--shadow-lg` plus hairline.
  - Head: 24px title (drag handle on phones), a muted subtitle and a close
    button.
  - Body: scrolls. Sections are separated by uppercase eyebrows.
  - Foot: actions, right-aligned.
- **Modal:**
  - Centred; 500px (760 wide variant); radius 28.
  - Grows from its own centre, no overshoot (§6.6).
  - Becomes a bottom sheet on phones.
- **Popover (`pop`):**
  - Anchored under its trigger.
  - Grows from the trigger (`transform-origin` set at the anchor).
  - Closes on outside pointerdown or Esc.
- **Finder (`⌘K`):**
  - Box: 620px wide at 12vh from the top, radius 18.
  - Input row: 60px, 17px text.
  - Groups: under uppercase eyebrows.
  - Items: 34px icon tile plus two lines plus an arrow; the selected item is
    filled `--card-2`.
  - Footer: key hints (`↑↓ move · ↵ open`).
  - Keyboard: arrows move the selection, Enter runs it, typing filters.
- **Toast:**
  - Ink pill (`--black`), radius 99, bottom centre, at most 440px wide,
    `--shadow-lg`.
  - Contents: a check icon, a message and an optional `Undo` (30px, 14% white).
    The warning variant uses a warn-coloured icon.
  - Can be swiped down to dismiss, with rubber-band resistance going up.
- **Tooltip:**
  - Ink pill, 9px radius, 12.5px/600, placed 10px below its trigger.
  - Shown for `[data-tip]` in the top bar only. Hidden on phones, and hidden
    where the label is already visible.

---

### 4.15 Run page (`#/run?project=…&id=…`)
A page of its own for one Run, opened from the Runs list, board and
timeline, and from **Open page** in the Run drawer. It is a subpage of Runs:
the sidebar keeps Runs marked, the breadcrumb reads `Work › Runs › <Run>`,
and `Esc` goes back to Runs.
- **Left, Loop** (sticky): a meter of stages reached, then the six stages as
  a stepper. Done is a green check with the stage's time, now has a ring in
  the stage colour (brand when it waits for you, with what it waits for),
  pending is an empty ring, skipped a muted dash. Under it: elapsed,
  iteration, tier, agent host and model, time waited for you.
- **Middle, What happened**: one row per gate from the Run's history, with
  the time since the Run started, the event in words ("Goal frozen", "Sent
  back for another Build"), the date, who did it and the gate. A dot in the
  stage colour; a Judge send-back is amber. While the Run is open, a last row
  says "Agent working" (or "Waiting for you") with the stage and elapsed.
  Studio reads the Run again every 5 s while it is open and the tab shows.
- **Right, Output** (sticky): a Needs-you card with Freeze when the Goal
  waits, the pull request (branch, link, Judge verdict, receipt), the
  findings (blocking first, severity, scenario, location), unconfirmed
  assumptions, and Cancel Run while the Run is open.
- Below: What changed and the Goal, as in the drawer.
- Reflow: ≤1279px the output moves under the two columns; ≤999px one column.

### 4.16 Runs board by loop stage
Columns Goal, Build, Verify, Review, Judge, Deliver for open Runs (from the
Run's state), then **Needs you** (a Run with an unanswered wait, from the run
log or the live project scan), **Delivered**, and **Stopped** (Reported,
Escalated, Cancelled; shown only when it has Runs). Each head has a dot in
its stage colour and a count. A card: the end of the run id and the agent
host · model, the title, then a status tag (Working, Needs you, Delivered…),
iterations when more than one, blocking findings, the card number and the
duration. `J`/`K` (or ↑/↓) move within a column, `H`/`L` (or ←/→) across
columns (empty ones are skipped), `Enter` opens the Run page. The status bar
lists these keys on the board.

### 4.17 Home hero and composer
Home opens on a centred hero: the AEL bot, a greeting ("Good afternoon, Ega"
with the Freeze actor's name), one line of facts (date, Runs moving,
delivered this week, cards for you, and "n waiting for you" linking to the
Inbox), then a **composer**: a text box "Describe a change…", under it the
`ael run "<task>"` command it writes (quoted for a POSIX shell) and **Copy
command**, then starter chips (Fix a bug, Add tests, Build a feature, Upgrade
a dependency) that prefill the box. Studio never starts a Run, and the
composer says so: you paste the command in your agent host, in the project
folder. Below the hero the grid keeps On the loop, Needs you (a plain card
with a brand outline when something waits), Projects, Recent Runs, Where the
time went and Your cards. The KPI tiles are gone; their numbers are in the
facts line. Runs open on the Run page.

### 4.18 Inbox queue
The Inbox opens on **Needs you** (route `#/inbox`, or `?view=cards` and
`?view=activity` for the other two views). It shows one item at a time:
- Head: "Needs you" and "n need you · oldest 6m"; a row of age chips, one
  per item (brand tint for a Run's wait, blue for a card), the current one
  with its label.
- Item: icon, "what · project", the title, its age; a sentence on what it
  means; the run id or card key and **Open Run**.
- Foot: **Later** (`J`), **Mark read** (`N`, cards only: a Run's wait ends
  only when you answer it) and the main action (`Y`): Freeze for a Goal
  waiting to be frozen, Open Run for a question or a delivery approval
  (answered in the agent host), Open card for a card.
- Order: Run waits first, oldest first, then unread card activity.

### 4.19 Usage
Tokens from each project's usage ledger (`.ai-engineering-loop/usage`,
written by `ael budget record`), for 7, 30 or 90 days and one project or
all. Counts only: Studio knows no prices, and a Run without a ledger entry
is not recorded, never zero.
- **Total**: the big number, input / output / read from cache, and a share
  bar per role (Maker, Review, Judge, Verification, Not labelled).
- **By day**: one bar per UTC day, the day's tokens and Runs as a tip.
- **By model** and **By project** as tables; **Runs that used the most** as
  rows that open the Run page.

### 4.20 Health
One card per thing Studio depends on, each with a state dot, a value and a
sentence that says what is fine or what to do: **Live updates** (the event
stream, how often projects are read, open tabs), **Projects** (watched,
worktrees, missing folders), **GitLab inbox** (last check, failed sources,
cards) and **Notifications** (on, or off because of `--no-notify`). The head
names the AEL and Node versions and the uptime. Read again every 10 s.

### 4.21 Activity
One feed, newest first and grouped by day: Runs started and how they ended,
waits asked and answered, new and moved cards, and what was done in Studio
(Freeze, Cancel, card actions, from the audit log). A row opens its Run page
or card.

## 5. Live data behaviour

The reference simulates a live studio, and AEL has real live data (SSE
`projects` snapshots). The same rules apply:

- **Count-up.** Every number tweens from its previous value to the new one:
  1.2s, power3.out, formatted on each frame. Use tabular numerals so the width
  never jumps. Under reduced motion the new value is set directly.
- **Flash on change.** A changed value gets:
  - a colour flash from accent back to its normal colour (1s, `--ease`),
  - a tiny bounce (`y −4, scale 1.08 → 0`, 0.55s, back.out(2.4)).

  Direction-aware variants flash `--up` or `--down` for 1.1s.
- **Clock-driven text.** "In 36 min", "10:28 now" and "24 min ago" re-render
  every 30s.
- **Moved items animate to their new place.** A bar whose start changed
  slides there (0.6s, power3.inOut, 60ms delay). Its dependency links redraw
  with the same stroke-draw (0.5s, 0.25s delay).
- **Undoable writes.** Every write shows a toast with `Undo`. *AEL exception:*
  Freeze cannot be undone, so its toast has no Undo (see §8.4).

---

## 6. Motion system

### 6.1 Motion tokens

| Token | Value | Note |
|---|---|---|
| `--ease` (CSS) | `cubic-bezier(.22,1,.36,1)` | quint-out; used by the CSS flash keyframes |
| expo.out | `cubic-bezier(.16,1,.3,1)` | entrances, sheets, bars growing |
| power4.out | `cubic-bezier(.22,1,.36,1)` | split-text title |
| power3.out | `cubic-bezier(.25,1,.5,1)` | rows, count-up, hover lift, magnetic |
| power3.inOut | `cubic-bezier(.76,0,.24,1)` | title mark, pill stretch, moving bars |
| power2.inOut | `cubic-bezier(.65,0,.35,1)` | line draw, theme circle |
| back.out(s) | overshoot; generate as CSS `linear()` from the formula | s = 1.4 KPI · 1.6 dialog · 1.8 toast · 2 popover · 2.4 flash · 3 pop (never on modals) |
| elastic.out(1, .45) | generate as `linear()` | the dropped bar "squish" |
| Duration helper | `d(x) = reducedMotion ? 0 : x` | every entrance and exit goes through it |

Exits are shorter than entrances, roughly 0.15–0.28s against 0.28–0.85s, and ease **out** (power2.out / power3.out): an ease-in exit sits still for its first frames, exactly when the user is watching. No ease-in anywhere in the UI.

### 6.2 Page load choreography (Studio, desktop)

This plays **once per visit**, on the first page shown. Route changes (tab clicks, `g s` / `g i` shortcuts) happen dozens of times a day, so they get only the 320ms view slide: title, tiles, cards, rows and counters render in their final state. `page()` in `motion.js` enforces this.

All times are seconds from mount. "×i" means per-item stagger.

| t | Target | From → To | Dur | Ease |
|---|---|---|---|---|
| 0.00 | Page title letters | yPercent 115, rotate 6° → 0 (each letter clipped by its word box), ×0.022 | 0.85 | power4.out |
| 0.10 | KPI tiles | y 40, rotate ±2.5° (alternating), scale 0.95, opacity 0, ×0.07 | 0.85 | back.out(1.4) |
| 0.10+ | KPI numbers | count up from 0 | 1.20 | power3.out |
| 0.22 | Cards | y 26, scale 0.985, opacity 0, ×0.06 | 0.80 | expo.out |
| 0.60 | Meter bars (`--f`) | scaleX 0 → f, origin left, ×0.04 | 0.95 | expo.out |
| 0.65 | List rows (projects, files, after-that) | y 10, opacity 0, ×0.04 | 0.55 | power3.out |
| 0.90 | Current stage dots | scale 0.6, opacity 0, ×0.03 | 0.60 | back.out(3) |
| ~0.2 | Sparkline and wave strokes | dash-offset draw | 1.10 | power2.inOut |

**Timeline card** (it runs its own timeline once the card has entered; `r` is
the row index, `i` the bar index):

| t | Target | Motion | Dur | Ease |
|---|---|---|---|---|
| 0.00 | Hour labels | y −6, opacity 0, ×0.025 | 0.40 | power3.out |
| 0.05 | Name cells | x −10, opacity 0, ×0.04 | 0.50 | power3.out |
| 0.15 + r·0.06 + i·0.03 | Bars | scaleX 0 → 1 from the left edge, opacity 0 → 1 | 0.75 | expo.out |
| 0.45 + r·0.06 | Bar text | opacity 0 → 1 | 0.35 | — |
| 0.75 + n·0.05 | Dependency links | stroke draw | 0.60 | power2.inOut |
| 0.90 + n·0.05 | Now marker | y −14, opacity 0 | 0.55 | back.out(2) |

Every entrance clears its inline transform and opacity when done, so CSS hover
states work afterwards.

### 6.3 Split-text title
- Wrap each word in a clipping inline-block (`overflow: hidden`, with a
  0.08em bottom bleed so descenders survive).
- Each character is an inline-block that rises from 115% below with a 6° tilt.
- The accessible name is the plain title (`aria-label`), and the letter spans
  are `aria-hidden`.

### 6.4 Stretchy active pill (segmented control, phone tab bar)
- **Shape.** The pill is one shape clipped by `inset(t r b l round R)` and
  tweened as four edge values.
- **Moving right:** the right edge leads (0.20s, power3.out) and the left edge
  trails (0.30s, power3.inOut). The pill stretches across both items, then
  contracts. Moving left mirrors this.
- **Cross axis:** top and bottom move together (0.25s, power3.inOut).
- **No animation on first paint.** It snaps there.
- **Resize:** recompute on resize with a ResizeObserver and after
  `document.fonts.ready`.

### 6.5 Micro-interactions

| Interaction | Spec |
|---|---|
| Magnetic primary button (fine pointer only) | translate toward the pointer by (dx·0.20, dy·0.28), quick 0.5s power3.out; returns to 0 on leave |
| `[data-lift]` cards and rows (fine pointer only) | hover y −4 (0.45s power3.out); leave y 0 (0.5s) |
| Icon pop on state change | scale 0.7 → 1, 0.55s back.out(3) |
| Bell when the unread count rises | rotate keyframes `0, 16, −14, 10, −6, 0°` around the top centre (0.8s, power2.out), plus the badge popping 0.4 → 1 (0.6s back.out(3)) |
| Form error | shake x `0, −8, 7, −5, 3, 0` over 0.42s |
| Live dot | halo opacity 0.10 ↔ 0.45, 2s ease-in-out, infinite |
| Spinner | rotate 360° in 0.7s linear (2.4s under reduced motion) |
| Drag start (after a 4px threshold) | scale 1.03 over 0.2s, plus `is-drag` |
| Drop | scale back to 1 over 0.25s; then on re-render scaleY 0.78 / scaleX 1.025 → 1 over 0.7s elastic.out(1, .45) |
| Notification list items | y 8, opacity 0, ×0.04 after 0.08, 0.45s power3.out |
| Finder results | y 6, ×0.02, first 8 items only |
| Upload progress | scaleX 0 → 1 over 0.9s power2.inOut, then the toast |

### 6.6 Overlays

| Layer | Open | Close |
|---|---|---|
| Scrim | opacity 0 → 1, 0.30s | → 0, 0.22–0.25s |
| Drawer (desktop) | xPercent 104 → 0, 0.60s expo.out; then body children y 14 → 0, 0.5s power3.out, 0.12s delay | → xPercent 104, 0.28s power3.out |
| Drawer (phone) | yPercent 100 → 0 | → yPercent 100 |
| Modal (desktop) | scale 0.95 → 1 and opacity 0 → 1, **origin at its own centre** (a modal is not anchored to a trigger), 0.28s expo.out, no overshoot | scale 0.96 and opacity 0, 0.18s power2.out |
| Modal (phone) | yPercent 100 → 0, 0.55s expo.out | → 100, 0.28s power3.out |
| Popover | scale 0.92, y −6, opacity 0 → rest, origin at the anchor, 0.40s back.out(2) | scale 0.96, opacity 0, 0.15s power2.out |
| Dialog (sign-in style) | y −18, scale 0.97 → rest, 0.45s back.out(1.6) | y −10, scale 0.97, opacity 0, 0.18s power2.in |
| Toast | y 30, scale 0.94, opacity 0 → rest, 0.50s back.out(1.8) | y 16, opacity 0, 0.20s power2.out; dragging down follows the finger 1:1 (upward at 0.2×) and springs back over 0.5s if not dismissed |
| Tooltip | y −4, opacity 0 → rest, 0.25s power3.out | instant |

Layer rules:
- Opening any layer focuses its first field (or `[data-autofocus]`).
- Focus is trapped inside the layer.
- Esc closes the topmost layer.
- Closing returns focus to the element that opened it.

### 6.7 Theme switch
- Uses `document.startViewTransition`. The new root is revealed by a growing
  circle, `clip-path: circle(0 → r at x y)`, centred on the toggle button.
- `r` is the distance to the farthest viewport corner. The animation takes
  0.45s with `cubic-bezier(.65,0,.35,1)` and runs on
  `::view-transition-new(root)`.
- Disable the default root cross-fade with `animation: none` on old, new and
  group.
- Also update `<meta name="theme-color">`.
- Fallback: switch instantly. Under reduced motion, also switch instantly.
- The choice is stored as `light | dark | system`.

### 6.8 Route change
- Order the pages by nav index.
- **Leave:** the whole view fades and slips 10px toward where we came from
  (0.11s, power3.out). One WAAPI animation, no per-card work.
- **Enter:** the new view slides in from 14px on the travel side (0.32s,
  expo.out). The page's own load choreography (§6.2) does **not** run again:
  it plays once per visit.
- **Phones:** a simple fade (y 10, 0.4s) instead of the slide.
- After the swap, scroll to top.

### 6.9 Reduced motion
- Every duration becomes 0 and every entrance renders in its final state.
- Hover lift and magnetic effects are off.
- The theme switch is instant.
- Count-ups set the final value.
- The spinner slows to 2.4s rather than stopping, so progress stays visible.
- The colour flash may remain (it carries meaning without movement).

---

## 7. Behaviour and interaction

### 7.1 Keyboard
| Key | Action |
|---|---|
| `⌘K` / `Ctrl+K`, `/` | open the Finder |
| `g` then letter (within 900ms) | go to a page (`g s` Home, `g i` Inbox, `g r` Runs, `g b` Specbook, `g p` Projects) |
| `n` | open the oldest wait |
| `[` | fold or unfold the sidebar |
| `Esc` | close the topmost layer |

The status bar lists these keys; when a page adds its own (phase 2 and 3:
`J`/`K` to move, `Y`/`N` on Inbox), the status bar shows them on that page.

Shortcuts are ignored while typing in a field, while a modifier is held, or
while a layer is open.

### 7.2 Hover and touch
- Hover effects (lift, magnetic, grip hints) apply only under
  `(hover: hover) and (pointer: fine)`.
- On touch devices bars and rows open on tap ("Tap a session to open it"
  replaces "Drag a session to move it").
- Tooltips appear on pointerover or focusin for `[data-tip]` and hide on out.
  They are skipped on phones and wherever the label is already visible.

### 7.3 Accessibility
- **Landmarks:** `aside.side` (named "Studio") with its `nav`, `header.head` with a breadcrumb `nav`, `main#main`, `footer.sbar`; each card is a `section` with
  `aria-labelledby` pointing at its h2.
- **Timeline bars** are buttons with a full sentence label ("Library massing
  review, Maren Holt, 11:00 to 12:30, Larkhill…").
- **Live regions:** toasts use `aria-live="polite"`; decorative live dots are
  `aria-hidden`.
- **Contrast:** muted text `#6b6b70` on white is about 5.3:1; ink on the
  orange primary is 6.6:1. `prefers-contrast: more` thickens hairlines;
  `forced-colors` maps the current nav item and pills to `Highlight`.

---

## 8. Mapping to AEL Studio

AEL Studio stays **read-only except Freeze** (AGENTS.md, `core/local-workflow-studio.md`).
So every reference behaviour that writes data (drag to move, resize, "+15 min",
Book, Upload, Undo) is dropped or turned into navigation. The 3D kitchen is
**not** carried over: the new Studio is this 2D dashboard. That also removes
the WebGL performance cost.

### 8.1 Information architecture (sidebar)

| Group | Page | AEL content | Source |
|---|---|---|---|
| Work | **Home** (route `#/studio`) | overview dashboard (§8.2 until phase 3) | `/api/projects`, `/api/events`, `/api/runs` |
| Work | **Inbox** | GitLab cards assigned to you, activity | `/api/inbox` |
| Work | **Runs** | every Run: List, Board, Timeline | `/api/runs` |
| Work | **Tasks** | GitLab cards as a board | `/api/inbox` |
| Insight | **Reports**, **Planner**, **Timeline** | flow metrics, the day's lanes, plan against actual | `/api/reports`, `/api/runs`, `/api/timeline` |
| Knowledge | **Specbook** | registered spec folders | `/api/specbooks` |
| Work | **Activity** | everything that happened, newest first | `/api/runs`, `/api/inbox`, `/api/audit` |
| Insight | **Usage** | tokens by day, project, model, role and Run | `/api/usage` |
| Configure | **Projects** | watched projects, Add project | `/api/projects` |
| Configure | **Health** | live updates, projects, GitLab, notifications | `/api/health` |
| Header | needs-you pill | count of waits; opens the oldest | waits |
| Sidebar foot | you, theme, collapse | the Freeze actor | `/api/me` |

### 8.2 Studio page, section by section

| Reference section | AEL section | Data and rules |
|---|---|---|
| Page head "Studio" plus a live sentence | **Studio** — "Tuesday 17 November · 2 Runs need you · 3 findings blocking" (last part links to the wait queue) | waits across projects, findings totals |
| Weather chip `wx` | **Connection chip**: live dot plus "Live" / "Reconnecting…" / "Offline", with "SSE · 2s poll" under it | existing `live` state |
| Primary "Book a session" | **Needs you (n)** opens the first waiting Run's drawer; hidden when n = 0 | waits |
| KPI 1 (ink) "Booked this week" plus sparkline | **Runs live** (count) plus a sparkline of Runs started per day (last 12) | projects and history |
| KPI "Open tasks" plus chips | **Waiting for you** plus chips `n freeze · n approval · n question` | `waiting.kind` |
| KPI "Files this week" | **Findings open** plus foot `n blocking` (bad tint when > 0) | `findings` |
| KPI "Fees, last 3 weeks" | **Delivered this week** plus foot "n passed first time" | history verdicts |
| Hero "Today on the floor" timeline | **On the loop**: rows are projects and their worktree Runs; the x-axis is the **six stages** (Goal · Maker · Verify · Review · Judge · Deliver) instead of hours; each Run is a pill from the stage it started to its current stage; a **"now" marker** sits on the current stage; ITERATE draws a dependency link back from Judge to Maker; segmented control "Everyone / Mine" becomes **"All / Waiting"** | `ring`, `stage`, `iteration`, `worktreeRuns` |
| "Next up" ink card | **Needs you**: hero panel for the oldest wait ("Waiting 4 min" / "Goal waiting for Freeze", task title 22px, project · tier · iteration, actor stack); buttons **Freeze as {actor}** (light pill) and **Look at the sketch** (ghost-ink); "After that" lists the other waits; empty state "Nothing waits for you" | `waiting`, `goalHash`, `sketch` |
| Portfolio progress (46px figure, bars, wave) | **Loop health**: hero % of Runs passing Judge on the first iteration; bars for the share of Runs that reached each stage this week; wave of PASS vs ITERATE per day | history |
| Live projects (`prow` with `sdots`) | **Projects**: name, client line → `project · tier`; **six stage dots** (done / now / pending, plus a skipped style using the dashed hairline); `%` → `iteration i/max`; due → elapsed ("12m"), ink when the Run waits | `ring` statuses |
| Latest drawing (ink, line-draw preview) | **Goal sketch**: the latest flow diagram of a Run waiting for Freeze, in the framed preview; tag = view (`STATE` / `LANES` / `STORYBOARD`); meta = run id and goal hash; foot = author or actor | `diagramOptions`, `/goal/diagram` |
| Who has room (load bars) | **Review load**: one row per live Run; bar = findings / max, warn at ≥1 blocking, bad at ≥3; figure `n / total` | `findings` |
| Recent files (`frow`) | **Recent orders**: the last 5 Runs with an icon tile by outcome (passed / served / sent back / escalated / void), title, `project · 2 h ago`, verdict on the right | history |

### 8.3 Layers

| Reference | AEL |
|---|---|
| Session drawer (time, status, people, note, actions) | **Run drawer**: hero strip (stage chip, then elapsed on the right); sections GOAL (Formatted / Markdown segmented control), FINDINGS, PULL REQUEST, RECEIPT, UNCONFIRMED ASSUMPTIONS, OTHER STEPS; foot `Freeze as …` / `Look at the sketch` / `Open in host` hint. This replaces the bottom Details sheet. |
| Modal | **Freeze confirm**: asks for a name once when no valid actor exists; otherwise freeze directly |
| Popover (notifications) | **Waits**: one row per wait, with "Mark all read" |
| Finder `⌘K` | Groups: Projects, Runs (by task), Pages, Actions (Freeze when available) |
| Toast with Undo | "Goal frozen as Ega." **without** Undo. Errors use the warn variant with the fix text (`freezeFailure`). |
| Sketch iframes | Inside the drawer as a segmented State / Storyboard / Lanes view; lazy frames as today |

### 8.4 What changes from the reference
- No drag, resize, keyboard move or Undo, because Studio must not write Run
  state.
- Freeze is the only write, so it uses the button morph (Freeze → Freezing… →
  ✓ Frozen) and then a toast.
- Brand orange (`--brand`) marks "needs you" only (§2.1).
- Clock-driven text uses `elapsedMs` and `waiting.since`. Wait escalation
  (`WAIT_LEVEL_SECONDS` 30s / 2m / 5m) raises the wait chip's emphasis:
  outline → filled → filled plus a breathing dot.

---

## 9. Implementation notes (AEL constraints)

- **Svelte 5 plus Vite**, built into `studio/app/` (already in place). No
  runtime npm dependencies in the CLI.
- **Motion engine.** Prefer a small in-repo `motion.js` on the **Web
  Animations API** over adding GSAP:
  - helpers `rise`, `tilt`, `splitTitle`, `grow`, `pop`, `countUp`, `draw`,
    `flash`, `stretchPill`, all taking `d()` for reduced motion;
  - `back.out(s)` and `elastic.out(a, p)` precomputed as CSS `linear(…)`
    strings by a build-time script.

  GSAP would be the fastest 1:1 port, but it adds a non-MIT licence to the
  bundle. Decide explicitly before using it.
- **CSP** (`style-src 'self'`) forbids inline `style=""` attributes. Set
  `--f`, transforms and clip-paths through the CSSOM (Svelte `style:`
  directives, `el.style.setProperty`, or WAAPI), never through markup.
- **Fonts.** Self-host Geist (woff2, variable) under `studio/app`
  with `font-display: swap`, and preload it.
- **Tokens** live in `tokens.css` (primitives, then semantic, then the dark
  override). No raw colours in component CSS; the existing token tests carry
  over.
- **Performance budget:**
  - Animate only transform, opacity and clip-path.
  - Clear inline props after entrances.
  - No layout reads inside animation frames.
  - Only one pass of the page choreography runs per mount, and a route
    revisit replays it.
  - The live SSE updates patch in place (Svelte keyed blocks) and trigger only
    count-up or flash on changed values.
- **Tests:**
  - SSR-render each component (existing `tests/helpers/svelte.js`).
  - Assert structure, ARIA and tokens.
  - Assert that `motion.js` returns zero durations under reduced motion.

---

## 10. Acceptance checklist

- [ ] White ground (near-black in dark), white cards with a 1px hairline and a 1px shadow; radius 12 for cards, 8 for buttons and nav items.
- [ ] Geist self-hosted, tabular numerals, page title 22px/600.
- [ ] Sticky sidebar with the four groups, the current item on `--card-2` with a 2px brand marker, counts on Home and Inbox, you, theme and collapse at the foot.
- [ ] `[` and the collapse button fold the sidebar to a 60px rail with tips; the choice survives a reload; tablets always get the rail.
- [ ] Sticky 52px header with `group › page` and a needs-you pill that opens the oldest wait and hides at zero.
- [ ] Sticky 34px status bar with key hints on the left and Live / n running / n waiting on the right.
- [ ] Primary button is AEL orange with ink text; orange elsewhere only for what needs you.
- [ ] Six `--stage-*` tokens in light and dark.
- [ ] `⌘K` Finder, `g`+letter navigation, `n`, `[`, Esc closes the top layer, focus trap and focus return.
- [ ] Theme switch as a circular View Transition from the toggle; dark tokens per §2.1.
- [ ] Phone (≤760): no sidebar or status bar; header with bot, breadcrumb, needs-you, search and theme; floating tab bar; bottom sheets; 44px targets.
- [ ] `prefers-reduced-motion`: all durations 0, final states rendered, spinner slowed.
- [ ] CSP: no inline style attributes, no remote fonts or scripts.
