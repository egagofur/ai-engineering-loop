'use strict';

// Studio charts (Linear-style): pure data helpers in studio/js/charts.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { STUDIO } = require('./helpers/svelte.js');

const load = () => import(pathToFileURL(path.join(STUDIO, 'js', 'charts.js')).href);
const NOW = new Date(2026, 10, 30, 12, 0).getTime(); // Monday 30 Nov 2026
const at = (d, h = 10, m = 0) => new Date(2026, 10, d, h, m).toISOString();
const MIN = 60_000;

test('weekStart is Monday 00:00', async () => {
  const { weekStart } = await load();
  assert.equal(new Date(weekStart(new Date(2026, 10, 29, 23).getTime())).getDate(), 23, 'Sunday 29 Nov belongs to the week of Mon 23');
  assert.equal(new Date(weekStart(NOW)).getDate(), 30);
});

test('cycle scatter: finished Runs only, P50/P85 from delivered Runs', async () => {
  const { cycleScatter } = await load();
  const runs = [10, 20, 30, 40, 100].map((min, index) => ({ runId: `r${index}`, outcome: 'delivered', startedAt: at(20 + index), endedAt: at(20 + index, 11), durationMs: min * MIN }));
  runs.push({ runId: 'live', outcome: 'in_progress', startedAt: at(30), durationMs: null });
  runs.push({ runId: 'cx', outcome: 'cancelled', startedAt: at(26), endedAt: at(29), durationMs: 3 * 24 * 60 * MIN });
  runs.push({ runId: 'old', outcome: 'delivered', startedAt: at(1), endedAt: at(1, 11), durationMs: 5 * MIN });
  const plot = cycleScatter(runs, { weeks: 3, now: NOW });
  assert.deepEqual(plot.points.map((point) => point.runId).sort(), ['cx', 'r0', 'r1', 'r2', 'r3', 'r4'], 'live and out-of-window Runs are left out');
  assert.equal(plot.p50, 30 * MIN);
  assert.equal(plot.p85, 64 * MIN, 'P85 interpolates between 40 and 100 min');
  assert.equal(plot.max, 3 * 24 * 60 * MIN, 'the outlier sets the y range, not the percentiles');
});

test('stage weeks: stage time and waits land in the week the Run started', async () => {
  const { stageWeeks } = await load();
  const runs = [
    { startedAt: at(24), stages: [{ stage: 'maker', ms: 30 * MIN }, { stage: 'deliver', ms: 60 * MIN }], waits: { totalMs: 10 * MIN } },
    { startedAt: at(30), stages: [{ stage: 'goal', ms: 5 * MIN }], waits: { totalMs: 0 } }
  ];
  const { rows, max } = stageWeeks(runs, { weeks: 2, now: NOW });
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].stages.maker, rows[0].stages.deliver, rows[0].wait, rows[0].runs], [30 * MIN, 60 * MIN, 10 * MIN, 1]);
  assert.equal(rows[1].stages.goal, 5 * MIN);
  assert.equal(max, 90 * MIN);
});

test('wait heatmap counts waits by the weekday and hour they started, with the median wait', async () => {
  const { waitHeatmap } = await load();
  const runs = [{ waits: { items: [
    { from: at(24, 9, 30), to: at(24, 9, 40) }, // Tuesday 24 Nov
    { from: at(24, 9, 50), to: at(25, 9, 50) }, // an overnight wait still counts once
    { from: at(24, 9, 10), to: at(24, 9, 40) }
  ] } }];
  const { grid, median, max } = waitHeatmap(runs, { weeks: 2, now: NOW });
  assert.equal(grid[1][9], 3);
  assert.equal(grid[1][10], 0, 'a long wait does not fill the hours after it started');
  assert.equal(median[1][9], 30 * MIN);
  assert.equal(max, 3);
});

test('card burn-up counts assigned, worked and delivered cards cumulatively', async () => {
  const { cardBurnup } = await load();
  const cards = [{ key: 'a', createdAt: at(16) }, { key: 'b', createdAt: at(24) }, { key: 'c', firstSeenAt: at(30, 8) }];
  const runs = [
    { card: { key: 'a' }, outcome: 'delivered', startedAt: at(17), endedAt: at(17, 12) },
    { card: { key: 'b' }, outcome: 'cancelled', startedAt: at(25), endedAt: at(25, 12) },
    { card: { key: 'x' }, outcome: 'delivered', startedAt: at(25), endedAt: at(25, 12) }
  ];
  const { rows } = cardBurnup(cards, runs, { weeks: 3, now: NOW });
  assert.deepEqual(rows.map((row) => [row.assigned, row.worked, row.delivered]), [[1, 1, 1], [2, 2, 1], [3, 2, 1]]);
});

test('project health: needs you, working, on track, inactive after 14 days', async () => {
  const { projectHealth } = await load();
  const runs = [{ projectId: 'p', outcome: 'delivered', startedAt: at(28), endedAt: at(28, 11) }, { projectId: 'q', outcome: 'delivered', startedAt: at(1), endedAt: at(1, 11) }];
  assert.equal(projectHealth({ id: 'p', state: 'idle' }, runs, { now: NOW }).status, 'on_track');
  assert.equal(projectHealth({ id: 'q', state: 'idle' }, runs, { now: NOW }).status, 'inactive');
  assert.equal(projectHealth({ id: 'z', state: 'idle' }, runs, { now: NOW }).status, 'inactive', 'no Runs at all is inactive');
  assert.equal(projectHealth({ id: 'p', state: 'waiting' }, runs, { now: NOW }).status, 'needs');
  assert.equal(projectHealth({ id: 'p', state: 'missing' }, runs, { now: NOW }).status, 'missing');
  assert.equal(projectHealth({ id: 'p', state: 'idle' }, runs, { now: NOW }).deliveredRate, 1);
});

test('inbox activity collapses a card\'s events of one day into one row', async () => {
  const { collapseActivity } = await load();
  const rows = collapseActivity([
    { kind: 'new', key: 'k1', at: '2026-11-30T08:00:00Z', column: 'Todo' },
    { kind: 'moved', key: 'k1', at: '2026-11-30T09:00:00Z', from: 'Todo', column: 'Doing' },
    { kind: 'moved', key: 'k1', at: '2026-11-30T10:00:00Z', from: 'Doing', column: 'Review' },
    { kind: 'moved', key: 'k2', at: '2026-11-30T10:00:00Z', from: 'A', column: 'B' },
    { kind: 'moved', key: 'k1', at: '2026-11-29T10:00:00Z', from: 'X', column: 'Todo' }
  ]);
  assert.equal(rows.length, 3);
  const today = rows.find((row) => row.key === 'k1' && row.at.startsWith('2026-11-30'));
  assert.equal(today.count, 3);
  assert.equal(today.column, 'Review', 'the row shows where the card ended up');
  assert.equal(today.isNew, true);
});
