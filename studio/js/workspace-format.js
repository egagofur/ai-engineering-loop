// Plain-language formatting for the Studio workspace. Pure: no DOM, so tests
// import it in Node. Times show in the viewer's own time zone.

export const STAGE_NAMES = { goal: 'Goal', maker: 'Build', verify: 'Verify', review: 'Review', judge: 'Judge', deliver: 'Deliver' };

export function duration(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return rest ? `${hours} h ${rest} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  const hoursLeft = hours % 24;
  return hoursLeft ? `${days} d ${hoursLeft} h` : `${days} d`;
}

const startOfDay = (ms) => {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

export function clock(iso, locale = 'en-GB') {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : '';
}

export function dayLabel(iso, now = Date.now(), locale = 'en-GB') {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Unknown day';
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return new Date(ms).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
}

export function relative(iso, now = Date.now(), locale = 'en-GB') {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const diff = Math.max(0, now - ms);
  if (diff < 45_000) return 'just now';
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days === 0) return `${Math.round(diff / 3_600_000)} h ago`;
  if (days === 1) return `Yesterday ${clock(iso, locale)}`;
  if (days < 7) return `${new Date(ms).toLocaleDateString(locale, { weekday: 'short' })} ${clock(iso, locale)}`;
  return new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

export function fullTime(iso, locale = 'en-GB') {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export const OUTCOMES = {
  delivered: { label: 'Delivered', tone: 'good', icon: 'pass' },
  reported: { label: 'Reported', tone: 'info', icon: 'file' },
  cancelled: { label: 'Cancelled', tone: 'quiet', icon: 'stop' },
  escalated: { label: 'Escalated', tone: 'bad', icon: 'alert' },
  in_progress: { label: 'In progress', tone: 'brand', icon: 'bolt' }
};

export function outcome(record) {
  return OUTCOMES[record && record.outcome] || OUTCOMES.in_progress;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// "Delivered in 29 min · waited 17 min for you · 1 iteration"
// brief: for rows that already show the outcome chip, duration and blocking
// tag, keep only what they do not ("waited 17 min for you · 1 iteration").
export function runSentence(record, { brief = false } = {}) {
  if (!record) return '';
  const parts = [];
  const result = outcome(record);
  if (brief) {
    // outcome, duration and blocking findings are shown beside the row
  } else if (record.outcome === 'in_progress') parts.push(`Running for ${duration(Date.now() - Date.parse(record.startedAt))}`);
  else parts.push(record.durationMs != null ? `${result.label} in ${duration(record.durationMs)}` : result.label);
  if (record.waits && record.waits.totalMs >= 60_000) parts.push(`waited ${duration(record.waits.totalMs)} for you`);
  parts.push(plural(record.iterations || 1, 'iteration'));
  if (!brief && record.findings && record.findings.blocking) parts.push(`${plural(record.findings.blocking, 'blocking finding')}`);
  return parts.join(' · ');
}

export function worked(runs) {
  const count = (runs || []).length;
  if (!count) return 'Not worked yet';
  if (count === 1) return 'Worked once';
  return `Worked ${count} times`;
}

// Share of the Run's time spent in each stage, for the stage strip.
export function stageShares(record) {
  const stages = (record && record.stages) || [];
  const total = stages.reduce((sum, stage) => sum + stage.ms, 0);
  return stages.map((stage) => ({ ...stage, name: STAGE_NAMES[stage.stage] || stage.stage, share: total ? stage.ms / total : 0 }));
}

export function groupByDay(records, now = Date.now(), key = 'startedAt') {
  const groups = [];
  for (const record of records) {
    const label = dayLabel(record[key], now);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(record);
    else groups.push({ label, date: record[key], items: [record] });
  }
  return groups;
}

export function initials(name) {
  return String(name || '?').split(/[\s._@-]+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase() || '?';
}

// Where an open Run is now, from its state: the stage it is working on.
export const STAGE_ORDER = ['goal', 'maker', 'verify', 'review', 'judge', 'deliver'];
const STATE_STAGE = { STARTED: 'goal', GOAL_FROZEN: 'maker', MAKER_COMPLETE: 'verify', VERIFIED: 'review', REVIEWED: 'judge', JUDGED_PASS: 'deliver' };

export function stageOf(record) {
  return STATE_STAGE[record && record.state] || 'goal';
}

// A Run waits for you while one of its waits has no answer yet.
export function isWaiting(record) {
  return Boolean(record && record.outcome === 'in_progress' && record.waits && (record.waits.items || []).some((wait) => wait.to == null));
}

// Runs board by loop stage: one column per stage for open Runs, then Needs
// you, Delivered and Stopped. `waiting` may name more waiting Runs (by
// projectId + runId) from the live project scan, which is fresher than the
// run log. Stopped holds Reported, Escalated and Cancelled; it shows only
// when it has Runs.
export function stageColumns(records, waiting = new Set()) {
  const key = (record) => `${record.projectId}:${record.runId}`;
  const columns = [
    ...STAGE_ORDER.map((stage) => ({ id: stage, kind: 'stage', label: STAGE_NAMES[stage], items: [] })),
    { id: 'needs', kind: 'needs', label: 'Needs you', items: [] },
    { id: 'delivered', kind: 'done', label: 'Delivered', items: [] },
    { id: 'stopped', kind: 'stopped', label: 'Stopped', items: [] }
  ];
  const byId = Object.fromEntries(columns.map((column) => [column.id, column]));
  for (const record of records || []) {
    const open = !OUTCOMES[record.outcome] || record.outcome === 'in_progress';
    if (open && (isWaiting(record) || waiting.has(key(record)))) byId.needs.items.push(record);
    else if (open) byId[stageOf(record)].items.push(record);
    else if (record.outcome === 'delivered') byId.delivered.items.push(record);
    else byId.stopped.items.push(record);
  }
  return columns.filter((column) => column.id !== 'stopped' || column.items.length);
}

// Move the focus on a board of columns: j/k (or arrows) within a column, h/l
// across columns, keeping the row where the next column has one.
export function boardMove(sizes, at, key) {
  const [column, row] = at;
  const step = { j: [0, 1], arrowdown: [0, 1], k: [0, -1], arrowup: [0, -1], l: [1, 0], arrowright: [1, 0], h: [-1, 0], arrowleft: [-1, 0] }[String(key).toLowerCase()];
  if (!step) return null;
  if (step[0]) {
    for (let next = column + step[0]; next >= 0 && next < sizes.length; next += step[0]) {
      if (sizes[next]) return [next, Math.min(row, sizes[next] - 1)];
    }
    return at;
  }
  return [column, Math.max(0, Math.min(sizes[column] - 1, row + step[1]))];
}

// Home's composer: the `ael run` command for a task, quoted for a POSIX
// shell (inside double quotes only \\ " $ and ` are special). Empty in, empty out.
export function runCommand(task) {
  const text = String(task || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return `ael run "${text.replace(/[\\"$`]/g, (ch) => `\\${ch}`)}"`;
}

