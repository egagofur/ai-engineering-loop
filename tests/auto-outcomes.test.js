'use strict';

// A-03: follow-up bugfixes on recently delivered files become outcomes.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { recordFollowUpFixes, AUTO_BY } = require('../lib/auto-outcomes.js');

const DIFF = (file) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-a\n+b\n`;

function seed(root, runId, { state, task, file, deliveredAt }) {
  const dir = path.join(root, '.ai-engineering-loop', 'runs', runId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ runId, state, task, history: deliveredAt ? [{ to: 'DELIVERED', at: deliveredAt }] : [] }));
  if (file) fs.writeFileSync(path.join(dir, 'diff.patch'), DIFF(file));
  return { runId, task };
}

test('a bugfix touching a file delivered 3 days ago records one outcome on the delivered Run', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-auto-out-'));
  const now = new Date('2026-12-10T00:00:00Z');
  seed(root, 'D1', { state: 'DELIVERED', task: 'Add export', file: 'src/export.js', deliveredAt: '2026-12-07T00:00:00Z' });
  seed(root, 'D2', { state: 'DELIVERED', task: 'Old work', file: 'src/export.js', deliveredAt: '2026-11-01T00:00:00Z' });
  seed(root, 'D3', { state: 'DELIVERED', task: 'Other', file: 'src/other.js', deliveredAt: '2026-12-08T00:00:00Z' });
  const fix = seed(root, 'F1', { state: 'MAKER_COMPLETE', task: 'Fix export crash on empty list', file: 'src/export.js' });
  const recorded = recordFollowUpFixes(root, fix, { now });
  assert.strictEqual(recorded.length, 1);
  assert.strictEqual(recorded[0].by, AUTO_BY);
  assert.strictEqual(recorded[0].evidence.followUpRun, 'F1');
  const lines = fs.readFileSync(path.join(root, '.ai-engineering-loop', 'runs', 'D1', 'outcomes.jsonl'), 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(recordFollowUpFixes(root, fix, { now }).length, 0, 'no duplicate on a second gate');
  assert.ok(!fs.existsSync(path.join(root, '.ai-engineering-loop', 'runs', 'D2', 'outcomes.jsonl')), 'outside the window');
});

test('a feature Run on the same file is not an outcome', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-auto-out-'));
  const now = new Date('2026-12-10T00:00:00Z');
  seed(root, 'D1', { state: 'DELIVERED', task: 'Add export', file: 'src/export.js', deliveredAt: '2026-12-09T00:00:00Z' });
  const feature = seed(root, 'N1', { state: 'MAKER_COMPLETE', task: 'Add a CSV column', file: 'src/export.js' });
  assert.deepStrictEqual(recordFollowUpFixes(root, feature, { now }), []);
});
