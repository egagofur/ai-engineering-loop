'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReport, sentence, toCsv, toMarkdown, median, weekStart } = require('../lib/studio/reports.js');

const H = 3_600_000;
const now = new Date(2026, 10, 26, 12).getTime(); // a Thursday
const monday = weekStart(now);
const at = (offset) => new Date(monday + offset).toISOString();
const run = (id, { start, hours, outcome = 'delivered', iterations = 1, blocking = 0, waitMin = 0, card = null, project = 'p1' }) => ({
  runId: id, projectId: project, outcome, iterations, startedAt: at(start), endedAt: at(start + hours * H), durationMs: hours * H,
  waits: { totalMs: waitMin * 60_000 }, findings: { blocking }, card: card ? { key: card } : null
});

const runs = [
  // this week
  run('a', { start: 2 * H, hours: 1, card: 'g/r#1', waitMin: 10 }),
  run('b', { start: 30 * H, hours: 3, iterations: 2, blocking: 1, card: 'g/r#1', waitMin: 30 }),
  run('c', { start: 50 * H, hours: 2, outcome: 'escalated', iterations: 3, blocking: 2, card: 'g/r#2' }),
  run('x', { start: 3 * H, hours: 1, project: 'p2' }),
  // the weeks before: slower
  ...[1, 2, 3, 4].map((week) => run(`old${week}`, { start: -week * 7 * 24 * H + 5 * H, hours: 4, card: `g/r#${10 + week}` }))
];
const cards = [{ key: 'g/r#1', createdAt: at(-24 * H) }];

test('W-10: the eight metrics for this week, with the 4-week baseline and whether the change is better', () => {
  const report = buildReport({ runs, cards, now, weeks: 6, project: 'p1' });
  const by = Object.fromEntries(report.metrics.map((metric) => [metric.id, metric]));
  assert.equal(report.metrics.length, 8);
  assert.equal(by.throughput.value, 2, 'two delivered Runs this week in p1');
  assert.equal(by.cycleTime.value, 2 * H, 'median of 1 h and 3 h');
  assert.equal(by.cycleTime.baseline, 4 * H);
  assert.equal(by.cycleTime.trend, 'down');
  assert.equal(by.cycleTime.good, true, 'shorter cycle time is better');
  assert.equal(by.firstPass.value, 0.5);
  assert.equal(by.iterations.value, 2, 'mean of 1, 2, 3 over finished Runs');
  assert.equal(by.blocking.value, 1);
  assert.equal(by.waitOnMe.value, 10 * 60_000, 'median of 10, 30 and 0 minutes');
  assert.equal(by.rework.value, 0.5, 'card #1 had two Runs, card #2 one');
  assert.equal(by.leadTime.value, 24 * H + 33 * H, 'card created a day before the week; delivered at 33 h');
  assert.equal(by.leadTime.samples, 1, 'only cards with a known creation time count');
  assert.equal(by.throughput.trend, 'up');
  assert.equal(by.throughput.good, true);
  assert.equal(sentence(by.cycleTime), 'Cycle time in the last 7 days: 2 h, down from 4 h, which is better.');
  assert.equal(sentence({ ...by.cycleTime, value: null }), 'Cycle time: no data in the last 7 days.');
  assert.equal(buildReport({ runs, cards, now, weeks: 6 }).metrics.find((metric) => metric.id === 'throughput').value, 3, 'all projects');
});

test('W-10: exports as CSV (durations in minutes) and Markdown sentences', () => {
  const report = buildReport({ runs, cards, now, weeks: 2, project: 'p1' });
  const csv = toCsv(report).trim().split('\n');
  assert.equal(csv[0], 'week_ending,leadTime,cycleTime,waitOnMe,firstPass,iterations,blocking,rework,throughput');
  assert.equal(csv.length, 3);
  assert.match(csv[2], /,120,10,0\.5,2,1,0\.5,2$/);
  const md = toMarkdown(report, { projectName: 'backend' });
  assert.match(md, /^# AEL report — 7 days to \d{4}-\d{2}-\d{2} · backend/);
  assert.match(md, /- Throughput in the last 7 days: 2, up from 1, which is better\./);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([]), null);
});

test('W-10: trend chips: percent for small moves, a multiple for big ones', async () => {
  const { trendLabel } = await import(require('node:url').pathToFileURL(require('node:path').join(__dirname, '..', 'studio', 'js', 'workspace-format.js')).href);
  assert.equal(trendLabel({ trend: 'up', value: 3, baseline: 2 }), '↑ 50%');
  assert.equal(trendLabel({ trend: 'up', value: 340, baseline: 1 }), '↑ 340×');
  assert.equal(trendLabel({ trend: 'down', value: 1, baseline: 4 }), '↓ 4×');
  assert.equal(trendLabel({ trend: 'flat', value: 1, baseline: 1 }), null);
});

test('DA review: fractional weeks, baseline only from the 4 windows before, unknown findings', () => {
  const H = 3_600_000, W = 7 * 24 * H, n = Date.now();
  const mk = (ago, hours, extra = {}) => ({ outcome: 'delivered', startedAt: new Date(n - ago - hours * H).toISOString(), endedAt: new Date(n - ago).toISOString(), durationMs: hours * H, ...extra });
  const fractional = buildReport({ runs: [mk(H, 1)], now: n, weeks: 2.5 });
  assert.equal(fractional.metrics.find((metric) => metric.id === 'throughput').value, 1, 'weeks are whole numbers; the last window ends now');
  const stale = buildReport({ runs: [mk(H, 1), mk(20 * W, 10)], now: n, weeks: 26 });
  assert.equal(stale.metrics.find((metric) => metric.id === 'cycleTime').baseline, null, 'a Run 20 weeks ago is not "before"');
  const unknown = buildReport({ runs: [mk(H, 1, { findings: { blocking: 2 } }), mk(2 * H, 1, { outcome: 'escalated', findings: null })], now: n, weeks: 2 });
  const blocking = unknown.metrics.find((metric) => metric.id === 'blocking');
  assert.equal(blocking.value, 2);
  assert.equal(blocking.samples, 1);
});
