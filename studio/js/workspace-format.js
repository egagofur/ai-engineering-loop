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

// Runs board: one column per outcome, in the order work moves.
export function runColumns(records) {
  const order = ['in_progress', 'delivered', 'reported', 'escalated', 'cancelled'];
  return order.map((id) => ({ id, ...OUTCOMES[id], items: records.filter((record) => (OUTCOMES[record.outcome] ? record.outcome : 'in_progress') === id) }))
    .filter((column, index) => index < 2 || column.items.length);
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

// Tasks board: GitLab cards as columns. A project's configured board columns
// come first and stay even when empty, so a card can be dropped there; cards
// without a column land in "No column", which is not a drop target.
export const NO_COLUMN = 'No column';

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
const FLOW = ['backlog', 'todo', 'open', 'ready', 'doing', 'inprogress', 'wip', 'mergerequest', 'codereview', 'review', 'readytoreview', 'inreview', 'readytotest', 'testing', 'inqa', 'qa', 'qafailed', 'passedqa', 'donedevelopment', 'done', 'closed'];

export function taskBoard(cards, { keepEmpty = true } = {}) {
  const names = new Map();
  const add = (name) => { const key = columnKey(name); if (key && !names.has(key)) names.set(key, name); };
  for (const card of cards) add(card.column);
  for (const card of cards) for (const name of card.columns || []) add(name);
  const rank = (key, index) => (FLOW.includes(key) ? FLOW.indexOf(key) : FLOW.length + index);
  const columns = [...names.entries()]
    .map(([key, name], index) => ({ key, name, order: rank(key, index), droppable: true, items: cards.filter((card) => columnKey(card.column) === key) }))
    .sort((a, b) => a.order - b.order)
    .filter((column) => keepEmpty || column.items.length)
    .map(({ order, ...column }) => column);
  const loose = cards.filter((card) => !card.column);
  if (loose.length) columns.push({ key: '', name: NO_COLUMN, droppable: false, items: loose });
  return columns;
}

// The label to send when this card is dropped on a column, or null when the
// card's own project has no such column.
export function moveTarget(card, column) {
  const key = typeof column === 'string' ? columnKey(column) : column && column.key;
  if (!card || !key || key === columnKey(card.column)) return null;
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

// ERD layout: tables as cards in columns, most-connected first, so related
// tables sit near each other; edges run from the foreign-key row to the
// referenced row. Pixel positions only; the view draws them.
export function erdLayout(schema, { columnWidth = 240, gapX = 72, gapY = 28, head = 38, rowHeight = 26, maxColumns = 12 } = {}) {
  const tables = (schema && schema.tables) || [];
  if (!tables.length) return { width: 0, height: 0, tables: [], edges: [] };
  const degree = new Map(tables.map((table) => [table.name, 0]));
  for (const ref of schema.refs || []) {
    degree.set(ref.from.table, (degree.get(ref.from.table) || 0) + 1);
    degree.set(ref.to.table, (degree.get(ref.to.table) || 0) + 1);
  }
  const order = [...tables].sort((a, b) => degree.get(b.name) - degree.get(a.name) || a.name.localeCompare(b.name));
  // Wider than tall, like the screen it is shown on.
  const columns = Math.min(maxColumns, Math.max(1, Math.ceil(Math.sqrt(order.length * (order.length > 6 ? 1.8 : 1)))));
  const heights = Array(columns).fill(0);
  const placed = new Map();
  for (const table of order) {
    const column = heights.indexOf(Math.min(...heights));
    const height = head + table.columns.length * rowHeight + 8;
    placed.set(table.name, { ...table, x: column * (columnWidth + gapX), y: heights[column], width: columnWidth, height });
    heights[column] += height + gapY;
  }
  const rowY = (table, columnName) => {
    const index = table.columns.findIndex((column) => column.name === columnName);
    return table.y + head + (index < 0 ? 0 : index) * rowHeight + rowHeight / 2;
  };
  const edges = (schema.refs || []).map((ref, index) => {
    const from = placed.get(ref.from.table);
    const to = placed.get(ref.to.table);
    if (!from || !to) return null;
    const leftToRight = from.x <= to.x;
    const x1 = leftToRight ? from.x + from.width : from.x;
    const x2 = from === to ? to.x + to.width : leftToRight ? to.x : to.x + to.width;
    const y1 = rowY(from, ref.from.column);
    const y2 = rowY(to, ref.to.column);
    const bend = from === to || from.x === to.x ? 40 : Math.max(30, Math.abs(x2 - x1) / 2);
    const c1 = x1 + (leftToRight || from.x === to.x ? bend : -bend);
    const c2 = x2 + (from.x === to.x ? bend : leftToRight ? -bend : bend);
    return { id: `${index}`, d: `M${x1} ${y1} C${c1} ${y1} ${c2} ${y2} ${x2} ${y2}`, from: ref.from, to: ref.to, kind: ref.kind };
  }).filter(Boolean);
  return { width: columns * columnWidth + (columns - 1) * gapX, height: Math.max(...heights) - gapY, tables: [...placed.values()], edges };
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
