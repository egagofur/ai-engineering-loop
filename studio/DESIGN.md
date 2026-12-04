# AEL Studio — DESIGN.md

The design spec for rebuilding AEL Studio from scratch. It is derived from a
close study of one reference dashboard (Talmo, see §0) and maps every pattern
onto AEL's own data: projects, Runs, the six loop stages, waits, Freeze,
findings, PRs and run history.

Read §0 before building anything. §1–§7 describe the design language as
measured on the reference. §8 says what each reference section becomes in AEL.
§9 covers how to build it inside AEL's constraints. §10 is the acceptance list.

---

## 0. Reference and licence

| | |
|---|---|
| Reference | `https://demo.codeandchill.store/talmo/` (the in-app route `/talmo/studio`; loading that URL directly returns 404 on their host, so open `/talmo/` and it routes to Studio) |
| Product | "Talmo — the studio planner", a paid React template sold on Code and Chill |
| Licence | The shipped CSS says *"© 2026 Hasib (OVERSHOOT). All rights reserved. Licensed, not sold: see LICENSE.md."* |
| Observed stack | React 19 SPA built with Vite, GSAP 3.15 for nearly all motion, View Transitions API for the theme switch, a single variable font (Urbanist 400–700), CSS custom properties with a `[data-theme="dark"]` override, lazy per-page chunks with their own CSS |

**Rules for using this spec:**

1. **Same design language, no copied code.** Every measurement here is an
   observation (a size, a duration, a colour). AEL's implementation must be
   written from scratch in Svelte. Do not copy Talmo's CSS, JS, SVG drawings,
   copy text, demo data or brand into the repo.
2. **Reference screenshots stay out of the repo.** They are someone else's
   product.
3. **Urbanist is fine to ship.** It is SIL OFL 1.1 (Google Fonts). Self-host it,
   because Studio's CSP allows no remote fonts.
4. **Pixel-identical needs a licence.** If the goal is a pixel-identical clone
   rather than the same language, buy the template first. Even then, check that
   its licence allows redistribution inside an MIT npm package.

---

## 1. What the reference does well (design principles)

1. **One calm canvas, many floating surfaces.** A warm grey ground (`#e5e5e2`)
   with near-white cards that sit on it through a 1px inner hairline and a
   long, soft drop shadow. There are no borders, only inset shadows.
2. **Monochrome with ink accents.** The "accent" is near-black ink. Hierarchy
   comes from fill: ink cards (black) against paper cards (light grey) and
   raised chips (white). Colour is reserved for state: good/warn/bad.
3. **Everything is a pill or a big rounded rectangle.** Nav, buttons,
   segmented controls, chips, timeline bars and toasts are fully round (99px).
   Cards are 24px, overlays 28px, list rows 14–16px.
4. **Bento grid.** A 12-column grid with uneven spans (8/4, 4/5/3, 7/5), so no
   two rows look the same.
5. **Motion explains structure.** The page assembles itself in a fixed order
   (chrome → title → KPIs → cards → rows → bars → dots), and every live change
   is acknowledged: numbers count up, changed values flash, moved bars squish
   when they land.
6. **Precise, fast, slightly playful.** Most motion is ease-out (expo or
   quart/quint). Overshoot (`back.out`, `elastic.out`) appears only where an
   object "lands": KPI tiles, popovers, toasts, the dropped bar.
7. **Reduced motion is first-class.** Every duration goes through one helper
   that returns 0 under `prefers-reduced-motion: reduce`. Nothing is gated
   piecemeal.
8. **Keyboard first.** `⌘K` and `/` search, `g`+letter page jumps, `n` new,
   `?` help, arrow keys move timeline bars, Esc closes the topmost layer.

---

## 2. Foundations

### 2.1 Colour tokens

