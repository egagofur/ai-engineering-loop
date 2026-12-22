'use strict';

// The Studio workspace UI (studio/DESIGN.md): server-rendered components and
// the pure formatting helpers they use.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { noop, renderComponent, STUDIO } = require('./helpers/svelte.js');

const load = (file) => import(pathToFileURL(path.join(STUDIO, 'js', file)).href);
const source = (file) => fs.readFileSync(path.join(STUDIO, 'src', file), 'utf8');
const ring = (now) => ['goal', 'maker', 'verify', 'review', 'judge', 'deliver'].map((stage, index, all) => ({ stage, status: index < all.indexOf(now) ? 'done' : stage === now ? 'now' : 'pending' }));

test('the shell: a sidebar of grouped pages, a breadcrumb header, a status bar and a phone tab bar', async () => {
  const html = await renderComponent('App.svelte');
  assert.match(html, /<aside class="side" aria-label="Studio">/);
  assert.match(html, /<span class="brand__mark brand__mark--bot"><svg class="botmark"[^>]*>[\s\S]*class="botmark__eye"[\s\S]*class="botmark__eye"/, 'the brand mark is the AEL bot');
  assert.match(fs.readFileSync(path.join(STUDIO, 'app', 'index.html'), 'utf8'), /<link rel="icon" href="data:image\/svg\+xml,/);
  const side = html.slice(html.indexOf('<aside class="side"'), html.indexOf('</aside>'));
  assert.deepEqual([...side.matchAll(/<span class="snav__heading side__label">([A-Za-z]+)<\/span>/g)].map((match) => match[1]), ['Work', 'Insight', 'Knowledge', 'Configure']);
  const pages = [...side.matchAll(/<a class="snav__item" href="#\/([a-z]+)"/g)].map((match) => match[1]);
  assert.deepEqual(pages, ['studio', 'inbox', 'runs', 'tasks', 'activity', 'reports', 'usage', 'planner', 'timeline', 'specbook', 'projects', 'health']);
  assert.match(side, /href="#\/studio" aria-current="page"/);
  assert.match(side, /<button type="button" class="side__search"[^>]*aria-label="Search"/);
  assert.match(side, /<span class="kbd">⌘<\/span><span class="kbd">K<\/span>/);
  assert.match(side, /aria-label="Switch to (dark|light) mode"/);
  assert.match(side, /aria-label="Collapse the sidebar" aria-pressed="false"/);
  assert.match(html, /<header class="head">[\s\S]*<nav class="crumbs" aria-label="Breadcrumb"><span class="crumbs__group">Work<\/span>[\s\S]*<span class="crumbs__page" aria-current="page">Home<\/span>/);
  assert.match(html, /<main class="main" id="main">/);
  assert.match(html, /<footer class="sbar"><ul class="sbar__keys" aria-label="Keyboard shortcuts">/);
  assert.match(html, /<nav class="tabbar" aria-label="Pages">/);
  assert.doesNotMatch(html, /\sstyle="/, 'no style attributes: the CSP allows only CSSOM styles');
});

test('the sidebar folds to a rail with tips, remembered per browser, and always on tablets', async () => {
  const html = await renderComponent('components/Sidebar.svelte', { rail: true, onsearch: noop, ontheme: noop, ontoggle: noop });
  assert.match(html, /<aside class="side is-rail" aria-label="Studio">/);
  assert.match(html, /<a class="snav__item" href="#\/runs"[^>]*data-tip="Runs">/, 'a folded item names itself on hover');
  assert.match(html, /aria-label="Expand the sidebar" aria-pressed="true"/);
  const app = source('App.svelte');
  assert.match(app, /localStorage\.setItem\('ael:sidebar', rail \? 'rail' : 'open'\)/);
  assert.match(app, /if \(key === '\['\) toggleRail\(\);/);
  assert.match(app, /matchMedia\('\(761px <= width <= 1100px\)'\)/);
});

test('the phone tab bar shows four pages and keeps the rest behind More', async () => {
  const html = await renderComponent('App.svelte');
  const bar = html.slice(html.indexOf('<nav class="tabbar"'), html.indexOf('</nav>', html.indexOf('<nav class="tabbar"')));
  assert.deepEqual([...bar.matchAll(/<a href="#\/([a-z]+)"/g)].map((match) => match[1]), ['studio', 'inbox', 'runs', 'tasks']);
  assert.match(bar, /<button type="button" class="tabbar__more" aria-expanded="false" aria-controls="tabbar-more"/);
  assert.match(source('App.svelte'), /MORE_PAGES = PAGES\.slice\(4\)/);
  assert.match(fs.readFileSync(path.join(STUDIO, 'styles.css'), 'utf8'), /\.tabbar__menu\{position:absolute/);
});

test('page titles keep their accessible name while the letters animate, with no highlighter mark', async () => {
  const html = await renderComponent('components/PageHead.svelte', { title: 'Inbox' });
  assert.doesNotMatch(html, /phead__mark/);
  assert.match(html, /<h1 class="phead__title" data-text="Inbox" aria-label="Inbox"><\/h1>/);
  assert.match(source('motion.js'), /el\.setAttribute\('aria-label', text\)/);
});

test('stage dots show done, now, waiting and skipped, with a sentence for screen readers', async () => {
  const html = await renderComponent('components/StageDots.svelte', { ring: ring('review'), waiting: false });
  assert.equal((html.match(/class="is-done"/g) || []).length, 3);
  assert.equal((html.match(/class="is-now"/g) || []).length, 1);
  assert.match(html, /aria-label="Goal done, Build done, Verify done, Review in progress, Judge pending, Deliver pending"/);
  const waiting = await renderComponent('components/StageDots.svelte', { ring: ring('goal'), waiting: true });
  assert.match(waiting, /class="is-wait"/);
  assert.match(waiting, /Goal waiting for you/);
});

test('the loop board draws one pill per moving Run, brand when it waits, and an empty state', async () => {
  const items = [
    { project: { name: 'backend' }, run: { runId: 'r1', task: 'Fix login', ring: ring('verify'), iteration: 1 }, targetId: 'p1' },
    { project: { name: 'web' }, run: { runId: 'r2', task: 'Add export', ring: ring('goal'), waiting: { kind: 'freeze' }, iteration: 2 }, targetId: 'p2' }
  ];
  const html = await renderComponent('components/LoopBoard.svelte', { items, onopen: () => {} });
  assert.equal((html.match(/class="loop__bar(?: [^"]*)?" data-row/g) || []).length, 2);
  assert.match(html, /class="loop__bar is-waiting" data-row="1"/);
  assert.match(html, /aria-label="Fix login, backend, at Verify"/);
  assert.match(html, /aria-label="Add export, web, waiting for you"/);
  assert.match(html, /<small>×2<\/small>/, 'a Run sent back shows its iteration');
  const empty = await renderComponent('components/LoopBoard.svelte', { items: [], onopen: () => {} });
  assert.match(empty, /No Run is moving right now/);
});

test('the segmented control marks the pressed option and has one thumb', async () => {
  const html = await renderComponent('components/Seg.svelte', { value: 'b', label: 'View', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B', count: 3 }], onchange: () => {} });
  assert.match(html, /role="group" aria-label="View"/);
  assert.match(html, /aria-pressed="false">A<\/button>/);
  assert.match(html, /aria-pressed="true">B<span class="muted">3<\/span><\/button>/);
  assert.equal((html.match(/seg__thumb/g) || []).length, 1);
});

test('a card shows how often it was worked and offers only the four confirmed actions', async () => {
  const store = await import(pathToFileURL(path.join(STUDIO, 'src', 'store.svelte.js')).href);
  store.studio.inbox = { cards: [{ key: 'g/r#12', iid: 12, title: 'Fix invoice export', project: 'g/r', projectName: 'backend', labels: ['Doing', 'Bug'], column: 'Doing', updatedAt: new Date().toISOString(), runs: [] }], events: [], unread: 0, errors: [] };
  store.studio.runs = [
    { runId: 'r2', projectId: 'p', projectName: 'backend', title: 'Retry', outcome: 'delivered', startedAt: new Date().toISOString(), card: { key: 'g/r#12', source: 'explicit' } },
    { runId: 'r1', projectId: 'p', projectName: 'backend', title: 'First go', outcome: 'cancelled', startedAt: new Date().toISOString(), card: { key: 'g/r#12', source: 'inferred' } }
  ];
  const html = await renderComponent('components/CardDrawer.svelte', { cardKey: 'g/r#12', onclose: () => {} });
  assert.match(html, /Worked 2 times/);
  assert.match(html, /matched, not linked/);
  const actions = [...html.matchAll(/aria-pressed="(?:true|false)">([^<]+)</g)].map((match) => match[1]);
  assert.deepEqual(actions, ['Comment', 'Move', 'Assign me', 'Link MR']);
  assert.doesNotMatch(html, />Close card</, 'Studio never closes a card');
  assert.match(html, />Preview<\/button>/, 'every write is previewed before it is sent');
});

test('plain-language formatting: durations, days, relative times and the Run sentence', async () => {
  const format = await load('workspace-format.js');
  assert.equal(format.duration(null), '—');
  assert.equal(format.duration(20_000), 'under a minute');
  assert.equal(format.duration(29 * 60_000), '29 min');
  assert.equal(format.duration(80 * 60_000), '1 h 20 min');
  assert.equal(format.duration(26 * 3_600_000), '1 d 2 h');
  const now = new Date(2026, 10, 29, 12, 0).getTime();
  assert.equal(format.dayLabel(new Date(2026, 10, 29, 8).toISOString(), now), 'Today');
  assert.equal(format.dayLabel(new Date(2026, 10, 28, 8).toISOString(), now), 'Yesterday');
  assert.match(format.dayLabel(new Date(2026, 10, 26, 8).toISOString(), now), /^Thursday,? 26 November$/);
  assert.equal(format.relative(new Date(now - 20_000).toISOString(), now), 'just now');
  assert.equal(format.relative(new Date(now - 12 * 60_000).toISOString(), now), '12 min ago');
  const record = { outcome: 'delivered', durationMs: 29 * 60_000, waits: { totalMs: 17 * 60_000 }, iterations: 1, findings: { blocking: 2 } };
  assert.equal(format.runSentence(record), 'Delivered in 29 min · waited 17 min for you · 1 iteration · 2 blocking findings');
  assert.equal(format.worked([]), 'Not worked yet');
  assert.equal(format.worked([{}]), 'Worked once');
  assert.equal(format.worked([{}, {}, {}]), 'Worked 3 times');
  assert.deepEqual(format.stageShares({ stages: [{ stage: 'goal', ms: 1 }, { stage: 'maker', ms: 3 }] }).map((item) => [item.name, item.share]), [['Goal', 0.25], ['Build', 0.75]]);
  const groups = format.groupByDay([{ startedAt: new Date(2026, 10, 29, 9).toISOString() }, { startedAt: new Date(2026, 10, 29, 8).toISOString() }, { startedAt: new Date(2026, 10, 28, 9).toISOString() }], now);
  assert.deepEqual(groups.map((group) => [group.label, group.items.length]), [['Today', 2], ['Yesterday', 1]]);
  assert.equal(format.initials('Ega Gofur'), 'EG');
});

test('motion goes through one reduced-motion switch, animates only cheap properties and never reads layout per frame', () => {
  const motion = source('motion.js');
  assert.match(motion, /const still = \(\) => reduced\.matches \|\| hidden\(\);/);
  assert.match(motion, /export const d = \(seconds\) => \(still\(\) \? 0 : seconds\);/, 'reduced motion and background tabs render final states');
  for (const call of motion.match(/gsap\.(?:to|fromTo|set)\([^;]*/g)) assert.doesNotMatch(call, /\b(width|height|top|left|margin|padding)\s*:/, 'tweens move transform, opacity and clip-path only');
  assert.match(motion, /pillEl\.style\.clipPath = clip\(state\)/, 'the stretchy pill tweens a clip-path inset, written once per frame');
  assert.equal((motion.match(/onUpdate: \(\) => \{ pillEl\.style\.clipPath/g) || []).length, 1, 'only one of the three pill tweens writes the clip');
  assert.match(motion, /if \(!start \|\| reduced\.matches\)/, 'the theme circle is skipped under reduced motion');
  assert.match(source('components/Count.svelte'), /count\(el, next, format\)/);
});

test('the built page loads one script and one stylesheet, self-hosted fonts and no inline code', () => {
  const html = source('index.html');
  assert.match(html, /<script type="module" src="\.\/main\.js"><\/script>/);
  const built = fs.readFileSync(path.join(STUDIO, 'app', 'index.html'), 'utf8');
  assert.match(built, /<script type="module" crossorigin src="\/assets\/index-[A-Za-z0-9_-]{8}\.js"><\/script>/);
  assert.match(built, /<link rel="stylesheet" crossorigin href="\/assets\/index-[A-Za-z0-9_-]{8}\.css">/);
  assert.doesNotMatch(built, /<script(?![^>]*\bsrc=)[^>]*>|<style|\sstyle=|\son[a-z]+=/);
  const assets = fs.readdirSync(path.join(STUDIO, 'app', 'assets'));
  assert.ok(assets.some((name) => /^geist-latin-wght-normal-.+\.woff2$/.test(name)), 'Geist ships with Studio');
  assert.match(source('main.js'), /import '@fontsource-variable\/geist';\nimport '\.\.\/tokens\.css';\nimport '\.\.\/styles\.css';/);
  for (const file of ['App.svelte', 'components/Drawer.svelte', 'components/RunDrawer.svelte', 'components/CardDrawer.svelte', 'pages/StudioPage.svelte', 'pages/ProjectsPage.svelte']) {
    assert.doesNotMatch(source(file), /\sstyle(:[a-z-]+)?=/, `${file} sets styles through the css action`);
  }
});

test('W-16: Needs you and the Run drawer offer Cancel Run, which opens a modal that asks for a reason', () => {
  assert.match(source('pages/StudioPage.svelte'), /oncancel\(\{ projectId: first\.run\.targetId/);
  assert.match(source('components/RunDrawer.svelte'), /record\.outcome === 'in_progress'[\s\S]*oncancel\(/);
  const app = source('App.svelte');
  assert.match(app, /type: 'cancel'/);
  assert.match(app, /cancelRun\(layer\.projectId, layer\.runId, \{ reason, forceLive: cancelLive != null \}\)/);
  assert.match(app, /error\.code === 'RUN_LIVE'/, 'a live Run needs a second, explicit "Cancel anyway"');
});

test('W-15/W-17: day lanes put each project on a row, stack overlapping Runs, and count the parallel peak', async () => {
  const { dayLanes, daySentence } = await load('workspace-format.js');
  const day = new Date(2026, 10, 27, 12).getTime();
  const at = (h, m = 0) => new Date(2026, 10, 27, h, m).toISOString();
  const runs = [
    { runId: 'a', projectId: 'p1', projectName: 'Backend', startedAt: at(9), endedAt: at(11), outcome: 'delivered', waits: { items: [{ kind: 'freeze', from: at(9, 30), to: at(10) }] } },
    { runId: 'b', projectId: 'p1', projectName: 'Backend', startedAt: at(10), endedAt: at(10, 30), outcome: 'delivered' },
    { runId: 'c', projectId: 'p2', projectName: 'Web', startedAt: at(10, 15), endedAt: at(13), outcome: 'escalated' },
    { runId: 'z', projectId: 'p2', projectName: 'Web', startedAt: new Date(2026, 10, 25, 9).toISOString(), endedAt: new Date(2026, 10, 25, 10).toISOString(), outcome: 'delivered' }
  ];
  const plan = dayLanes(runs, day, day);
  assert.deepEqual(plan.lanes.map((lane) => [lane.projectName, lane.bars.map((bar) => `${bar.record.runId}@${bar.row}`), lane.depth]), [['Backend', ['a@0', 'b@1'], 2], ['Web', ['c@0'], 1]]);
  assert.equal(plan.count, 3, 'a Run on another day is not shown');
  assert.equal(plan.peak, 3, 'a, b and c overlap between 10:15 and 10:30');
  assert.equal(plan.busyMs, 4 * 3_600_000, '09:00 to 13:00 with something running');
  const a = plan.lanes[0].bars[0];
  assert.ok(a.left >= 0 && a.left + a.width <= 1);
  assert.deepEqual(a.waits.map((wait) => [wait.kind, wait.left, wait.width]), [['freeze', 0.25, 0.25]]);
  assert.ok(plan.to - plan.from >= 8 * 3_600_000, 'the axis shows at least a working day');
  assert.equal(daySentence(plan), '3 Runs across 2 projects, busy for 4 h, up to 3 at the same time.');
  assert.equal(daySentence(dayLanes([], day)), 'No Runs on this day.');
  const stale = { runId: 's', projectId: 'p3', projectName: 'Old', startedAt: new Date(2026, 10, 20, 9).toISOString(), outcome: 'in_progress', lastActivityAt: new Date(2026, 10, 20, 11).toISOString() };
  assert.equal(dayLanes([stale], day, day).count, 0, 'a Run left open since last week does not fill today');
  const busy = { ...stale, startedAt: at(11), lastActivityAt: at(11, 50) };
  const live = dayLanes([busy], day, new Date(2026, 10, 27, 12).getTime()).lanes[0].bars[0];
  assert.equal(live.live, true, 'active in the last 30 minutes: runs up to now');
});

test('day lanes: a finished Run reads as ended, ends at its delivery time, and never as running', async () => {
  const { dayLanes } = await load('workspace-format.js');
  const day = new Date(2026, 10, 30, 12).getTime();
  const at = (h, m = 0) => new Date(2026, 10, 30, h, m).toISOString();
  const now = new Date(2026, 10, 30, 11).getTime();
  const ended = ['delivered', 'reported', 'cancelled', 'escalated'].map((outcome, index) => ({
    runId: outcome, projectId: 'p', projectName: 'Backend', title: `Fix ${outcome}`, outcome,
    startedAt: at(9, index * 5), endedAt: at(10, 48), lastActivityAt: at(10, 59),
    waits: { items: [{ kind: 'approval', from: at(10, 20), to: at(10, 40) }] }
  }));
  const running = { runId: 'live', projectId: 'p', projectName: 'Backend', title: 'Still going', outcome: 'in_progress', startedAt: at(10), endedAt: null, lastActivityAt: at(10, 59) };
  const plan = dayLanes([...ended, running], day, now);
  const bars = Object.fromEntries(plan.lanes[0].bars.map((bar) => [bar.record.runId, bar]));
  for (const outcome of ['delivered', 'reported', 'cancelled', 'escalated']) {
    assert.equal(bars[outcome].ended, true, `${outcome} is finished`);
    assert.equal(bars[outcome].live, false);
    assert.equal(bars[outcome].end, Date.parse(at(10, 48)), `${outcome} stops at its end, not at now`);
    assert.ok(bars[outcome].waits.every((wait) => wait.left + wait.width < 1), 'the last stretch before the end is not striped as waiting');
  }
  assert.equal(bars.live.ended, false);
  assert.equal(bars.live.live, true);

  const html = await renderComponent('components/DayLanes.svelte', { plan, onopen: () => {} });
  const button = (runId) => html.match(new RegExp(`<button[^>]*class="lanes__bar[^"]*"[^>]*aria-label="Fix ${runId}[^"]*"[^>]*>[\\s\\S]*?</button>`));
  const delivered = button('delivered')[0];
  assert.match(delivered, /class="lanes__bar is-good is-ended"/, 'a delivered Run gets the finished style');
  assert.match(delivered, /aria-label="Fix delivered, [^"]* to [^"]*, Delivered"/);
  assert.match(delivered, /data-tip="[^"]*· Delivered [0-9:]+"/, 'the tooltip says when it was delivered');
  assert.match(delivered, /<svg class="ico ico--sm"/, 'a check mark leads the label');
  for (const [runId, label] of [['reported', 'Reported'], ['cancelled', 'Cancelled'], ['escalated', 'Escalated']]) {
    assert.match(button(runId)[0], /class="lanes__bar is-[a-z]+ is-ended"/, `${runId} reads as ended`);
    assert.match(button(runId)[0], new RegExp(`data-tip="[^"]*· ${label} [0-9:]+"`));
  }
  assert.match(html, /aria-label="Still going[^"]*to now, In progress"/);
  assert.doesNotMatch(html.match(/<button[^>]*aria-label="Still going[\s\S]*?<\/button>/)[0], /is-ended|<svg/);
  const css = fs.readFileSync(path.join(STUDIO, 'styles.css'), 'utf8');
  assert.match(css, /\.lanes__bar\.is-good\{[^}]*background:var\(--good\)/, 'delivered is green, not the default ink');
});

test('the tasks board shows lanes the server picked: label columns with colours, state columns not droppable', async () => {
  const { taskBoard, canMove, NO_COLUMN } = await load('workspace-format.js');
  const cards = [
    { key: 'g/a#1', iid: 1, project: 'g/a', labels: ['Doing'], column: 'Doing', columns: ['To Do', 'Doing'], lane: 'Doing', laneSource: 'board', laneColor: '#123456', runs: [] },
    { key: 'g/b#2', iid: 2, project: 'g/b', labels: ['bug', 'Ready to Test'], column: null, columns: [], lane: 'Ready to Test', laneSource: 'label', laneColor: '#69d100', runs: [] },
    { key: 'g/b#3', iid: 3, project: 'g/b', labels: ['bug'], column: null, columns: [], lane: 'Open', laneSource: 'state', laneColor: null, runs: [] },
    { key: 'g/c#4', iid: 4, project: 'g/c', labels: ['workflow::QA'], column: null, columns: [], lane: 'workflow::QA', laneSource: 'scoped', runs: [] }
  ];
  const board = taskBoard(cards, { keepEmpty: false });
  assert.deepEqual(board.map((column) => [column.title, column.items.map((card) => card.iid), column.droppable, column.color]), [['Open', [3], false, null], ['Doing', [1], true, '#123456'], ['Ready to Test', [2], true, '#69d100'], ['QA', [4], true, null]]);
  assert.ok(!board.some((column) => column.name === NO_COLUMN), 'no card is left without a column');
  assert.equal(canMove(cards[1], board[0]), false, '"Open" is a state, not a label to add');
  assert.equal(canMove(cards[2], board.find((column) => column.title === 'QA')), true, 'a scoped column sends its full label');
});

test('W-14: the tasks board filters cards and keeps configured columns as drop targets', async () => {
  const { taskBoard, taskFilter, canMove, moveTarget, NO_COLUMN } = await load('workspace-format.js');
  const cards = [
    { key: 'g/a#1', iid: 1, project: 'g/a', title: 'Invoice export', labels: ['To Do', 'backend'], column: 'To Do', columns: ['To Do', 'Doing', 'Review'], runs: [] },
    { key: 'g/a#2', iid: 2, project: 'g/a', title: 'Login fix', labels: ['Doing'], column: 'Doing', columns: ['To Do', 'Doing', 'Review'], runs: [{ outcome: 'delivered' }] },
    { key: 'g/b#3', iid: 3, project: 'g/b', title: 'Report page', labels: [], column: null, runs: [] }
  ];
  const board = taskBoard(cards);
  assert.deepEqual(board.map((column) => [column.name, column.items.map((card) => card.iid), column.droppable]), [['To Do', [1], true], ['Doing', [2], true], ['Review', [], true], [NO_COLUMN, [3], false]]);
  assert.deepEqual(taskFilter(cards, { project: 'g/a', worked: 'todo' }).map((card) => card.iid), [1]);
  assert.deepEqual(taskFilter(cards, { label: 'backend' }).map((card) => card.iid), [1]);
  assert.deepEqual(taskFilter(cards, { query: 'report #3' }).map((card) => card.iid), [3]);
  assert.equal(canMove(cards[0], 'Doing'), true);
  assert.equal(canMove(cards[0], 'To Do'), false, 'same column');
  assert.equal(canMove(cards[0], 'Security'), false, 'not one of the project columns');
  assert.equal(canMove(cards[0], NO_COLUMN), false);
  assert.equal(canMove(cards[2], 'Doing'), true, 'a project without configured columns accepts any column');
  const other = { key: 'g/c#4', iid: 4, project: 'g/c', title: 'x', labels: ['Todo'], column: 'Todo', columns: ['Done', 'Todo'], runs: [] };
  const merged = taskBoard([...cards, other], { keepEmpty: false });
  assert.deepEqual(merged.map((column) => [column.name, column.items.map((card) => card.iid)]), [['To Do', [1, 4]], ['Doing', [2]], [NO_COLUMN, [3]]], '"Todo" and "To Do" are one column; empty columns hidden; flow order');
  assert.equal(moveTarget(other, merged[1]), null, 'g/c has no Doing column');
  assert.equal(moveTarget(cards[1], merged[0]), 'To Do', 'the label sent is the card project\'s own spelling');
  assert.equal(moveTarget(other, { key: 'done', name: 'Done' }), 'Done');
});

test('W-11: the Gantt layout puts plan and actual bars on one day axis and groups rows by phase', async () => {
  const { ganttLayout } = await load('workspace-format.js');
  const now = new Date(2026, 10, 10, 12).getTime();
  const plan = { rows: [
    { id: 'r1', task: 'API', phase: 'Backend', start: '2026-11-02', end: '2026-11-06', actual: { start: new Date(2026, 10, 3, 9).toISOString(), end: new Date(2026, 10, 8, 9).toISOString() } },
    { id: 'r2', task: 'Retry', phase: 'Backend', start: '2026-11-09', end: '2026-11-12', actual: { start: new Date(2026, 10, 9, 9).toISOString(), end: null } },
    { id: 'r3', task: 'Page', phase: 'Frontend', start: '2026-11-16', end: '2026-11-20', actual: null }
  ] };
  const week = ganttLayout(plan, { now, zoom: 'week' });
  assert.deepEqual(week.groups.map((group) => [group.name, group.rows.length]), [['Backend', 2], ['Frontend', 1]]);
  const [api, retry, page] = week.rows;
  assert.equal(api.plan.width, 5 * 30, 'five planned days');
  assert.equal(api.actualBar.left - api.plan.left, 30, 'started a day late');
  assert.equal(api.actualBar.width, 6 * 30, 'the 3rd to the 8th');
  assert.equal(retry.actualBar.open, true, 'an open row runs up to now');
  assert.equal(page.actualBar, null);
  assert.ok(week.today > retry.plan.left && week.today < page.plan.left);
  assert.ok(week.ticks.every((tick) => tick.x >= 0 && tick.x <= week.width));
  assert.equal(ganttLayout(plan, { now, zoom: 'month' }).rows[0].plan.width, 5 * 9);
  assert.deepEqual(ganttLayout({ rows: [] }).rows, []);
});

test('W-12: the ERD layout is tidy by default (parents left of children, no overlap, lone tables below) and follows dragged tables', async () => {
  const { erdLayout } = await load('workspace-format.js');
  const schema = {
    tables: [
      { name: 'users', columns: [{ name: 'id' }, { name: 'email' }] },
      { name: 'orders', columns: [{ name: 'id' }, { name: 'user_id' }] },
      { name: 'items', columns: [{ name: 'order_id' }, { name: 'product_id' }] },
      { name: 'products', columns: [{ name: 'id' }] },
      { name: 'tags', columns: [{ name: 'id' }] }
    ],
    refs: [
      { from: { table: 'orders', column: 'user_id' }, kind: '>', to: { table: 'users', column: 'id' } },
      { from: { table: 'items', column: 'order_id' }, kind: '>', to: { table: 'orders', column: 'id' } },
      { from: { table: 'items', column: 'product_id' }, kind: '>', to: { table: 'products', column: 'id' } }
    ]
  };
  const layout = erdLayout(schema);
  const at = Object.fromEntries(layout.tables.map((table) => [table.name, table]));
  assert.ok(at.users.x < at.orders.x && at.orders.x < at.items.x, 'a referenced table sits left of the table that points at it');
  assert.equal(at.products.x, at.users.x, 'tables that reference nothing share the first column');
  const graphBottom = Math.max(...['users', 'orders', 'items', 'products'].map((name) => at[name].y + at[name].height));
  assert.ok(at.tags.y > graphBottom, 'a table with no reference waits below the graph');
  for (const p of layout.tables) for (const q of layout.tables) {
    if (p === q) continue;
    const apart = p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y;
    assert.ok(apart, `${p.name} and ${q.name} do not overlap`);
  }
  assert.equal(layout.edges.length, 3);
  assert.match(layout.edges[0].d, /^M-?\d+ -?\d+ C/);
  // Barycenter ordering: users (parent of orders) lines up with orders, so the
  // two references do not cross.
  assert.ok(Math.abs(at.users.y - at.orders.y) <= Math.abs(at.products.y - at.orders.y), 'a parent sits level with its child');

  const moved = erdLayout(schema, { positions: { tags: { x: 900, y: 40 } } });
  const tags = moved.tables.find((table) => table.name === 'tags');
  assert.deepEqual([tags.x, tags.y, tags.moved], [900, 40, true]);
  const dragged = erdLayout(schema, { positions: { users: { x: 1200, y: 600 } } });
  const edge = dragged.edges.find((item) => item.to.table === 'users');
  assert.match(edge.d, / 1200 \d+$/, 'the edge ends on the dragged table');
  assert.deepEqual(erdLayout({ tables: [] }).tables, []);
});

test('Excalidraw scenes become plain SVG shapes: boxes, arrows with heads, multi-line text, rotation', async () => {
  const { sceneToSvg } = await import(pathToFileURL(path.join(STUDIO, 'js', 'excalidraw.js')).href);
  const drawing = sceneToSvg({
    background: '#fff8e1',
    elements: [
      { id: 'r', type: 'rectangle', x: 0, y: 0, width: 100, height: 50, strokeColor: '#1e1e1e', backgroundColor: '#a5d8ff', fillStyle: 'solid', roundness: { type: 3 }, angle: Math.PI / 2 },
      { id: 'a', type: 'arrow', x: 100, y: 25, points: [[0, 0], [80, 0]], endArrowhead: 'arrow', strokeStyle: 'dashed', strokeWidth: 2 },
      { id: 't', type: 'text', x: 10, y: 60, width: 80, height: 50, text: 'Login\nflow', fontSize: 20, fontFamily: 1, textAlign: 'center' },
      { id: 'bad', type: 'rectangle', x: 0, y: 0, width: 10, height: 10, strokeColor: 'red;stroke:url(javascript:1)' }
    ]
  });
  assert.equal(drawing.background, '#fff8e1');
  const [rect, arrow, head, text, bad] = drawing.shapes;
  assert.equal(rect.kind, 'rect');
  assert.ok(rect.rx > 0, 'rounded corners');
  assert.match(rect.transform, /^rotate\(90 50 25\)$/);
  assert.equal(arrow.d, 'M100 25 L180 25');
  assert.ok(arrow.dash, 'dashed');
  assert.match(head.d, /L180 25/, 'the arrowhead points at the end');
  assert.deepEqual(text.lines.map((line) => line.text), ['Login', 'flow']);
  assert.equal(text.anchor, 'middle');
  assert.match(text.font, /Virgil/);
  assert.equal(bad.stroke, '#1e1e1e', 'a colour that is not a colour falls back');
  assert.match(drawing.viewBox, /^-40 -40 /);
  assert.deepEqual(sceneToSvg({ elements: [] }).shapes, []);
});

test('Studio cleanup: finished Runs read as ended, rows drop repeated facts, sync errors group, carried Runs do not stretch the Planner', async () => {
  const format = await load('workspace-format.js');
  const now = new Date(2026, 10, 30, 12, 0).getTime();
  // A project's current Run that already finished says how and when it ended.
  const done = { state: 'DELIVERED', finished: true, endedAt: new Date(now - 2 * 3_600_000).toISOString(), elapsedMs: 36 * 60_000 };
  assert.equal(format.runClock(done, now), 'Delivered 2 h ago · took 36 min');
  assert.equal(format.runClock({ state: 'MAKER_COMPLETE', finished: false, elapsedMs: 64 * 60_000 }, now), '1 h 4 min so far');
  // List rows already show the outcome chip, the duration and a blocking tag.
  const record = { outcome: 'delivered', durationMs: 29 * 60_000, waits: { totalMs: 17 * 60_000 }, iterations: 1, findings: { blocking: 2 } };
  assert.equal(format.runSentence(record, { brief: true }), 'waited 17 min for you · 1 iteration');
  // One host-wide sync error shows once with the projects it hit.
  const groups = format.groupErrors([
    { source: 'h/a', message: 'glab is not signed in to h', fix: 'glab auth login --hostname h' },
    { source: 'h/b', message: 'glab is not signed in to h', fix: 'glab auth login --hostname h' },
    { source: 'g/c', message: 'glab is not signed in to g', fix: 'glab auth login --hostname g' }
  ]);
  assert.deepEqual(groups.map((group) => group.sources), [['h/a', 'h/b'], ['g/c']]);
  // A Run carried over from three days ago must not pull the axis back to 00:00.
  const day = new Date(2026, 10, 30, 0, 0).getTime();
  const at = (h, m = 0) => new Date(2026, 10, 30, h, m).toISOString();
  const plan = format.dayLanes([
    { runId: 'old', projectId: 'p', outcome: 'cancelled', startedAt: new Date(day - 3 * 86_400_000).toISOString(), endedAt: at(9, 30) },
    { runId: 'new', projectId: 'p', outcome: 'delivered', startedAt: at(9, 10), endedAt: at(9, 50) }
  ], day, now);
  assert.notEqual(plan.hours[0].label, '00:00', 'the axis starts near today\'s first Run');
  const carried = plan.lanes[0].bars.find((bar) => bar.record.runId === 'old');
  assert.equal(carried.left, 0, 'the carried Run is clipped at the left edge');
});

test('page motion animates only what is on screen and lands a long list in one beat', async () => {
  const motion = source('motion.js');
  const body = motion.slice(motion.indexOf('export function page('));
  for (const call of ['tiles', 'cards', 'grow', 'rows', 'pop', 'draw', 'bars']) {
    assert.match(body, new RegExp(`${call}\\(inView\\(all\\(root,`), `${call} only gets on-screen elements`);
  }
  for (const fn of ['tiles', 'cards', 'rows']) {
    const at = motion.indexOf(`export function ${fn}(`);
    const fnBody = motion.slice(at, motion.indexOf('\n}\n', at));
    assert.match(fnBody, /arrive\(targets,[\s\S]*max: 0\.\d+/, `${fn} runs on WAAPI and caps its total stagger`);
    assert.doesNotMatch(fnBody, /gsap\./, `${fn} does not use the main-thread GSAP loop`);
  }
  assert.match(motion, /el\.animate\(\[from\(index\), \{ opacity: 1, transform: 'none' \}\]/, 'entrances animate only opacity and transform');
  assert.match(motion, /fill: 'backwards'/, 'an element waiting for its stagger is already in its start state');
  const { inView } = await import(require('node:url').pathToFileURL(require('node:path').join(STUDIO, 'src', 'motion.js')).href);
  globalThis.innerHeight = 900;
  const el = (top, height = 40, width = 100) => ({ getBoundingClientRect: () => ({ top, bottom: top + height, width }) });
  const list = [el(10), el(850), el(960), el(2000), el(-500), el(100, 40, 0)];
  assert.deepEqual(inView(list).map((item) => list.indexOf(item)), [0, 1, 2], 'on screen plus an 80px margin; hidden or far rows are skipped');
});

test('the page entrance plays once per visit; modals stay centred; exits ease out', () => {
  const motion = source('motion.js');
  const pageBody = motion.slice(motion.indexOf('export function page('), motion.indexOf('export function switchTheme('));
  assert.match(pageBody, /if \(settled\(\)\) return;\s*firstEntrance = false;/, 'route changes skip the page choreography');
  const titleBody = motion.slice(motion.indexOf('export function title('), motion.indexOf('export function tiles('));
  assert.match(titleBody, /if \(settled\(\)\) \{/, 'the split title rises only on the first page');
  assert.match(motion, /settled\(\) && !state\.seen/, 'counters on a later page show their value without counting up');
  const outBody = motion.slice(motion.indexOf('export function overlayOut('), motion.indexOf('export function toastIn('));
  assert.doesNotMatch(outBody, /ease: '[a-z0-9]+\.in'/, 'overlay exits ease out');
  assert.doesNotMatch(motion, /power\d\.in'/, 'no ease-in curve in UI motion');
  assert.match(motion, /scale: 0\.95, opacity: 0, transformOrigin: '50% 50%' \}, \{ scale: 1, opacity: 1, duration: d\(0\.28\), ease: 'expo\.out'/, 'modal grows from its centre without overshoot');
  assert.doesNotMatch(source('components/Modal.svelte'), /origin/, 'modal ignores the click point');
  assert.match(motion, /\[trail\]: next\[trail\], duration: 0\.3,/, 'the nav pill settles in 0.3s');
});

test('route changes are one cheap WAAPI fade per view, never drop a click, and refetch after the entrance', () => {
  const motion = source('motion.js');
  const leaveBody = motion.slice(motion.indexOf('export function leave('), motion.indexOf('export function enter('));
  assert.match(leaveBody, /view\.animate\(/);
  assert.doesNotMatch(leaveBody, /getBoundingClientRect|gsap\./, 'leaving reads no layout and starts no per-card tweens');
  assert.match(leaveBody, /duration: 110/, 'the old view is gone in about a tenth of a second');
  const app = source('App.svelte');
  assert.match(app, /if \(route\.page !== shown\) travel\(route\.page\);/, 'a tab clicked during a transition is not lost');
  const store = source('store.svelte.js');
  assert.match(store, /export function loadRunsSoon\(delay = 450\)/);
  for (const page of ['pages/RunsPage.svelte', 'pages/PlannerPage.svelte']) assert.match(source(page), /loadRunsSoon\(\);/, `${page} refreshes after its entrance`);
});

test('a refresh that brings the same data does not re-render, and off-screen rows skip layout and paint', () => {
  const store = source('store.svelte.js');
  assert.match(store, /export function changed\(key, value\)/);
  for (const key of ['projects', 'inbox', 'runs']) assert.match(store, new RegExp(`if \\(changed\\('${key}', next\\)\\) studio\\.${key} = next;`), `${key} is replaced only when it changed`);
  assert.doesNotMatch(store, /studio\.(runs|inbox|projects) = await/, 'no loader assigns a fetch result unchecked');
  const css = fs.readFileSync(path.join(STUDIO, 'styles.css'), 'utf8');
  // The intrinsic size is the content box (61px row minus 24px padding); 62px made off-screen rows 86px tall, then shrink on paint.
  assert.match(css, /\.lrow\{content-visibility:auto;contain-intrinsic-size:auto 37px\}/, 'long Run and Inbox lists render only what is near the screen');
});

test('worst-case data: long names, huge counts and cut-off text stay usable', () => {
  const css = fs.readFileSync(path.join(STUDIO, 'styles.css'), 'utf8');
  assert.match(css, /\.chead h2,\.chead h3\{[^}]*overflow-wrap:anywhere/, 'a long project path wraps instead of running under the pin button');
  assert.match(css, /\.btn--fit\{max-width:100%;min-width:0\}/, 'a button labelled with data cannot outgrow its row');
  assert.match(css, /\.tip\{[^}]*max-width:min\(420px,calc\(100vw - 24px\)\)/, 'long tips wrap inside the screen');
  const projects = source('pages/ProjectsPage.svelte');
  assert.match(projects, /class="btn btn--sm btn--fit" title=\{book\.name\}.*<Icon name="book" size="sm" \/><span class="btn__text">\{book\.name\}<\/span>/);
  assert.match(projects, /const healthById = \$derived\(/, 'health is computed once per project');
  assert.doesNotMatch(projects, /projectHealth\(project, studio\.runs/, 'no card filters the whole run log');
  const bar = source('components/Sidebar.svelte');
  assert.match(bar, /const badge = \(n\) => \(n > 99 \? '99\+' : String\(n\)\);/);
  assert.match(bar, /\{badge\(counts\[page\.id\]\)\}/);
  assert.match(bar, /aria-label=\{counts\[page\.id\] \? `\$\{page\.label\}, \$\{counts\[page\.id\]\}` : undefined\}/, 'the exact count is in the accessible name');
  const tip = source('components/Tooltip.svelte');
  assert.match(tip, /function truncated\(start\)/, 'cut-off text shows its full value on hover');
  assert.match(tip, /el\.closest\('\[data-tip\], \[title\]'\)/, 'an explicit tip or native title wins');
});

test('pages do not shift after their data arrives', () => {
  const store = source('store.svelte.js');
  assert.match(store, /studio\.pinsLoaded = true;/, 'the store says when pins are in');
  const runs = source('pages/RunsPage.svelte');
  assert.match(runs, /const ready = \$derived\(studio\.runsLoaded && studio\.pinsLoaded\);/, 'Runs waits for pins: the default scope depends on them');
  assert.match(runs, /const list = \$derived\(!ready \? \[\] :/);
  const projects = source('pages/ProjectsPage.svelte');
  assert.match(projects, /\{#if !studio\.runsLoaded \|\| !booksLoaded\}/, 'Projects ranks and sizes cards only once runs and specbooks are in');
  const inbox = source('pages/InboxPage.svelte');
  assert.match(inbox, /disabled=\{!studio\.inbox\.unread\}><Icon name="check" \/>Mark all read/, 'Mark all read keeps its place when nothing is unread');
  assert.doesNotMatch(inbox, /\{#if studio\.inbox\.unread\}<button/);
  const css = fs.readFileSync(path.join(STUDIO, 'styles.css'), 'utf8');
  assert.match(css, /\.kpi__foot\{[^}]*min-height:30px/, 'KPI footers reserve the chip height');
});

test('the Runs board has a column per loop stage, then Needs you, Delivered and Stopped', async () => {
  const { stageColumns, stageOf, boardMove } = await load('workspace-format.js');
  const run = (runId, extra) => ({ projectId: 'p', runId, ...extra });
  const columns = stageColumns([
    run('a', { outcome: 'in_progress', state: 'STARTED' }),
    run('b', { outcome: 'in_progress', state: 'VERIFIED' }),
    run('c', { outcome: 'in_progress', state: 'GOAL_FROZEN', waits: { items: [{ kind: 'question', to: null }] } }),
    run('d', { outcome: 'in_progress', state: 'REVIEWED' }),
    run('e', { outcome: 'delivered', state: 'DELIVERED' }),
    run('f', { outcome: 'cancelled', state: 'CANCELLED' })
  ], new Set(['p:d']));
  assert.deepEqual(columns.map((column) => [column.id, column.items.map((item) => item.runId).join('')]), [['goal', 'a'], ['maker', ''], ['verify', ''], ['review', 'b'], ['judge', ''], ['deliver', ''], ['needs', 'cd'], ['delivered', 'e'], ['stopped', 'f']]);
  assert.equal(stageColumns([]).some((column) => column.id === 'stopped'), false, 'Stopped shows only when it has Runs');
  assert.equal(stageOf({ state: 'JUDGED_PASS' }), 'deliver');
  assert.deepEqual(boardMove([2, 0, 3], [0, 1], 'l'), [2, 1], 'an empty column is skipped');
  assert.deepEqual(boardMove([2, 0, 3], [0, 1], 'j'), [0, 1], 'the last card stays put');
  assert.deepEqual(boardMove([2, 0, 3], [2, 2], 'H'), [0, 1], 'the row is kept where the next column has one');
  assert.equal(boardMove([2], [0, 0], 'x'), null);
  const page = source('pages/RunsPage.svelte');
  assert.match(page, /const openRun = \(run\) => go\('run', \{ project: run\.projectId, id: run\.runId \}\);/, 'a Run opens on its own page');
  assert.match(page, /onkeydown=\{boardKeys\}/);
});

test('the Run page timeline says in plain words what each gate did, and when', async () => {
  const { timelineRows } = await load('workspace-format.js');
  const rows = timelineRows([
    { at: '2026-12-01T10:00:00Z', gate: 'start', from: null, to: 'STARTED' },
    { at: '2026-12-01T10:05:00Z', gate: 'goal', from: 'STARTED', to: 'GOAL_FROZEN', actor: 'Ega' },
    { at: '2026-12-01T10:40:00Z', gate: 'run-metadata', from: 'GOAL_FROZEN', to: 'GOAL_FROZEN' },
    { at: '2026-12-01T11:40:00Z', gate: 'judge', from: 'REVIEWED', to: 'GOAL_FROZEN' }
  ], '2026-12-01T10:00:00Z');
  assert.deepEqual(rows.map((row) => [row.offset, row.label, row.stage]), [['0s', 'Run started', 'goal'], ['5m', 'Goal frozen', 'goal'], ['40m', 'Renamed', 'goal'], ['1h 40m', 'Sent back for another Build', 'judge']]);
  assert.equal(rows[1].actor, 'Ega');
  assert.equal(rows[3].back, true);
});

test('the Run page: the loop, what happened and the output, reached from the Runs page and the drawer', async () => {
  const router = source('router.svelte.js');
  assert.match(router, /export const SUBPAGES = \[\{ id: 'run', label: 'Run', icon: 'runs', group: 'Work', parent: 'runs' \}\];/);
  const page = source('pages/RunPage.svelte');
  for (const id of ['run-plan', 'run-feed']) assert.match(page, new RegExp(`aria-labelledby="${id}"`));
  assert.match(page, /<aside class="runpage__out" aria-label="Output">/);
  assert.match(page, /onfreeze\(\{ projectId, runId, goalHash: waiting\.goalHash/, 'Freeze works here as in the drawer');
  assert.match(page, /studio\.crumb = title;/, 'the breadcrumb names the Run');
  assert.match(source('components/RunDrawer.svelte'), /go\('run', \{ project: projectId, id: runId \}\)/);
  assert.match(source('App.svelte'), /if \(key === 'escape' && route\.page === 'run'\) go\('runs'\);/);
  const html = await renderComponent('pages/RunPage.svelte', { onfreeze: noop, oncancel: noop });
  assert.match(html, /This link names no Run\./, 'a link without a Run says so');
});

test('Home: a greeting, the facts of the day and a composer that writes the ael run command', async () => {
  const { runCommand } = await load('workspace-format.js');
  assert.equal(runCommand('  fix  the "login" $HOME `x` \\ bug '), 'ael run "fix the \\"login\\" \\$HOME \\`x\\` \\\\ bug"', 'quoted for a POSIX shell');
  assert.equal(runCommand('   '), '');
  const html = await renderComponent('pages/StudioPage.svelte', { onfreeze: noop, oncancel: noop });
  assert.match(html, /<section class="hero" aria-labelledby="hello">/);
  assert.match(html, /<h1 id="hello" class="hero__title">Good (morning|afternoon|evening)<\/h1>/);
  assert.match(html, /<textarea id="composer-task"/);
  assert.match(html, /Copy command/);
  assert.match(html, /Studio does not start Runs\./, 'the composer says Studio only writes the command');
  assert.doesNotMatch(html, /class="kpis"/, 'the KPI tiles are gone from Home');
  assert.match(source('pages/StudioPage.svelte'), /const openRun = \(projectId, runId\) => go\('run', \{ project: projectId, id: runId \}\);/);
});

test('Inbox: what needs you, one at a time, Run waits first, with J/K/Y/N', async () => {
  const { inboxQueue } = await load('workspace-format.js');
  const wait = (runId, kind, since) => ({ project: { name: 'API' }, run: { targetId: 'p1', runId, task: `Task ${runId}`, waiting: { kind, since, goalHash: 'h' } } });
  const queue = inboxQueue(
    [wait('r2', 'question', '2026-12-21T10:00:00Z'), wait('r1', 'freeze', '2026-12-21T09:00:00Z')],
    [{ id: 'e1', key: 'g/r#7', title: 'Card', project: 'g/r', at: '2026-12-21T08:00:00Z', unread: true, isNew: true, ids: ['e1'], column: 'To Do' }, { id: 'e2', key: 'g/r#8', title: 'Old', at: '2026-12-20T08:00:00Z', unread: false, ids: ['e2'] }]
  );
  assert.deepEqual(queue.map((item) => item.key), ['wait:p1:r1', 'wait:p1:r2', 'card:e1'], 'waits first, oldest first; read cards drop out');
  assert.equal(queue[0].goalHash, 'h');
  const html = await renderComponent('components/NeedsQueue.svelte', { items: queue, onfreeze: noop });
  assert.match(html, /<h2 id="queue-h">Needs you<\/h2>/);
  assert.equal((html.match(/class="qchip/g) || []).length, 3);
  assert.match(html, /Goal waits for Freeze · API/);
  assert.match(html, /Freeze<span class="kbd">Y<\/span>/);
  assert.doesNotMatch(html, /Mark read/, 'a Run wait cannot be dismissed');
  const empty = await renderComponent('components/NeedsQueue.svelte', { items: [], onfreeze: noop });
  assert.match(empty, /Nothing needs you\./);
  const page = source('pages/InboxPage.svelte');
  assert.match(page, /const tab = \$derived\(TABS\.includes\(route\.params\.view\) \? route\.params\.view : 'queue'\);/, 'the Inbox opens on the queue');
  assert.match(source('components/StatusBar.svelte'), /'inbox:queue': \[/);
});

test('Activity: Runs, waits, cards and your own Studio actions in one feed, newest first', async () => {
  const { activityFeed, tokens } = await load('workspace-format.js');
  const feed = activityFeed(
    [{ projectId: 'p', runId: 'r1', projectName: 'API', title: 'Fix login', startedAt: '2026-12-21T09:00:00Z', endedAt: '2026-12-21T11:00:00Z', outcome: 'delivered', waits: { items: [{ kind: 'freeze', from: '2026-12-21T09:10:00Z', to: '2026-12-21T09:20:00Z' }] } }],
    [{ id: 'e1', at: '2026-12-21T10:00:00Z', kind: 'new', title: 'Card', project: 'g/r', key: 'g/r#7' }],
    [{ at: '2026-12-21T09:20:00Z', actor: 'Ega', action: 'freeze', runId: 'r1', project: 'API', ok: true }]
  );
  assert.deepEqual(feed.map((row) => row.label), ['Delivered', 'New card', 'Goal answered', 'Ega: freeze', 'Goal waited for you', 'Run started']);
  assert.equal(tokens(182_340), '182.3k');
  assert.equal(tokens(1_250_000), '1.3M');
  assert.equal(tokens(null), '—');
  const html = await renderComponent('pages/ActivityPage.svelte');
  assert.match(html, /<section class="card card--flush list-card" aria-label="Activity">/);
});

test('Usage and Health pages read their own endpoints and render without data', async () => {
  const usage = await renderComponent('pages/UsagePage.svelte');
  assert.match(usage, /Studio shows counts, not prices\./);
  const health = await renderComponent('pages/HealthPage.svelte');
  assert.match(health, /Whether Studio and what it reads are working\./);
  assert.match(source('pages/HealthPage.svelte'), /fetchHealth\(\)/);
  assert.match(source('pages/UsagePage.svelte'), /fetchUsage\(query\)/);
});
