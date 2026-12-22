'use strict';

// Studio's Usage page data: the per-project usage ledger, read inside the
// project's .ai-engineering-loop folder only, summarized by day, project,
// model, role and Run.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readUsage, summarizeUsage, entryOf } = require('../lib/studio/usage.js');

function tempProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-usage-'));
  fs.mkdirSync(path.join(root, '.ai-engineering-loop', 'usage'), { recursive: true });
  return root;
}

const line = (fields) => JSON.stringify({ schemaVersion: 1, inputTokens: 100, outputTokens: 50, totalTokens: 150, model: 'claude-x', ...fields });

test('readUsage keeps counts, models and roles from the window and skips bad lines', () => {
  const root = tempProject();
  const dir = path.join(root, '.ai-engineering-loop', 'usage');
  fs.writeFileSync(path.join(dir, '2026-12-20.jsonl'), [
    line({ runId: 'r1', role: 'maker', recordedAt: '2026-12-20T10:00:00Z', cacheReadTokens: 40 }),
    'not json',
    line({ runId: '../bad', recordedAt: '2026-12-20T10:00:00Z' }),
    line({ runId: 'r2', role: 'boss', model: 'has spaces', recordedAt: '2026-12-20T11:00:00Z' })
  ].join('\n'));
  fs.writeFileSync(path.join(dir, '2026-11-01.jsonl'), line({ runId: 'old', recordedAt: '2026-11-01T10:00:00Z' }));
  fs.writeFileSync(path.join(dir, 'unavailable-2026-12-20.jsonl'), line({ runId: 'x', recordedAt: '2026-12-20T10:00:00Z' }));
  const entries = readUsage(root, { since: Date.parse('2026-12-14T00:00:00Z') });
  assert.deepEqual(entries.map((entry) => [entry.runId, entry.role, entry.model, entry.total, entry.cacheRead]), [['r1', 'maker', 'claude-x', 150, 40], ['r2', 'unlabeled', 'unknown', 150, 0]]);
  assert.equal(entryOf('{"runId":"r","recordedAt":"nope"}'), null);
});

test('readUsage refuses a usage folder that is a symlink out of the project', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-usage-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-outside-'));
  fs.mkdirSync(path.join(root, '.ai-engineering-loop'), { recursive: true });
  fs.writeFileSync(path.join(outside, '2026-12-20.jsonl'), line({ runId: 'r1', recordedAt: '2026-12-20T10:00:00Z' }));
  fs.symlinkSync(outside, path.join(root, '.ai-engineering-loop', 'usage'), 'dir');
  assert.throws(() => readUsage(root), (error) => error.code === 'PATH_OUTSIDE_SCOPE');
});

test('summarizeUsage totals the window and ranks by project, model, role and Run', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  const entry = (runId, projectId, model, role, total, at) => ({ runId, projectId, projectName: projectId.toUpperCase(), model, role, input: total - 10, output: 10, cacheRead: 0, total, at: Date.parse(at) });
  const summary = summarizeUsage([
    entry('r1', 'a', 'm1', 'maker', 1000, '2026-12-20T10:00:00Z'),
    entry('r1', 'a', 'm2', 'judge', 200, '2026-12-21T10:00:00Z'),
    entry('r2', 'b', 'm1', 'reviewer', 500, '2026-12-19T10:00:00Z'),
    entry('r3', 'b', 'm1', 'maker', 999, '2026-11-01T10:00:00Z')
  ], { days: 7, now });
  assert.equal(summary.total, 1700, 'the entry from November is outside 7 days');
  assert.equal(summary.runs, 2);
  assert.equal(summary.byDay.length, 8, 'one bar per UTC day, first day partial');
  assert.deepEqual(summary.byProject.map((row) => [row.label, row.total]), [['A', 1200], ['B', 500]]);
  assert.deepEqual(summary.byModel.map((row) => [row.key, row.total]), [['m1', 1500], ['m2', 200]]);
  assert.deepEqual(summary.byRole.map((row) => row.key), ['maker', 'reviewer', 'judge']);
  assert.deepEqual(summary.byRun.map((row) => [row.projectId, row.runId, row.total]), [['a', 'r1', 1200], ['b', 'r2', 500]]);
});