Two layers. **Primitives** are raw greys. **Semantic** tokens are what
components use. The light values below were measured on the reference; dark
values come from its `[data-theme="dark"]` block.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#e5e5e2` | `#0d0d0d` | page ground |
| `--card` | `#f2f2f2` | `#161616` | paper card, drawer, modal |
| `--card-2` | `#ededed` | `#1c1c1c` | hover fill, segmented track, wells |
| `--card-3` | `#0808080f` | `#ffffff12` | faint hover tint |
| `--raised` | `#fafafa` | `#262626` | nav bar, chips, `.frow`, icon buttons |
| `--well` | `#d8d6d4` | `#2b2b2b` | meter and bar tracks |
| `--ink` | `#0a0a0a` | `#e0e0e0` | text, bar fill |
| `--ink-2` | `#242424` | `#c9c9c9` | secondary strong text |
| `--muted` | `#575655` | `#a4a4a4` | captions, labels |
| `--line` | `#08080813` (≈7.5%) | `#ffffff14` | 1px inner hairline |
| `--line-2` | `#08080826` (≈15%) | `#ffffff26` | stronger hairline (buttons, chips) |
| `--accent` | `#0a0a0a` | `#e0e0e0` | primary button, active nav pill, bar fill |
| `--accent-hi` | `#242424` | `#f4f4f4` | accent hover |
| `--accent-ink` | `#f4f4f4` | `#0a0a0a` | text on accent |
| `--accent-soft` | `#d8d6d4` | `#2b2b2b` | selection, soft pill |
| `--ink-card` | `#080808` | `#050505` | ink card fill (stays dark in both themes) |
| `--ink-card-text` | `#e0e0e0` | `#e0e0e0` | text on ink card |
| `--ink-card-muted` | `#a4a4a4` | `#a4a4a4` | captions on ink card |
| `--ink-card-line` | `#ffffff17` | `#ffffff1a` | hairline on ink card |
| `--ink-card-track` | `#3b3b3b` | — | meter track on ink card |
| `--ink-card-fill` | `#f4f4f4` | — | meter/spark fill on ink card |
| `--good` / `--good-soft` | `#2e6b46` / 12% | `#7fc79b` / 13% | pass, up |
| `--warn` / `--warn-soft` | `#8a5a00` / 14% | `#e0b05c` / 13% | near capacity |
| `--bad` / `--bad-soft` | `#a8322b` / 10% | `#f08a80` / 13% | blocking, over |
| `--info` / `--info-soft` | `#3d5a80` / 11% | `#9db8de` / 13% | neutral info |
| `--mk-1…4` | `#d8d6d4 #c6c4c2 #d4d4d2 #cfcdcb` | `#575655 #646464 #6f6f6f #575655` | title highlighter marks |

**AEL brand decision.** The reference is pure monochrome. AEL keeps that
system and adds **one** brand token: `--brand: #fc6404` (AEL orange). It is
used **only** for "this needs you":
- the waiting count in the nav,
- the wait chip,
- the notification badge ring,
- the live dot on a Run that waits.

Primary buttons and active states stay ink. If a strict 1:1 look is wanted,
set `--brand` to `--accent` and nothing else changes.

### 2.2 Typography

- Font: **Urbanist** variable, weights 400–700. Fallback
  `system-ui, -apple-system, "Segoe UI", sans-serif`.
- Body: weight 500, 14px/1.45, `font-variant-numeric: tabular-nums` everywhere
  (numbers never jitter while counting), `-webkit-font-smoothing: antialiased`.
- Scale (px): `2xs 11 · xs 12 · sm 12.5 · md 13.5 · base 14 · lg 15 · xl 17 · 2xl 20 · 3xl 22 · 4xl 26 · display 34`.

| Role | Size | Weight | Tracking | Line-height |
|---|---|---|---|---|
| Page title `h1` | `clamp(28px, 2.6vw, 38px)` (37.4px at 1440) | 600 | −0.025em | 1.04 |
| Hero figure (`62.0%`) | 46px, unit 20px muted | 600 | −0.03em | 1 |
| KPI value | 22px; suffix (`/ 240h`) 15px muted | 600 | −0.01em | 1.1 |
| "Next up" title | 22px | 600 | −0.015em | 1.15 |
| Card title `h2` | 15px | 600 | −0.005em | 1.25 |
| Card subtitle | 12.5px muted | 500 | — | — |
| Row primary (`cell__text b`) | 14px, ellipsis | 600 | — | — |
| Row secondary (`small`) | 12.5px muted, ellipsis | 500 | — | — |
| Button | 13.5px (sm: 12.5px) | 600 | — | — |
| Eyebrow / group label | 11px uppercase, +0.06em | 700 | — | — |

**Title highlighter.** Each page title has a highlighter mark behind its lower
half: height 0.46em, inset −6px left and −8px right, uneven radius
`4px 10px 6px 3px`, colour `--mk-n` (it rotates per page). It draws in
left→right after the letters land (§6.3).

### 2.3 Spacing, radius, elevation

- Grid gap `--gap: 16px` (10px on phones). Max content width `1480px`. Page
  side padding 28px (18 / 14 / 10 at smaller widths).
- Card padding `18px 20px 20px`. "Flush" cards set padding to 0 and pad the
  header `16–18px 20px 0` instead, so lists run edge to edge.
- Radius: `sm 10 · md 14 · lg 24 (cards, KPIs) · xl 28 (drawer, modal)` and
  `99px` for every pill. Inner rows use 14–16px, ink sub-panels 18–20px.
  Phones drop cards to 20px (≤760px) or 14px (small layouts).
