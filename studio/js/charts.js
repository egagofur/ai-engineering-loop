// Pure data for Studio's charts. No DOM: the Svelte components draw what
// these return, and the tests check the numbers.

export const CHART_STAGES = ['goal', 'maker', 'verify', 'review', 'judge', 'deliver'];

const DAY = 86_400_000;
const WEEK = 7 * DAY;

function startOfDayMs(ms) {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

// Monday 00:00 of the week holding `ms`.
export function weekStart(ms) {
  const day = startOfDayMs(ms);
  const weekday = (new Date(day).getDay() + 6) % 7;
  return startOfDayMs(day - weekday * DAY + DAY / 2);
}

function weekStarts(weeks, now) {
  const last = weekStart(now);
  const out = [];
  for (let index = weeks - 1; index >= 0; index -= 1) out.push(weekStart(last - index * WEEK + DAY / 2));
  return out;
}

const time = (iso) => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
};

export function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const rank = (sorted.length - 1) * p;
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
}

// 1. Cycle time scatter: one dot per finished Run (x = when it ended,
// y = how long it took), with the P50 and P85 lines Linear Insights draws.
export function cycleScatter(runs, { weeks = 8, now = Date.now() } = {}) {
  const from = weekStart(now) - (weeks - 1) * WEEK;
  const points = [];
  for (const run of runs || []) {
    if (!run || run.outcome === 'in_progress' || run.durationMs == null) continue;
    const at = time(run.endedAt) ?? time(run.startedAt);
    if (at === null || at < from || at > now) continue;
    points.push({ at, ms: run.durationMs, outcome: run.outcome, runId: run.runId, projectId: run.projectId, title: run.title, projectName: run.projectName });
  }
  const delivered = points.filter((point) => point.outcome === 'delivered').map((point) => point.ms);
  return {
    from,
    to: now,
    points: points.sort((a, b) => a.at - b.at),
    p50: percentile(delivered, 0.5),
    p85: percentile(delivered, 0.85),
    max: points.reduce((max, point) => Math.max(max, point.ms), 0)
  };
}

// 2. Time in stage per week (stacked bars), plus the time Runs waited for you.
export function stageWeeks(runs, { weeks = 8, now = Date.now() } = {}) {
  const starts = weekStarts(weeks, now);
  const rows = starts.map((start) => ({ start, end: start + WEEK, stages: Object.fromEntries(CHART_STAGES.map((stage) => [stage, 0])), wait: 0, runs: 0 }));
  for (const run of runs || []) {
    const at = time(run && run.startedAt);
    if (at === null) continue;
    const row = rows.find((item) => at >= item.start && at < item.end);
    if (!row) continue;
    row.runs += 1;
    for (const stage of run.stages || []) if (stage && Object.hasOwn(row.stages, stage.stage)) row.stages[stage.stage] += stage.ms || 0;
    row.wait += (run.waits && run.waits.totalMs) || 0;
  }
  for (const row of rows) row.total = Object.values(row.stages).reduce((sum, ms) => sum + ms, 0);
  return { rows, max: rows.reduce((max, row) => Math.max(max, row.total), 0) };
}

// 6. When Runs wait for you: how many times a Run started waiting for your
// answer in each weekday (Mon..Sun) and hour, with the median time you took.
// Counting starts, not minutes, keeps an overnight wait from filling every cell.
export function waitHeatmap(runs, { weeks = 8, now = Date.now() } = {}) {
  const from = weekStart(now) - (weeks - 1) * WEEK;
  const lists = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => []));
  for (const run of runs || []) {
    for (const wait of (run && run.waits && run.waits.items) || []) {
      const a = time(wait.from);
      if (a === null || a < from || a > now) continue;
      const b = Math.min(time(wait.to) ?? now, now);
      const date = new Date(a);
      lists[(date.getDay() + 6) % 7][date.getHours()].push(Math.max(0, b - a));
    }
  }
  const grid = lists.map((row) => row.map((list) => list.length));
  const median = lists.map((row) => row.map((list) => percentile(list, 0.5)));
  const max = Math.max(0, ...grid.flat());
  return { grid, median, max };
}