// The Inbox queue (DESIGN.md §4.18): what needs you, one item at a time.
// Run waits come first, oldest first; then unread card activity, oldest
// first. `waits` is the store's waits() list; `activity` is
// collapseActivity() rows.
export function inboxQueue(waitList = [], activity = []) {
  const items = [];
  for (const { project, run } of waitList) {
    items.push({ key: `wait:${run.targetId}:${run.runId}`, kind: 'wait', wait: run.waiting.kind, at: run.waiting.since, title: run.task || run.runId, project: project.name, projectId: run.targetId, runId: run.runId, goalHash: run.waiting.goalHash || null });
  }
  for (const row of activity) {
    if (!row.unread) continue;
    items.push({ key: `card:${row.id}`, kind: 'card', event: row.isNew ? 'new' : row.kind, at: row.at, title: row.title, project: row.project, cardKey: row.key, ids: row.ids, from: row.from || null, column: row.column || null });
  }
  const time = (item) => Date.parse(item.at) || 0;
  return [...items.filter((item) => item.kind === 'wait').sort((a, b) => time(a) - time(b)), ...items.filter((item) => item.kind === 'card').sort((a, b) => time(a) - time(b))];
}

// Token counts the way the receipt writes them: 182k, 1.2M.
export function tokens(value) {
  if (value == null || !Number.isFinite(value)) return '—';
  if (value >= 1e6) return `${Math.round(value / 1e5) / 10}M`;
  if (value >= 1e3) return `${Math.round(value / 100) / 10}k`;
  return String(value);
}

