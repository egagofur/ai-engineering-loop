'use strict';

// Studio Reports (W-10): eight metrics from the run log and the GitLab inbox,
// per week, computed in Node without any model. Each metric says which way
// is better so the page can phrase the trend ("down from 1 h 10 min").

const DAY = 86_400_000;
const WEEK = 7 * DAY;

const METRICS = [
  { id: 'leadTime', label: 'Lead time', unit: 'duration', better: 'lower', explain: 'from the card being created to its delivered Run' },
  { id: 'cycleTime', label: 'Cycle time', unit: 'duration', better: 'lower', explain: 'from a Run starting to its delivery' },
  { id: 'waitOnMe', label: 'Waiting on you', unit: 'duration', better: 'lower', explain: 'time a Run waited for your answer' },
  { id: 'firstPass', label: 'First-pass rate', unit: 'percent', better: 'higher', explain: 'delivered Runs that needed one iteration' },
  { id: 'iterations', label: 'Iterations per Run', unit: 'number', better: 'lower', explain: 'iterations of each finished Run' },
  { id: 'blocking', label: 'Blocking findings per Run', unit: 'number', better: 'lower', explain: 'findings the review marked blocking' },
  { id: 'rework', label: 'Rework', unit: 'percent', better: 'lower', explain: 'cards that needed more than one Run' },
  { id: 'throughput', label: 'Throughput', unit: 'count', better: 'higher', explain: 'Runs delivered' }
];

// YYYY-MM-DD in this machine's time zone (exports are read in WIB, not UTC).
const localDate = (iso) => {
  const date = new Date(iso);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const time = (iso) => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
};

function median(values) {
  const list = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!list.length) return null;
  const middle = Math.floor(list.length / 2);
  return list.length % 2 ? list[middle] : (list[middle - 1] + list[middle]) / 2;
}

const mean = (values) => {
  const list = values.filter((value) => Number.isFinite(value));
  return list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null;
};

// Monday 00:00 local time of the week holding `ms` (kept for callers).
function weekStart(ms) {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return date.getTime();
}

const FINISHED = new Set(['delivered', 'reported', 'escalated', 'cancelled']);

// Metric values for the Runs that ended (or, for throughput, were delivered)
// inside one window. `cards` maps card key -> card (for created times).
function measure(runs, runsByCard, cards) {
  const delivered = runs.filter((run) => run.outcome === 'delivered');
  const finished = runs.filter((run) => FINISHED.has(run.outcome) && run.outcome !== 'cancelled');
  // Lead time per card: created -> its last delivery in the window.
  const lastDelivery = new Map();
  for (const run of delivered) {
    const end = time(run.endedAt);
    if (run.card && run.card.key && end !== null) lastDelivery.set(run.card.key, Math.max(end, lastDelivery.get(run.card.key) || 0));
  }
  const lead = [...lastDelivery.entries()].map(([key, end]) => {
    const created = cards.has(key) ? time(cards.get(key).createdAt) : null;
    return created !== null && end >= created ? end - created : null;
  });
  const touched = [...new Set(runs.filter((run) => run.card && run.card.key).map((run) => run.card.key))];
  return {
    leadTime: { value: median(lead), samples: lead.filter((value) => value !== null).length },
    cycleTime: { value: median(delivered.map((run) => run.durationMs)), samples: delivered.length },
    waitOnMe: { value: median(finished.map((run) => (run.waits ? run.waits.totalMs || 0 : 0))), samples: finished.length },
    firstPass: { value: delivered.length ? delivered.filter((run) => (run.iterations || 1) === 1).length / delivered.length : null, samples: delivered.length },
    iterations: { value: mean(finished.map((run) => run.iterations || 1)), samples: finished.length },
    // A Run without a review has unknown findings, not zero.
    blocking: { value: mean(finished.map((run) => (run.findings ? run.findings.blocking || 0 : null))), samples: finished.filter((run) => run.findings).length },
    rework: { value: touched.length ? touched.filter((key) => (runsByCard.get(key) || 0) > 1).length / touched.length : null, samples: touched.length },
    throughput: { value: delivered.length, samples: delivered.length }
  };
}

function endOf(run) {
  return time(run.endedAt);
}

