'use strict';

// R-05: cancel reasons become countable categories.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cancelCategory, cancelReasonOf } = require('../lib/cancel-reasons.js');
const { computeStats, formatStats } = require('../lib/stats.js');

test('cancelCategory maps reasons in English and Indonesian', () => {
  assert.strictEqual(cancelCategory('superseded by a new run'), 'superseded');
  assert.strictEqual(cancelCategory('wrong repo'), 'wrong_task');
  assert.strictEqual(cancelCategory('gak jadi, batal'), 'wrong_task');
  assert.strictEqual(cancelCategory('blocked: need access to staging'), 'blocked');
  assert.strictEqual(cancelCategory('too big, split it'), 'too_big');
  assert.strictEqual(cancelCategory('hmm'), 'other');
  assert.strictEqual(cancelCategory(''), 'other');
  assert.strictEqual(cancelReasonOf({ history: [{ to: 'GOAL_FROZEN' }, { to: 'CANCELLED', reason: 'Abandoned: wrong repo' }] }), 'Abandoned: wrong repo');
});

test('stats counts cancelled Runs by category', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-cancel-'));
  for (const [id, reason] of [['A', 'wrong repo'], ['B', 'superseded by a new run'], ['C', 'wrong task']]) {
    const dir = path.join(root, '.ai-engineering-loop', 'runs', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ runId: id, state: 'CANCELLED', history: [{ to: 'CANCELLED', reason }] }));
  }
  const stats = computeStats(root);
  assert.deepStrictEqual(stats.cancelReasons, { wrong_task: 2, superseded: 1 });
  assert.match(formatStats(stats), /Cancelled Runs by reason: wrong_task 2, superseded 1/);
});