- Elevation is two layers: a 1px inner hairline plus one soft drop shadow.
  - `--shadow`: `0 1px 1px` at 3% ink, plus `0 16px 32px -22px` at 30% ink.
  - `--shadow-lg` (overlays): `0 2px 6px` at 7%, plus `0 34px 70px -26px` at 40%.
  - Primary button: its own `0 10px 20px -12px` at 75% ink, so it reads as
    lifted.
  - Dark mode deepens both shadows (to about 85–95% black).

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

### 3.1 App shell (desktop ≥1280px)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ [●] AEL        ( Studio │ Runs │ Projects │ History │ … )   (Search ⌘K) ◐ 🔔 [ME] (+ …) │  80px sticky
├──────────────────────────────────────────────────────────────────────────┤
│ Studio▁▁▁                                         (wx chip) (● Primary)  │  page head
│ Tuesday 17 November · 2 Runs need you · 3 findings blocking            │
│ ┌ink KPI┐ ┌KPI──┐ ┌KPI──┐ ┌KPI──┐                                         │  4 × KPI, 124px
│ ┌──────── span 8 ────────┐ ┌─ span 4 (ink) ─┐                          │
│ ┌ span 4 ┐ ┌── span 5 ──┐ ┌ span 3 (ink) ┐                              │  bento 12-col
│ ┌────── span 7 ──────┐ ┌──── span 5 ────┐                              │
└──────────────────────────────────────────────────────────────────────────┘
```

- **Top bar.** 80px tall, `position: sticky`, background `--bg`. Inner flex
  row with 14px gap and max width 1480.
  - Left: brand (36–40px ink circle mark, plus name 21px/700 and a sub-line in
    11px muted).
  - Centre: the nav "island" pill.
  - Right: tools (search pill, theme button, bell, avatar, primary "+ New").
- **Sticky behaviour.** Past `scrollY > 4` the bar gets a 1px bottom hairline
  (`is-stuck`). Past 64 it shows the page title in compact layouts
  (`is-titled`).
- **Page.** Page head, then the KPI row (4 equal columns, 16px gap), then the
  bento grid (`repeat(12, minmax(0,1fr))`, 16px gap).

### 3.2 Breakpoints

| Width | Changes |
|---|---|
| ≤1279 | Bento reflows: hero timeline and "Needs you" each span 12 ("Needs you" becomes a 2-column grid); row 2 spans 6 / 6 / 5; row 3 spans 7 / 12. Nav labels hide on the smallest desktop widths; count badges move to the icon corner. |
| ≤999 | All lower cards span 12. The ink "file" card turns into a 220px + 1fr grid. |
| ≤760 (phone) | Top bar becomes 58–62px with a menu button, brand mark, bell, avatar and "+". Nav moves to a **floating tab bar** at the bottom: inset 10px, radius 22, 5 slots, height 54, accent pill behind the current slot. KPIs become a 2×2 grid (or a scroll-snap strip with tiles at 72% width). Cards use radius 20. Drawers and modals become bottom sheets (radius 24 on top, max 92dvh). Toasts sit above the tab bar. Tap targets are at least 44px. |
| height ≤820 / ≤640 | Tighter vertical rhythm (smaller page head and KPI heights). |

---

## 4. Components (one by one)

Every entry gives its anatomy, measured sizes, states and behaviour. Motion is
listed in §6.

### 4.1 Nav island (`tnav`)
- Raised pill: `--raised`, inner hairline plus `--shadow`, radius 99, 6px
  padding, 2px gap between items.
- Items: 42px tall, padding `0 16px 0 12px`, icon 19px, label 13.5px/600 in
  `--muted`. Hover shows `--ink`. The current item shows `--accent-ink` on top
  of the pill.
- **Active pill.** One absolutely positioned accent shape spans the whole nav.
  It is clipped with `clip-path: inset(t r b l round 99px)` down to the active
  item, and is not one background per item. Changing the route animates the
  inset (§6.4, "stretchy pill").
- **Count badge** (e.g. Runs waiting): 20px circle, `--well` fill; on the
  active item the colours invert. In AEL the waiting count uses `--brand`.

### 4.2 Tools
- **Search pill.** 44px, raised, icon plus "Search…" plus a `⌘K` keycap. Opens
  the Finder.
- **Icon button (`ibtn`).** 44px circle, raised, hairline plus shadow.
  - Ink variant: accent fill with its own shadow.
  - **Badge:** 18px, top-right, raised fill with a 2px accent ring.
  - **Tooltip:** rendered by one global portal; see §7.2.
- **Primary "+ New".** Accent pill, 42px, `magnetic` (§6.5).

### 4.3 Page head
- Flex row aligned to the bottom, wraps.
- Left side: the title with its highlighter mark, then a subtitle at 14px
  muted. The subtitle is one sentence of live facts joined with ` · `. It ends
  in an underlined link to the most urgent queue: underline offset 3px,
  `--line-2` colour, becoming `currentColor` on hover.
- Right side: a context chip (the reference's weather chip `wx`: 42px raised
  pill, 30px icon disc, a bold value over an 11px muted note) and the primary
  action.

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
| 0.00 | Top bar inner | y −18, opacity 0 → 0 / 1 | 0.60 | expo.out |
| 0.08 | Brand, nav items, tools | y −10, opacity 0, ×0.03 | 0.50 | power3.out |
| 0.00 | Page title letters | yPercent 115, rotate 6° → 0 (each letter clipped by its word box), ×0.022 | 0.85 | power4.out |
| 0.32 | Title highlighter mark | scaleX 0 → 1 (origin left) | 0.70 | power3.inOut |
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

### 6.4 Stretchy active pill (nav, segmented control, tab bar)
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
| `g` then letter (within 900ms) | go to a page (`g s` Studio, `g r` Runs, `g p` Projects, `g h` History) |
| `n` | primary action of the current page |
| `?` | shortcuts sheet |
| `Esc` | close the topmost layer |
| `←` `→` on a focused timeline bar | move it 15 min (`Shift`: 60). *AEL: not used, because Studio is read-only.* |
| `d` / `o` | AEL's existing Details and History shortcuts; keep them |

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
- **Landmarks:** `header.top`, `main#main`; each card is a `section` with
  `aria-labelledby` pointing at its h2.