// 5. Card burn-up: cumulative cards assigned, worked (a first Run started) and
// delivered (a first Run delivered), at the end of each week.
export function cardBurnup(cards, runs, { weeks = 8, now = Date.now() } = {}) {
  const starts = weekStarts(weeks, now);
  const firstRun = new Map();
  const firstDelivery = new Map();
  for (const run of runs || []) {
    const key = run && run.card && run.card.key;
    if (!key) continue;
    const started = time(run.startedAt);
    if (started !== null && (!firstRun.has(key) || started < firstRun.get(key))) firstRun.set(key, started);
    const ended = time(run.endedAt);
    if (run.outcome === 'delivered' && ended !== null && (!firstDelivery.has(key) || ended < firstDelivery.get(key))) firstDelivery.set(key, ended);
  }
  const assigned = (cards || []).map((card) => time(card.createdAt) ?? time(card.firstSeenAt)).filter((at) => at !== null);
  const keys = new Set((cards || []).map((card) => card.key));
  const worked = [...firstRun].filter(([key]) => keys.has(key)).map(([, at]) => at);
  const delivered = [...firstDelivery].filter(([key]) => keys.has(key)).map(([, at]) => at);
  const upTo = (list, end) => list.filter((at) => at < end).length;
  const rows = starts.map((start) => {
    const end = Math.min(start + WEEK, now);
    return { start, end, assigned: upTo(assigned, end), worked: upTo(worked, end), delivered: upTo(delivered, end) };
  });
  return { rows, max: rows.reduce((max, row) => Math.max(max, row.assigned, row.worked, row.delivered), 0) };
}

// 3. Project health, the way Linear labels a project: what needs doing now.
export function projectHealth(project, runs, { now = Date.now(), weeks = 8, staleDays = 14 } = {}) {
  const own = (runs || []).filter((run) => run.projectId === project.id);
  const last = own.reduce((max, run) => Math.max(max, time(run.lastActivityAt) ?? time(run.endedAt) ?? time(run.startedAt) ?? 0), 0);
  const starts = weekStarts(weeks, now);
  const weekly = starts.map((start) => own.filter((run) => {
    const at = time(run.startedAt);
    return at !== null && at >= start && at < start + WEEK;
  }).length);
  const recent = own.filter((run) => (time(run.endedAt) ?? 0) >= now - 30 * DAY && run.outcome !== 'in_progress');
  const deliveredRate = recent.length ? recent.filter((run) => run.outcome === 'delivered').length / recent.length : null;
  let status;
  if (project.state === 'missing') status = 'missing';
  else if (project.state === 'waiting') status = 'needs';
  else if (project.state === 'working') status = 'working';
  else if (!last || now - last > staleDays * DAY) status = 'inactive';
  else status = 'on_track';
  return { status, lastAt: last || null, weekly, deliveredRate, runs: own.length };
}

export const HEALTH = {
  needs: { label: 'Needs you', tone: 'brand' },
  working: { label: 'Working', tone: 'info' },
  on_track: { label: 'On track', tone: 'good' },
  inactive: { label: 'Inactive', tone: 'quiet' },
  missing: { label: 'Folder missing', tone: 'bad' }
};

// 4. Inbox activity like Linear's inbox: one row per card per day, with every
// move collapsed into it ("moved 3×", last column shown).
export function collapseActivity(events) {
  const rows = [];
  const byKey = new Map();
  for (const event of [...(events || [])].sort((a, b) => String(b.at).localeCompare(String(a.at)))) {
    const day = new Date(event.at).toDateString();
    const id = `${day}\u0000${event.key}`;
    const row = byKey.get(id);
    if (!row) {
      const next = { ...event, count: 1, kinds: [event.kind], ids: [event.id], unread: !event.read };
      byKey.set(id, next);
      rows.push(next);
      continue;
    }
    row.count += 1;
    row.ids.push(event.id);
    if (!event.read) row.unread = true;
    if (!row.kinds.includes(event.kind)) row.kinds.push(event.kind);
    if (event.kind === 'new') row.isNew = true;
    if (event.kind === 'moved' && event.from) row.from = event.from;
  }
  for (const row of rows) if (row.kind === 'new') row.isNew = true;
  return rows;
}