// The Activity feed (DESIGN.md §4.21): one row per thing that happened,
// newest first, across Runs, waits, cards and Studio's own writes. `runs` are
// run-log records, `events` inbox events, `audit` audit-log entries.
export function activityFeed(runs = [], events = [], audit = [], { limit = 150 } = {}) {
  const rows = [];
  for (const run of runs) {
    const base = { projectId: run.projectId, runId: run.runId, project: run.projectName, title: run.title };
    if (run.startedAt) rows.push({ ...base, id: `start:${run.projectId}:${run.runId}`, at: run.startedAt, kind: 'run', icon: 'runs', label: 'Run started' });
    for (const wait of (run.waits && run.waits.items) || []) {
      const what = { freeze: 'Goal', question: 'Question', approval: 'Delivery approval' }[wait.kind] || 'Question';
      if (wait.from) rows.push({ ...base, id: `wait:${run.projectId}:${run.runId}:${wait.from}`, at: wait.from, kind: 'wait', icon: 'bolt', label: `${what} waited for you` });
      if (wait.to) rows.push({ ...base, id: `answer:${run.projectId}:${run.runId}:${wait.to}`, at: wait.to, kind: 'answer', icon: 'check', label: `${what} answered` });
    }
    if (run.endedAt && OUTCOMES[run.outcome] && run.outcome !== 'in_progress') rows.push({ ...base, id: `end:${run.projectId}:${run.runId}`, at: run.endedAt, kind: run.outcome, icon: OUTCOMES[run.outcome].icon, label: OUTCOMES[run.outcome].label });
  }
  for (const event of events) {
    rows.push({ id: `card:${event.id}`, at: event.at, kind: 'card', icon: 'card', label: event.kind === 'new' ? 'New card' : 'Card moved', title: event.title, project: event.project, cardKey: event.key });
  }
  for (const entry of audit) {
    if (!entry || !entry.at) continue;
    rows.push({ id: `audit:${entry.at}:${entry.action || ''}:${entry.key || entry.runId || ''}`, at: entry.at, kind: 'audit', icon: 'user', label: `${entry.actor || 'You'}: ${String(entry.action || 'change').replace(/[-_]/g, ' ')}${entry.ok === false ? ' (failed)' : ''}`, title: entry.title || entry.key || entry.runId || '', project: entry.project || '' });
  }
  return rows.filter((row) => Number.isFinite(Date.parse(row.at))).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit);
}

// The Run page timeline: one row per gate in the Run's history, in plain
// words, with the time since the Run started and the stage it belongs to.
const STATE_EVENT = {
  STARTED: 'Run started',
  GOAL_FROZEN: 'Goal frozen',
  REPORTED: 'Report written',
  MAKER_COMPLETE: 'Build finished',
  VERIFIED: 'Verification passed',
  REVIEWED: 'Review finished',
  JUDGED_PASS: 'Judge passed',
  DELIVERED: 'Delivered',
  ESCALATED: 'Escalated to a human',
  CANCELLED: 'Cancelled'
};
const STATE_DONE_STAGE = { STARTED: 'goal', GOAL_FROZEN: 'goal', REPORTED: 'maker', MAKER_COMPLETE: 'maker', VERIFIED: 'verify', REVIEWED: 'review', JUDGED_PASS: 'judge', DELIVERED: 'deliver', ESCALATED: 'judge', CANCELLED: 'goal' };
const GATE_EVENT = { 'run-metadata': 'Renamed', tier: 'Tier changed', abandon: 'Cancelled' };