- **Timeline bars** are buttons with a full sentence label ("Library massing
  review, Maren Holt, 11:00 to 12:30, Larkhill…").
- **Live regions:** toasts use `aria-live="polite"`; decorative live dots are
  `aria-hidden`.
- **Contrast:** muted text `#575655` on `#f2f2f2` is about 6.5:1.
  `prefers-contrast: more` thickens hairlines; `forced-colors` maps pills to
  `Highlight`.

---

## 8. Mapping to AEL Studio

AEL Studio stays **read-only except Freeze** (AGENTS.md, `core/local-workflow-studio.md`).
So every reference behaviour that writes data (drag to move, resize, "+15 min",
Book, Upload, Undo) is dropped or turned into navigation. The 3D kitchen is
**not** carried over: the new Studio is this 2D dashboard. That also removes
the WebGL performance cost.

### 8.1 Information architecture (nav island)

| Nav | AEL content | Source |
|---|---|---|
| **Studio** | overview dashboard (this spec) | `/api/projects`, `/api/events` |
| **Runs** | full timeline of every live Run across the loop | same |
| **Projects** | project list with stage dots, worktree Runs nested | same |
| **History** | the order book: recent Runs with verdict stamps | `/api/projects/:id/runs` |
| Tools | Search (`⌘K`), theme, bell (waits), actor avatar, primary **"Needs you · n"** | `/api/me`, waits |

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
- **Fonts.** Self-host Urbanist (woff2, 400–700 variable) under `studio/app`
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

## 10. Acceptance checklist (1:1 against the reference language)

- [ ] Ground `#e5e5e2`, cards `#f2f2f2` with an inner hairline plus a long soft shadow; no CSS borders.
- [ ] Urbanist, tabular numerals, title at `clamp(28px, 2.6vw, 38px)`/600/−0.025em with the highlighter mark.
- [ ] 80px sticky top bar: brand, centred nav island with a stretchy clip-path pill, tools on the right.
- [ ] 4 KPI tiles (first one ink) that tilt-drop in with back.out and count up.
- [ ] 12-column bento with spans 8/4 · 4/5/3 · 7/5 and the §3.2 reflows.
- [ ] Loop timeline: sticky names, stage columns, pills grow from the left, links draw, now-marker drops in.
- [ ] Ink "Needs you" card with hero panel, Freeze and sketch buttons, "After that" rows and a live breathing dot.
- [ ] Project rows with six stage dots (done / now / pending) that pop in.
- [ ] Drawer floats 10px in with radius 28 and slides 104% → 0 on expo.out; body staggers.
- [ ] Modal grows from the click point; popovers grow from their anchor; toast is an ink pill from below and swipe-dismissable.
- [ ] `⌘K` Finder, `g`+letter navigation, `?` sheet, Esc closes the top layer, focus trap and focus return.
- [ ] Theme switch as a circular View Transition from the toggle; dark tokens per §2.1.
- [ ] Route change: leave (fade, drop, slide 16px), enter (slide 26px, expo.out).
- [ ] Phone (≤760): floating tab bar with accent pill, bottom sheets, 2×2 KPIs, 44px targets.
- [ ] `prefers-reduced-motion`: all durations 0, final states rendered, spinner slowed.
- [ ] CSP: no inline style attributes, no remote fonts or scripts.
