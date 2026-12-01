'use strict';

// R-06 (JF-03): accepted out-of-map files are named in the receipt.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { acceptedDrift } = require('../lib/receipt.js');

test('acceptedDrift lists out-of-map files a human allowed, with who and when', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-receipt-drift-'));
  const dir = path.join(root, '.ai-engineering-loop', 'runs', 'R1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'impact-map.json'), JSON.stringify({ status: 'CONFIRMED', confirmedBy: 'Ega', confirmedAt: '2026-12-02T01:00:00Z', scope: { allowedPaths: ['src/a.js', 'src/extra/**'] } }));
  const drift = { mapStatus: 'CONFIRMED', outOfMap: ['src/extra/b.js', 'src/c.js'] };
  assert.deepStrictEqual(acceptedDrift(root, 'R1', drift), [{ file: 'src/extra/b.js', by: 'Ega', at: '2026-12-02T01:00:00Z' }]);
  fs.writeFileSync(path.join(dir, 'impact-map.json'), JSON.stringify({ status: 'DRAFT', scope: { allowedPaths: ['src/extra/**'] } }));
  assert.deepStrictEqual(acceptedDrift(root, 'R1', drift), []);
});

test('gate delivery refuses missing or reasonless follow-ups with a fix', () => {
  const { followUpsStatus } = require('../lib/gates.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-followups-'));
  fs.mkdirSync(path.join(root, '.ai-engineering-loop', 'runs', 'R1'), { recursive: true });
  const run = { runId: 'R1' };
  assert.match(followUpsStatus(root, run, {}).problem, /follow-ups are missing.*--no-follow-ups/);
  assert.match(followUpsStatus(root, run, { followUps: { items: [] } }).problem, /without a reason/);
  assert.match(followUpsStatus(root, run, { followUps: { items: [{ title: 'x' }] } }).problem, /lack a title or evidence/);
  assert.ok(followUpsStatus(root, run, { followUps: { items: [], reason: 'nothing left' } }).ok);
  fs.writeFileSync(path.join(root, '.ai-engineering-loop', 'runs', 'R1', 'follow-ups.json'), JSON.stringify({ items: [{ title: 'Add CSV header test', evidence: 'F-3 out-of-scope' }] }));
  assert.ok(followUpsStatus(root, run, {}).ok);
});