function offset(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.round((ms % 3_600_000) / 60_000);
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

export function timelineRows(history, startedAt = null) {
  const list = Array.isArray(history) ? history : [];
  const start = Date.parse(startedAt || (list[0] && list[0].at));
  return list.map((entry) => {
    const moved = entry.to && entry.to !== entry.from;
    // Judge sent the Run back: REVIEWED -> GOAL_FROZEN starts another Build.
    const back = entry.from === 'REVIEWED' && entry.to === 'GOAL_FROZEN';
    const label = back ? 'Sent back for another Build' : moved ? STATE_EVENT[entry.to] || entry.to : GATE_EVENT[entry.gate] || entry.gate || 'Updated';
    return { at: entry.at, offset: offset(Date.parse(entry.at) - start), label, gate: moved ? entry.gate || null : null, actor: entry.actor || null, stage: back ? 'judge' : STATE_DONE_STAGE[entry.to] || 'goal', back };
  });
}

// One day as lanes: a row per project, a bar per Run on an hour axis, waits
// marked inside each bar, and how many Runs overlapped at the busiest moment.
// Positions are fractions (0..1) of the shown window so the view only maps
// them to CSS; the window hugs the day's work (at least 8 hours).
export function dayLanes(records, day = Date.now(), now = Date.now()) {
  const dayStart = startOfDay(day);
  const dayEnd = dayStart + 86_400_000;
  const spans = [];
  for (const record of records || []) {
    const start = Date.parse(record.startedAt);
    if (!Number.isFinite(start)) continue;
    const ended = Date.parse(record.endedAt);
    // An open Run counts as live only while it shows activity; a Run left
    // open for days ends at its last activity instead of filling every day.
    const last = Date.parse(record.lastActivityAt);
    const recent = !Number.isFinite(last) || now - last < 30 * 60_000;
    const open = record.outcome === 'in_progress' && !Number.isFinite(ended);
    const end = Number.isFinite(ended) ? ended : open ? (recent ? now : last) : start + (record.durationMs || 0);
    if (end < dayStart || start >= dayEnd) continue;
    spans.push({ record, start: Math.max(start, dayStart), end: Math.min(Math.max(end, start + 60_000), dayEnd), live: open && recent, carried: start < dayStart });
  }
  if (!spans.length) return { dayStart, from: dayStart + 8 * 3_600_000, to: dayStart + 18 * 3_600_000, hours: [], lanes: [], peak: 0, busyMs: 0, count: 0 };
  const hour = 3_600_000;
  // A Run carried over from an earlier day must not stretch the axis back to
  // midnight: the axis starts at today's first start, and the carried bar is
  // clipped at the left edge.
  const today = spans.filter((span) => !span.carried);
  let from = Math.floor(Math.min(...(today.length ? today : spans).map((span) => span.start)) / hour) * hour;
  let to = Math.ceil(Math.max(...spans.map((span) => span.end)) / hour) * hour;
  if (to - from < 8 * hour) {
    const pad = Math.ceil((8 * hour - (to - from)) / 2 / hour) * hour;
    from = Math.max(dayStart, from - pad);
    to = Math.min(dayEnd, from + Math.max(8 * hour, to - from));
  }
  for (const span of spans) {
    if (span.start < from) span.start = from;
    if (span.end < span.start + 60_000) span.end = Math.min(span.start + 60_000, to);
  }
  const width = to - from;
  const at = (ms) => (ms - from) / width;
  const hours = [];
  for (let ms = from; ms <= to; ms += hour) hours.push({ at: at(ms), label: new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) });
  const byProject = new Map();
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    const key = span.record.projectId || span.record.projectName || '?';
    if (!byProject.has(key)) byProject.set(key, { projectId: span.record.projectId, projectName: span.record.projectName || key, bars: [], rows: [] });
    const lane = byProject.get(key);
    // Overlapping Runs in one project stack on sub-rows instead of covering each other.
    let row = lane.rows.findIndex((endAt) => endAt <= span.start);
    if (row < 0) row = lane.rows.push(0) - 1;
    lane.rows[row] = span.end;
    const waits = ((span.record.waits && span.record.waits.items) || []).map((wait) => {
      const a = Math.max(Date.parse(wait.from), span.start);
      const b = Math.min(Date.parse(wait.to), span.end);
      return Number.isFinite(a) && Number.isFinite(b) && b > a ? { left: (a - span.start) / (span.end - span.start), width: (b - a) / (span.end - span.start), kind: wait.kind } : null;
    }).filter(Boolean);
    // A finished Run (delivered, reported, cancelled, escalated) reads as ended:
    // its bar stops at the terminal gate and never looks like it is running.
    const ended = Boolean(span.record.outcome) && span.record.outcome !== 'in_progress';
    lane.bars.push({ record: span.record, row, left: at(span.start), width: Math.max(at(span.end) - at(span.start), 0.004), live: span.live, ended, waits, start: span.start, end: span.end });
  }
  const edges = spans.flatMap((span) => [[span.start, 1], [span.end, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let open = 0;
  let peak = 0;
  let busyMs = 0;
  let last = null;
  for (const [ms, delta] of edges) {
    if (open > 0 && last != null) busyMs += ms - last;
    open += delta;
    peak = Math.max(peak, open);
    last = ms;
  }
  const lanes = [...byProject.values()].map(({ rows, ...lane }) => ({ ...lane, depth: rows.length }));
  return { dayStart, from, to, hours, lanes, peak, busyMs, count: spans.length, now: now >= from && now <= to ? at(now) : null };
}

export function daySentence(plan) {
  if (!plan.count) return 'No Runs on this day.';
  const projects = plan.lanes.length;
  const parts = [`${plural(plan.count, 'Run')} across ${plural(projects, 'project')}`, `busy for ${duration(plan.busyMs)}`];
  if (plan.peak > 1) parts.push(`up to ${plan.peak} at the same time`);
  return `${parts.join(', ')}.`;
}

// Tasks board: GitLab cards as columns. A card shows in its lane (the server
// picks it: board list, workflow label, else "Open"/"Closed"); its project's
// board columns stay even when empty, so a card can be dropped there. A state
// column ("Open") is not a label, so it is not a drop target. Cards from an
// older server without a lane fall back to "No column".
export const NO_COLUMN = 'No column';
const laneName = (card) => card.lane || card.column || null;

export function taskFilter(cards, { project = 'all', label = 'all', worked: state = 'all', query = '' } = {}) {
  const words = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
  return (cards || []).filter((card) => {
    if (project !== 'all' && card.project !== project) return false;
    if (label !== 'all' && !(card.labels || []).some((item) => columnKey(item) === columnKey(label))) return false;
    const runs = (card.runs || []).length;
    if (state === 'todo' && runs) return false;
    if (state === 'worked' && !runs) return false;
    if (!words.length) return true;
    const text = `${card.title} #${card.iid} ${card.project} ${(card.labels || []).join(' ')}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

// Columns from different projects with the same meaning ("To Do", "Todo",
// "todo") are one column; they are ordered the way work moves.
export const columnKey = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const FLOW = ['backlog', 'todo', 'open', 'ready', 'doing', 'inprogress', 'wip', 'mergerequest', 'codereview', 'review', 'readytoreview', 'inreview', 'readytotest', 'testing', 'ontest', 'inqa', 'qa', 'qafailed', 'passedqa', 'donedev', 'donedevelopment', 'readytoteststaging', 'stagingtest', 'passedstaging', 'readytodeploy', 'done', 'closed'];

// "workflow::Doing" reads as "Doing" in a column header.
const label = (name) => String(name).split('::').pop().trim() || String(name);

export function taskBoard(cards, { keepEmpty = true } = {}) {
  const names = new Map();
  const add = (name) => { const key = columnKey(name); if (key && !names.has(key)) names.set(key, name); };
  const colors = new Map();
  const stateKeys = new Set();
  for (const card of cards) {
    add(laneName(card));
    const key = columnKey(laneName(card));
    if (card.laneColor && !colors.has(key)) colors.set(key, card.laneColor);
    if (card.laneSource === 'state') stateKeys.add(key);
  }
  for (const card of cards) for (const name of card.columns || []) add(name);
  const rank = (key, index) => (FLOW.includes(key) ? FLOW.indexOf(key) : FLOW.length + index);
  const columns = [...names.entries()]
    .map(([key, name], index) => ({ key, name, title: label(name), order: rank(columnKey(label(name)), index), droppable: !stateKeys.has(key), color: colors.get(key) || null, items: cards.filter((card) => columnKey(laneName(card)) === key) }))
    .sort((a, b) => a.order - b.order)
    .filter((column) => keepEmpty || column.items.length)
    .map(({ order, ...column }) => column);
  const loose = cards.filter((card) => !laneName(card));
  if (loose.length) columns.push({ key: '', name: NO_COLUMN, droppable: false, items: loose });
  return columns;
}

// The label to send when this card is dropped on a column, or null when the
// card's own project has no such column.
export function moveTarget(card, column) {
  if (column && typeof column === 'object' && column.droppable === false) return null;
  const key = typeof column === 'string' ? columnKey(column) : column && column.key;
  if (!card || !key || key === columnKey(card.lane || card.column)) return null;
  if (card.columns && card.columns.length) return card.columns.find((name) => columnKey(name) === key) || null;
  return typeof column === 'string' ? column : column.name;
}

export function canMove(card, column) {
  return Boolean(moveTarget(card, column));
}

// Report metric values for tiles: "42 min", "67%", "1.4", "5".
export function metricValue(metric, value = metric && metric.value) {
  if (value === null || value === undefined || !metric) return '—';
  if (metric.unit === 'percent') return `${Math.round(value * 100)}%`;
  if (metric.unit === 'count') return String(Math.round(value));
  if (metric.unit === 'number') return String(Math.round(value * 10) / 10);
  return duration(value);
}

export function trendLabel(metric) {
  if (!metric || metric.trend === 'flat' || metric.baseline === null || metric.value === null) return null;
  const arrow = metric.trend === 'up' ? '↑' : '↓';
  if (!metric.baseline) return arrow;
  // Big moves read better as a multiple: "↑ 14×" instead of "↑ 1300%".
  const ratio = metric.value / metric.baseline;
  if (ratio >= 2) return `${arrow} ${Math.round(ratio)}×`;
  if (ratio > 0 && ratio <= 0.5) return `${arrow} ${Math.round(1 / ratio)}×`;
  return `${arrow} ${Math.round(Math.abs(ratio - 1) * 100)}%`;
}

// Timeline Gantt: plan bars and actual bars on one day axis, in pixels.
// zoom 'week' = 30 px a day (labels every Monday), 'month' = 9 px a day
// (labels on the 1st). Rows keep their phase so the view can group them.
export function ganttLayout(timeline, { now = Date.now(), zoom = 'week' } = {}) {
  const DAY_MS = 86_400_000;
  const local = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  const rows = (timeline && timeline.rows) || [];
  if (!rows.length) return { width: 0, ticks: [], rows: [], groups: [], today: null };
  const points = [now];
  for (const row of rows) {
    points.push(local(row.start), local(row.end) + DAY_MS);
    if (row.actual && row.actual.start) points.push(startOfDay(Date.parse(row.actual.start)));
    if (row.actual && row.actual.end) points.push(startOfDay(Date.parse(row.actual.end)) + DAY_MS);
  }
  // Never wider than about three years, whatever a stray date says.
  const to = startOfDay(Math.max(...points)) + 4 * DAY_MS;
  const from = Math.max(startOfDay(Math.min(...points)) - 3 * DAY_MS, to - 1100 * DAY_MS);
  const px = zoom === 'month' ? 9 : 30;
  const x = (ms) => Math.round(((ms - from) / DAY_MS) * px);
  const ticks = [];
  for (let ms = from; ms <= to; ms += DAY_MS) {
    const date = new Date(ms);
    const label = zoom === 'month' ? date.getDate() === 1 : date.getDay() === 1;
    if (label) ticks.push({ x: x(ms), label: date.toLocaleDateString('en-GB', zoom === 'month' ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' }) });
  }
  const laid = rows.map((row) => {
    const plan = { left: x(local(row.start)), width: Math.max(x(local(row.end) + DAY_MS) - x(local(row.start)), 4) };
    let actual = null;
    if (row.actual && row.actual.start) {
      const start = startOfDay(Date.parse(row.actual.start));
      const end = row.actual.end ? startOfDay(Date.parse(row.actual.end)) + DAY_MS : now;
      actual = { left: x(start), width: Math.max(x(end) - x(start), 4), open: !row.actual.end };
    }
    return { ...row, plan, actualBar: actual };
  });
  const groups = [];
  for (const row of laid) {
    const name = row.phase || '';
    const last = groups[groups.length - 1];
    if (last && last.name === name) last.rows.push(row);
    else groups.push({ name, rows: [row] });
  }
  return { width: x(to), ticks, rows: laid, groups, today: x(now) };
}

export const TIMELINE_STATUS = {
  done: { label: 'Done', tone: 'good' },
  in_progress: { label: 'In progress', tone: 'brand' },
  not_started: { label: 'Not started', tone: 'quiet' }
};

// ERD layout, tidy by default: tables are laid out left to right by their
// foreign keys (a referenced table sits left of the tables that point at it),
// each column is ordered to keep lines from crossing, tall columns wrap, and
// tables with no reference wait in a grid underneath. `positions` holds the
// tables the user dragged ({ name: { x, y } }); edges follow them.
export function erdLayout(schema, { columnWidth = 240, gapX = 110, gapY = 28, head = 38, rowHeight = 26, aspect = 1.6, positions = {} } = {}) {
  const tables = (schema && schema.tables) || [];
  if (!tables.length) return { width: 0, height: 0, tables: [], edges: [] };
  const refs = (schema && schema.refs) || [];
  const names = new Set(tables.map((table) => table.name));
  const heightOf = (table) => head + table.columns.length * rowHeight + 8;
  const parents = new Map(tables.map((table) => [table.name, new Set()]));
  const links = new Map(tables.map((table) => [table.name, new Set()]));
  for (const ref of refs) {
    if (!names.has(ref.from.table) || !names.has(ref.to.table) || ref.from.table === ref.to.table) continue;
    parents.get(ref.from.table).add(ref.to.table);
    links.get(ref.from.table).add(ref.to.table);
    links.get(ref.to.table).add(ref.from.table);
  }
  // Rank: 0 for a table that references nothing, else one right of its
  // furthest parent. A cycle is cut where it is found.
  const rank = new Map();
  const visiting = new Set();
  const rankOf = (name) => {
    if (rank.has(name)) return rank.get(name);
    if (visiting.has(name)) return 0;
    visiting.add(name);
    let value = 0;
    for (const parent of parents.get(name)) value = Math.max(value, rankOf(parent) + 1);
    visiting.delete(name);
    rank.set(name, value);
    return value;
  };
  const linked = tables.filter((table) => links.get(table.name).size);
  const alone = tables.filter((table) => !links.get(table.name).size).sort((a, b) => a.name.localeCompare(b.name));
  for (const table of linked) rankOf(table.name);
  const layers = [];
  for (const table of [...linked].sort((a, b) => links.get(b.name).size - links.get(a.name).size || a.name.localeCompare(b.name))) {
    const r = rank.get(table.name);
    (layers[r] = layers[r] || []).push(table);
  }
  const ranks = layers.filter(Boolean);
  // Barycenter sweeps: order each column by where its neighbours sit.
  const indexIn = new Map();
  const remember = () => ranks.forEach((layer) => layer.forEach((table, index) => indexIn.set(table.name, index)));
  remember();
  const sweep = (layer, against) => {
    const near = new Set(against.map((table) => table.name));
    const score = (table) => {
      const hits = [...links.get(table.name)].filter((name) => near.has(name)).map((name) => indexIn.get(name));
      return hits.length ? hits.reduce((a, b) => a + b, 0) / hits.length : indexIn.get(table.name);
    };
    layer.sort((a, b) => score(a) - score(b));
    layer.forEach((table, index) => indexIn.set(table.name, index));
  };
  for (let pass = 0; pass < 4; pass += 1) {
    for (let i = 1; i < ranks.length; i += 1) sweep(ranks[i], ranks[i - 1]);
    for (let i = ranks.length - 2; i >= 0; i -= 1) sweep(ranks[i], ranks[i + 1]);
  }
  // Shape the drawing like the screen it is shown on: columns wrap at the
  // height a 1.6:1 drawing of this much table would have.
  const area = linked.reduce((sum, table) => sum + (columnWidth + gapX) * (heightOf(table) + gapY), 0);
  const maxColumnHeight = Math.max(...linked.map(heightOf), 700, Math.sqrt(area / aspect));
  const columns = [];
  for (const layer of ranks) {
    let current = [];
    let height = 0;
    for (const table of layer) {
      const h = heightOf(table);
      if (current.length && height + h > maxColumnHeight) {
        columns.push(current);
        current = [];
        height = 0;
      }
      current.push(table);
      height += h + gapY;
    }
    if (current.length) columns.push(current);
  }
  const placed = new Map();
  const columnHeight = (column) => column.reduce((sum, table) => sum + heightOf(table) + gapY, -gapY);
  // Still far wider than tall (a long chain of references)? Fold the run of
  // columns into bands, left to right, one under the other.
  const fullWidth = columns.length * (columnWidth + gapX) - gapX;
  const fullHeight = columns.reduce((max, column) => Math.max(max, columnHeight(column)), 0);
  const wide = columns.length > 6 && fullWidth > aspect * fullHeight * 1.5;
  const bandCount = wide ? Math.max(1, Math.round(Math.sqrt(fullWidth / Math.max(1, aspect * fullHeight)))) : 1;
  const perBand = Math.max(wide ? 4 : columns.length, Math.ceil(columns.length / bandCount));
  let top = 0;
  let tallest = 0;
  for (let start = 0; start < columns.length; start += perBand) {
    const band = columns.slice(start, start + perBand);
    const bandHeight = band.reduce((max, column) => Math.max(max, columnHeight(column)), 0);
    band.forEach((column, c) => {
      let y = top + (bandHeight - columnHeight(column)) / 2;
      for (const table of column) {
        placed.set(table.name, { ...table, x: c * (columnWidth + gapX), y: Math.round(y), width: columnWidth, height: heightOf(table) });
        y += heightOf(table) + gapY;
      }
    });
    top += bandHeight + gapY * 4;
    tallest = top - gapY * 4;
  }
  const graphColumns = Math.min(columns.length, perBand);
  // Tables with no reference: a grid below, as wide as the graph above.
  if (alone.length) {
    const across = Math.max(1, graphColumns || Math.ceil(Math.sqrt(alone.length)));
    const tops = Array(across).fill(tallest ? tallest + gapY * 3 : 0);
    for (const table of alone) {
      const c = tops.indexOf(Math.min(...tops));
      placed.set(table.name, { ...table, x: c * (columnWidth + gapX), y: tops[c], width: columnWidth, height: heightOf(table) });
      tops[c] += heightOf(table) + gapY;
    }
  }
  for (const [name, at] of Object.entries(positions || {})) {
    const table = placed.get(name);
    if (table && Number.isFinite(at.x) && Number.isFinite(at.y)) placed.set(name, { ...table, x: at.x, y: at.y, moved: true });
  }
  const laid = [...placed.values()];
  return {
    width: Math.max(...laid.map((table) => table.x + table.width)),
    height: Math.max(...laid.map((table) => table.y + table.height)),
    tables: laid,
    edges: erdEdges(laid, refs, { head, rowHeight })
  };
}

// Edges from the foreign-key row to the referenced row, leaving each table on
// the side that faces the other one.
export function erdEdges(tables, refs, { head = 38, rowHeight = 26 } = {}) {
  const byName = new Map(tables.map((table) => [table.name, table]));
  const rowY = (table, columnName) => {
    const index = table.columns.findIndex((column) => column.name === columnName);
    return table.y + head + (index < 0 ? 0 : index) * rowHeight + rowHeight / 2;
  };
  return (refs || []).map((ref, index) => {
    const from = byName.get(ref.from.table);
    const to = byName.get(ref.to.table);
    if (!from || !to) return null;
    const y1 = rowY(from, ref.from.column);
    const y2 = rowY(to, ref.to.column);
    if (from === to) {
      const x = from.x + from.width;
      return { id: `${index}`, d: `M${x} ${y1} C${x + 40} ${y1} ${x + 40} ${y2} ${x} ${y2}`, from: ref.from, to: ref.to, kind: ref.kind };
    }
    const fromCenter = from.x + from.width / 2;
    const toCenter = to.x + to.width / 2;
    const overlap = Math.abs(fromCenter - toCenter) < from.width / 2 + 20;
    let x1;
    let x2;
    let c1;
    let c2;
    if (overlap) {
      // Same column: loop out of the right side.
      x1 = from.x + from.width;
      x2 = to.x + to.width;
      const out = Math.max(x1, x2) + 46;
      c1 = out;
      c2 = out;
    } else if (toCenter < fromCenter) {
      x1 = from.x;
      x2 = to.x + to.width;
      const bend = Math.max(36, (x1 - x2) / 2);
      c1 = x1 - bend;
      c2 = x2 + bend;
    } else {
      x1 = from.x + from.width;
      x2 = to.x;
      const bend = Math.max(36, (x2 - x1) / 2);
      c1 = x1 + bend;
      c2 = x2 - bend;
    }
    const r = (value) => Math.round(value);
    return { id: `${index}`, d: `M${r(x1)} ${r(y1)} C${r(c1)} ${r(y1)} ${r(c2)} ${r(y2)} ${r(x2)} ${r(y2)}`, from: ref.from, to: ref.to, kind: ref.kind };
  }).filter(Boolean);
}

const FINISHED_LABELS = { DELIVERED: 'Delivered', REPORTED: 'Reported', CANCELLED: 'Cancelled', ESCALATED: 'Escalated' };

// The time line under a project's current Run. A finished Run says how it
// ended and when ("Delivered 2 h ago · took 36 min"); only a moving Run counts
// up ("1 h 4 min so far").
export function runClock(run, now = Date.now()) {
  if (!run) return '';
  if (run.finished) {
    const label = FINISHED_LABELS[run.state] || 'Finished';
    const when = run.endedAt ? ` ${relative(run.endedAt, now)}` : '';
    return `${label}${when} · took ${duration(run.elapsedMs)}`;
  }
  return `${duration(run.elapsedMs)} so far`;
}

// One sync problem often hits every project on a host ("glab is not signed in
// to gitlab.example.com"). Show it once with the projects it hit, not once per
// project.
export function groupErrors(errors) {
  const groups = new Map();
  for (const error of errors || []) {
    const key = `${error.message || ''}\u0000${error.fix || ''}`;
    if (!groups.has(key)) groups.set(key, { message: error.message || '', fix: error.fix || '', sources: [] });
    groups.get(key).sources.push(error.source);
  }
  return [...groups.values()];
}
