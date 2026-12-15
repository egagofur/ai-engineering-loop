'use strict';

// #222: `ael try` plays a scripted Run offline in a temp repo; the real
// gates refuse a skipped test; nothing is written outside the temp dir.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-try-test-'));
  const paths = { cwd: path.join(dir, 'cwd'), home: path.join(dir, 'home'), tmp: path.join(dir, 'tmp') };
  for (const value of Object.values(paths)) fs.mkdirSync(value);
  const env = { ...process.env, HOME: paths.home, USERPROFILE: paths.home, AEL_HOME: paths.home, TMPDIR: paths.tmp, TMP: paths.tmp, TEMP: paths.tmp, AEL_NO_UPDATE_NOTICE: '1' };
  delete env.AEL_GOAL_FREEZE_OK;
  const run = (...args) => spawnSync(process.execPath, [CLI, 'try', ...args], { cwd: paths.cwd, env, encoding: 'utf8' });
  return { ...paths, run };
}

test('ael try --json: real refusal from the integrity scan and Judge gate, then PASS and a checked receipt, all inside a temp dir', () => {
  const box = sandbox();
  const started = Date.now();
  const out = box.run('--json');
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const body = JSON.parse(out.stdout);
  assert.equal(body.ok, true);
  assert.equal(body.tokens, 0);
  assert.ok(Date.now() - started < 30000, 'well under the CI timeout');
  assert.deepEqual(body.stages.map((stage) => stage.stage), ['setup', 'goal', 'maker-1', 'review-1', 'judge-refused', 'judge-1', 'fix', 'deliver']);
  const review = body.stages.find((stage) => stage.stage === 'review-1');
  assert.equal(review.finding.source, 'verification-integrity');
  assert.equal(review.finding.severity, 'HIGH');
  const refused = body.stages.find((stage) => stage.refusal);
  assert.equal(refused.stage, 'judge-refused');
  assert.equal(refused.code, 'BLOCKER_OR_HIGH_FINDINGS');
  assert.match(refused.detail, /INTEGRITY-1/);
  assert.match(refused.text, /Judge/);
  assert.match(body.receipt.digest, /^[a-f0-9]{64}$/);
  assert.equal(body.kept, null);
  // Nothing outside the temp dir, and the temp dir is gone.
  assert.deepEqual(fs.readdirSync(box.cwd), []);
  // Node's own compile cache may appear in TMPDIR when the test runner enables it.
  assert.deepEqual(fs.readdirSync(box.tmp).filter((name) => name !== 'node-compile-cache'), []);
  assert.deepEqual(fs.readdirSync(box.home).filter((name) => name !== '.ai-engineering-loop'), []);
});

test('ael try prints the tour and the receipt; --keep leaves the repo; unknown flags fail', () => {
  const box = sandbox();
  const out = box.run('--keep');
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /✗ Judge gate refuses/);
  assert.match(out.stdout, /## Receipt/);
  assert.match(out.stdout, /✅ \*\*AC-1\*\*/);
  assert.match(out.stdout, /0 tokens/);
  assert.doesNotMatch(out.stdout, /Check: /);
  const kept = out.stdout.match(/Repo kept at (\S+)/)[1];
  assert.ok(kept.startsWith(box.tmp));
  assert.ok(fs.existsSync(path.join(kept, 'repo', 'src', 'discount.js')));
  assert.match(fs.readFileSync(path.join(kept, 'repo', 'src', 'discount.js'), 'utf8'), /0\.9/);
  const bad = box.run('--nope');
  assert.equal(bad.status, 1);
  assert.match(bad.stdout + bad.stderr, /Unknown argument for try/);
});