// report({ runs, cards, now, weeks, project }) -> { weeks: [...], metrics: [...] }
// Each metric carries this week's value, the median of the weeks before
// (the baseline), the direction and a plain sentence.
function buildReport({ runs = [], cards = [], now = Date.now(), weeks: wanted = 8, project = null } = {}) {
  const weeks = Math.min(26, Math.max(2, Math.floor(Number(wanted)) || 8));
  const scoped = runs.filter((run) => !project || run.projectId === project);
  const cardMap = new Map(cards.map((card) => [card.key, card]));
  const runsByCard = new Map();
  for (const run of scoped) if (run.card && run.card.key) runsByCard.set(run.card.key, (runsByCard.get(run.card.key) || 0) + 1);
  // Rolling 7-day windows ending now, so a Monday morning still has a full
  // week to show; the oldest window comes first.
  const buckets = [];
  for (let index = weeks - 1; index >= 0; index -= 1) {
    const end = now - index * WEEK;
    const start = end - WEEK;
    const inWeek = scoped.filter((run) => {
      const ended = endOf(run);
      return ended !== null && ended >= start && ended < end;
    });
    buckets.push({ start: new Date(start).toISOString(), end: new Date(end).toISOString(), runs: inWeek.length, values: measure(inWeek, runsByCard, cardMap) });
  }
  const current = buckets[buckets.length - 1];
  const before = buckets.slice(0, -1);
  const metrics = METRICS.map((metric) => {
    const value = current.values[metric.id].value;
    // The four windows right before, even when some are empty.
    const baseline = median(before.slice(-4).map((bucket) => bucket.values[metric.id].value).filter((item) => item !== null));
    let trend = 'flat';
    if (value !== null && baseline !== null && baseline !== 0) {
      const change = (value - baseline) / Math.abs(baseline);
      if (Math.abs(change) >= 0.1) trend = change > 0 ? 'up' : 'down';
    } else if (value !== null && baseline === 0 && value > 0) trend = 'up';
    const good = trend === 'flat' ? null : (trend === 'down') === (metric.better === 'lower');
    return {
      ...metric,
      value,
      samples: current.values[metric.id].samples,
      baseline,
      trend,
      good,
      series: buckets.map((bucket) => bucket.values[metric.id].value)
    };
  });
  return { generatedAt: new Date(now).toISOString(), project, weekStart: current.start, weeks: buckets.map(({ start, end, runs: count }) => ({ start, end, runs: count })), metrics };
}

function format(metric, value) {
  if (value === null || value === undefined) return '—';
  if (metric.unit === 'percent') return `${Math.round(value * 100)}%`;
  if (metric.unit === 'count') return String(Math.round(value));
  if (metric.unit === 'number') return (Math.round(value * 10) / 10).toString();
  const minutes = Math.round(value / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} d ${hours % 24} h` : `${days} d`;
}

// "Cycle time in the last 7 days: 42 min, down from 1 h 10 min (median of the 4 weeks before) — better."
function sentence(metric) {
  if (metric.value === null) return `${metric.label}: no data in the last 7 days.`;
  const now = format(metric, metric.value);
  if (metric.baseline === null) return `${metric.label} in the last 7 days: ${now}.`;
  const then = format(metric, metric.baseline);
  if (metric.trend === 'flat') return `${metric.label} in the last 7 days: ${now}, about the same as before (${then}).`;
  return `${metric.label} in the last 7 days: ${now}, ${metric.trend} from ${then}${metric.good ? ', which is better' : ', which is worse'}.`;
}

function toCsv(report) {
  const head = ['week_ending', ...METRICS.map((metric) => metric.id)];
  const rows = report.weeks.map((week, index) => [localDate(week.end), ...report.metrics.map((metric) => {
    const value = metric.series[index];
    if (value === null || value === undefined) return '';
    return metric.unit === 'duration' ? String(Math.round(value / 60_000)) : String(Math.round(value * 1000) / 1000);
  })]);
  return `${[head, ...rows].map((row) => row.join(',')).join('\n')}\n`;
}

function toMarkdown(report, { projectName = null } = {}) {
  const lines = [`# AEL report — 7 days to ${localDate(report.generatedAt)}${projectName ? ` · ${projectName}` : ''}`, ''];
  for (const metric of report.metrics) lines.push(`- ${sentence(metric)} _(${metric.explain}; ${metric.samples} sample${metric.samples === 1 ? '' : 's'})_`);
  lines.push('', '| 7 days to | Runs | ' + report.metrics.map((metric) => metric.label).join(' | ') + ' |', '|---|---|' + report.metrics.map(() => '---').join('|') + '|');
  report.weeks.forEach((week, index) => {
    lines.push(`| ${localDate(week.end)} | ${week.runs} | ${report.metrics.map((metric) => format(metric, metric.series[index])).join(' | ')} |`);
  });
  lines.push('', 'Durations are medians; durations in the CSV export are minutes.', '');
  return lines.join('\n');
}

module.exports = { localDate, METRICS, buildReport, sentence, format, toCsv, toMarkdown, median, weekStart };
