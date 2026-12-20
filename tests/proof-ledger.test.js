'use strict';

// P-01..P-04: proven ACs outlive the Run (proofs.json), stale proofs block
// Judge PASS, `verify mutate` proves each AC check can fail, and the opt-in
// fail_once gate refuses PASS without that proof.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');
const TEST_CMD = 'node --test test/split.test.js';

const SPLIT_BASE = 'module.exports = (cents, people) => [cents];\n';
const SPLIT_GOOD = [
  'module.exports = (cents, people) => {',
  '  const base = Math.floor(cents / people);',
  '  const rest = cents - base * people;',
  '  return Array.from({ length: people }, (_, i) => base + (i < rest ? 1 : 0));',
  '};',
  ''
].join('\n');
const STRONG_TEST = [
  "const test = require('node:test');",
  "const assert = require('node:assert');",
  "const split = require('../src/split.js');",
  "test('keeps every cent', () => {",
  '  assert.deepStrictEqual(split(100, 3), [34, 33, 33]);',
  '  assert.deepStrictEqual(split(7, 7), [1, 1, 1, 1, 1, 1, 1]);',
  '  assert.deepStrictEqual(split(5, 2), [3, 2]);',
  '});',
  ''
].join('\n');
const WEAK_TEST = [
  "const test = require('node:test');",
  "const assert = require('node:assert');",
  "const split = require('../src/split.js');",
  "test('returns a list', () => { assert.ok(Array.isArray(split(100, 3))); });",
  ''
].join('\n');

function setupRepo() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-proofs-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-proofs-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_GOAL_FREEZE_OK: '1' };
  delete env.NODE_TEST_CONTEXT;
  delete env.AEL_BENCH_MODE;
  delete env.AEL_ABLATE;
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe', encoding: 'utf8' });
  const commit = (message) => {
    git('add', '-A');
    git('-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', message, '--allow-empty');
  };
  git('init', '-q');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.mkdirSync(path.join(repo, 'test'));
  fs.writeFileSync(path.join(repo, 'src/split.js'), SPLIT_BASE);
  fs.writeFileSync(path.join(repo, 'README.md'), '# demo\n');
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"demo","scripts":{"test":"node --version"}}\n');
  commit('init');
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  assert.strictEqual(cli('init').status, 0);
  commit('ctx');
  return { repo, cli, commit, git, env };
}

function setFailOnce({ repo }, tier) {
  const file = path.join(repo, '.ai-engineering-loop/verification.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/- \*\*fail_once\*\*: \S+/, `- **fail_once**: ${tier}`));
}

function ok(result, label) {
  assert.strictEqual(result.status, 0, `${label}: ${result.stdout}\n${result.stderr}`);
  return result;
}

const readState = (runDir) => JSON.parse(fs.readFileSync(path.join(runDir, 'state.json'), 'utf8'));
const readLedger = (repo) => JSON.parse(fs.readFileSync(path.join(repo, '.ai-engineering-loop/proofs.json'), 'utf8'));

function startRun({ repo, cli }, { task = 'Split a bill so every cent is kept', verify = { command: TEST_CMD }, ac = {} } = {}) {
  const run = JSON.parse(ok(cli('run', '--json', task), 'run').stdout);
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'goal-draft.json'), JSON.stringify({
    schemaVersion: 1,
    runId: run.runId,
    objective: 'Split a bill without losing cents',
    restatement: { problem: 'Splitting drops cents.', doneWhen: 'Shares add up to the bill.', failIf: 'A cent is lost or made.', unknowns: 'None.' },
    acceptanceCriteria: [{ id: 'AC-1', statement: 'shares add up to the bill', evidenceRequired: `${TEST_CMD} exit 0`, failureCases: ['100 cents over 3 people loses a cent'], verify, ...ac }]
  }));
  ok(cli('goal', 'draft', '--json', '--run', run.runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', '0'), 'goal draft');
  ok(cli('goal', 'freeze', '--json', '--latest', '--run', run.runId, '--by', 'human'), 'goal freeze');
  return { runId: run.runId, runDir: path.join(repo, '.ai-engineering-loop/runs', run.runId) };
}

function makeAndReview({ repo, cli }, runId, runDir, commands = [TEST_CMD]) {
  ok(cli('gate', 'maker', '--from-git', '--run', runId), 'gate maker --from-git');
  for (const command of commands) ok(cli('verify', '--run', runId, '--cmd', command, '--json'), `verify ${command}`);
  fs.writeFileSync(
    path.join(repo, '.ai-engineering-loop/tasks/claimed-vs-reality.md'),
    `| AC | Claimed | Reality from command log |\n|---|---|---|\n| AC-1 | split keeps cents | ${commands[0]} exit 0 |\n`
  );
  const diffHash = readState(runDir).artifacts.diff.sha256;
  fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify({ schemaVersion: 1, runId, diffHash, findings: [] }));
  ok(cli('gate', 'review', '--run', runId, '--json'), 'gate review');
}

function deliver(ctx, runId) {
  ctx.commit('work');
  ok(ctx.cli('deliver', '--no-follow-ups', 'none in this test', '--run', runId, '--destination', 'pr', '--summary', 'split', '--approve', '--by', 'human', '--json'), 'deliver');
  ctx.commit('ledger');
}

function deliverSplit(ctx, { testBody = STRONG_TEST } = {}) {
  const { runId, runDir } = startRun(ctx);
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), testBody);
  makeAndReview(ctx, runId, runDir);
  ok(ctx.cli('gate', 'judge', '--run', runId), 'gate judge');
  deliver(ctx, runId);
  return { runId, runDir };
}

test('delivery writes a proof row that covers the production file, with its git blob hash', () => {
  const ctx = setupRepo();
  const { runId } = deliverSplit(ctx);
  const ledger = readLedger(ctx.repo);
  assert.strictEqual(ledger.rows.length, 1);
  const row = ledger.rows[0];
  assert.strictEqual(row.id, `${runId}:AC-1`);
  assert.strictEqual(row.command, TEST_CMD);
  assert.deepStrictEqual(row.covers.map((cover) => cover.path), ['src/split.js'], 'test files are not covered code');
  assert.strictEqual(row.covers[0].hash, ctx.git('hash-object', 'src/split.js').trim(), 'hash matches git hash-object');
  assert.strictEqual(row.failedOnce, 'unknown', 'no mutation run: never seen failing');
  assert.ok(!JSON.stringify(ledger).includes('keeps every cent'), 'the ledger holds no command output');
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'schemas', 'proof-ledger.schema.json'), 'utf8'));
  const rowSchema = schema.properties.rows.items;
  // `formal` is optional: only rows proven by `ael prove run` carry it (tests/prove.test.js).
  assert.deepStrictEqual(Object.keys(row).sort(), Object.keys(rowSchema.properties).filter((key) => key !== 'formal').sort(), 'row fields match the schema');
  assert.ok(!rowSchema.required.includes('formal'));
  for (const field of rowSchema.required) assert.ok(row[field] != null, `${field} present`);
  assert.ok(rowSchema.properties.failedOnce.enum.includes(row.failedOnce));
  assert.match(row.covers[0].hash, new RegExp(rowSchema.properties.covers.items.properties.hash.pattern));

  const status = JSON.parse(ok(ctx.cli('proofs', 'status', '--json'), 'status').stdout);
  assert.strictEqual(status.summary.fresh, 1);
  assert.strictEqual(status.summary.neverFailed, 1);

  const cover = JSON.parse(ok(ctx.cli('proofs', 'cover', 'src/split.js', '--json'), 'cover').stdout);
  assert.strictEqual(cover.rule, true);
  assert.strictEqual(cover.rows[0].id, row.id);
  const none = ok(ctx.cli('proofs', 'cover', 'README.md'), 'cover none');
  assert.match(none.stdout, /^NO RULE/);
});

test('editing covered code makes the row stale and proofs status --check exits 1', () => {
  const ctx = setupRepo();
  deliverSplit(ctx);
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD.replace('Math.floor', 'Math.round'));
  const result = ctx.cli('proofs', 'status', '--check', '--json');
  assert.strictEqual(result.status, 1);
  const body = JSON.parse(result.stdout);
  assert.strictEqual(body.ok, false);
  assert.strictEqual(body.rows[0].status, 'stale');
  assert.deepStrictEqual(body.rows[0].changed, ['src/split.js']);

  const audit = require('../lib/harness-audit.js').auditHarness(ctx.repo, { budget: false });
  assert.ok(audit.items.some((item) => item.id === 'proof-stale' && item.level === 'warn' && item.detail.includes('src/split.js')), 'doctor --harness warns');

  fs.rmSync(path.join(ctx.repo, 'src/split.js'));
  assert.strictEqual(JSON.parse(ctx.cli('proofs', 'status', '--json').stdout).rows[0].status, 'missing');
});

test('a later diff touching covered code cannot pass verification until the proof re-runs; default verify adds it; delivery re-hashes', () => {
  const ctx = setupRepo();
  const first = deliverSplit(ctx);
  const rowId = `${first.runId}:AC-1`;

  const second = startRun(ctx, { task: 'Rename a local in the split helper', verify: { command: 'node --version' } });
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD.replace(/rest/g, 'remainder'));
  ok(ctx.cli('gate', 'maker', '--from-git', '--run', second.runId), 'gate maker');
  const refused = ctx.cli('verify', '--run', second.runId, '--cmd', 'node --version', '--json');
  const body = JSON.parse(refused.stdout);
  const text = JSON.stringify(body);
  assert.match(text, /PROOF_STALE/, 'verification gate names the stale proof');
  assert.ok(text.includes(rowId));
  assert.notStrictEqual(readState(second.runDir).state, 'VERIFIED');

  const plan = ok(ctx.cli('verify', '--run', second.runId, '--json'), 'default verify re-runs the touched proof');
  assert.ok(JSON.parse(plan.stdout).commands.some((c) => c.command === TEST_CMD), plan.stdout);
  assert.strictEqual(readState(second.runDir).state, 'VERIFIED');

  fs.writeFileSync(path.join(ctx.repo, '.ai-engineering-loop/tasks/claimed-vs-reality.md'),
    '| AC | Claimed | Reality from command log |\n|---|---|---|\n| AC-1 | rename | node --version exit 0 |\n');
  const diffHash = readState(second.runDir).artifacts.diff.sha256;
  fs.writeFileSync(path.join(second.runDir, 'findings.json'), JSON.stringify({ schemaVersion: 1, runId: second.runId, diffHash, findings: [] }));
  ok(ctx.cli('gate', 'review', '--run', second.runId, '--json'), 'gate review');
  fs.writeFileSync(path.join(second.runDir, 'verdict.json'), JSON.stringify({ schemaVersion: 1, runId: second.runId, verdict: 'PASS', reason: 'no findings', action: 'deliver', modelTier: 'STRONG_MODEL' }));
  ok(ctx.cli('gate', 'judge', '--run', second.runId), 'gate judge');
  deliver(ctx, second.runId);
  const row = readLedger(ctx.repo).rows.find((item) => item.id === rowId);
  assert.strictEqual(row.syncedRunId, second.runId);
  assert.strictEqual(row.covers[0].hash, ctx.git('hash-object', 'src/split.js').trim());
  assert.strictEqual(JSON.parse(ctx.cli('proofs', 'status', '--json').stdout).summary.stale, 0);
});

test('Judge PASS is refused when a stale proof slipped past verification', () => {
  const ctx = setupRepo();
  const first = deliverSplit(ctx);
  // The ledger row lands after this Run's verification (e.g. another branch merged).
  // Remove it before the freeze: the contract seal allows rows added mid-Run, never removed ones.
  const ledgerFile = path.join(ctx.repo, '.ai-engineering-loop/proofs.json');
  const saved = fs.readFileSync(ledgerFile, 'utf8');
  fs.rmSync(ledgerFile);
  const second = startRun(ctx, { task: 'Rename a local in the split helper', verify: { command: 'node --version' } });
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD.replace(/rest/g, 'remainder'));
  makeAndReview(ctx, second.runId, second.runDir, ['node --version']);
  fs.writeFileSync(ledgerFile, saved);
  fs.writeFileSync(path.join(second.runDir, 'verdict.json'), JSON.stringify({ schemaVersion: 1, runId: second.runId, verdict: 'PASS', reason: 'no findings', action: 'deliver', modelTier: 'STRONG_MODEL' }));
  const refused = ctx.cli('gate', 'judge', '--run', second.runId, '--json');
  assert.notStrictEqual(refused.status, 0);
  const body = JSON.parse(refused.stdout);
  assert.match(body.error, /PROOF_STALE/);
  assert.ok(body.why && body.fix.includes('run --reopen'), body.fix);
  assert.ok(body.details[0].startsWith(`${first.runId}:AC-1`));
});

test('proofs retire needs a reason and keeps it', () => {
  const ctx = setupRepo();
  const { runId } = deliverSplit(ctx);
  const id = `${runId}:AC-1`;
  const refused = ctx.cli('proofs', 'retire', id, '--json');
  assert.notStrictEqual(refused.status, 0);
  assert.ok(JSON.parse(refused.stdout).fix);
  ok(ctx.cli('proofs', 'retire', id, '--reason', 'splitting moved to the server', '--by', 'owner'), 'retire');
  const ledger = readLedger(ctx.repo);
  assert.strictEqual(ledger.rows.length, 0);
  assert.strictEqual(ledger.retired[0].reason, 'splitting moved to the server');
});

test('verify mutate: a real test fails on the reverted change and catches planted bugs; files are restored byte for byte', () => {
  const ctx = setupRepo();
  const { runId, runDir } = startRun(ctx);
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), STRONG_TEST);
  makeAndReview(ctx, runId, runDir);
  const result = ok(ctx.cli('verify', 'mutate', '--run', runId, '--json'), 'mutate');
  const body = JSON.parse(result.stdout);
  assert.strictEqual(body.ok, true);
  assert.strictEqual(body.revert[0].status, 'killed');
  assert.ok(body.summary.total >= 5, `planted at least 5 mutants, got ${body.summary.total}`);
  assert.strictEqual(body.summary.survived, 0);
  assert.strictEqual(fs.readFileSync(path.join(ctx.repo, 'src/split.js'), 'utf8'), SPLIT_GOOD);
  assert.ok(!fs.existsSync(path.join(runDir, 'mutation-backup')), 'no lock left');
  const saved = JSON.parse(fs.readFileSync(path.join(runDir, 'mutation.json'), 'utf8'));
  assert.strictEqual(saved.diffHash, readState(runDir).artifacts.diff.sha256);

  ok(ctx.cli('gate', 'judge', '--run', runId), 'gate judge');
  deliver(ctx, runId);
  assert.strictEqual(readLedger(ctx.repo).rows[0].failedOnce, 'yes');
});

test('verify mutate reports a test that cannot fail', () => {
  const ctx = setupRepo();
  const { runId, runDir } = startRun(ctx);
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), WEAK_TEST);
  makeAndReview(ctx, runId, runDir);
  const result = ctx.cli('verify', 'mutate', '--run', runId, '--json');
  assert.strictEqual(result.status, 1);
  const body = JSON.parse(result.stdout);
  assert.strictEqual(body.revert[0].status, 'survived', 'the weak test passes on the old code');
  assert.ok(body.summary.survived > 0);
  assert.strictEqual(fs.readFileSync(path.join(ctx.repo, 'src/split.js'), 'utf8'), SPLIT_GOOD);
});

test('fail_once gate: refuses PASS without a current mutation result, accepts a waiver and equivalent mutants', () => {
  const ctx = setupRepo();
  setFailOnce(ctx, 'T0');
  ctx.commit('fail once');
  const { runId, runDir } = startRun(ctx);
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), WEAK_TEST);
  makeAndReview(ctx, runId, runDir);

  const next = JSON.parse(ok(ctx.cli('step', '--run', runId, '--json'), 'step').stdout);
  assert.match(next.step.command, new RegExp(`verify mutate --run ${runId}`), 'step names verify mutate before review');

  let refused = ctx.cli('gate', 'judge', '--run', runId, '--json');
  assert.notStrictEqual(refused.status, 0);
  let body = JSON.parse(refused.stdout);
  assert.match(body.error, /FAIL_ONCE_UNPROVEN/);
  assert.ok(body.why && body.fix.includes(`verify mutate --run ${runId}`));

  ctx.cli('verify', 'mutate', '--run', runId, '--json');
  refused = ctx.cli('gate', 'judge', '--run', runId, '--json');
  body = JSON.parse(refused.stdout);
  assert.match(body.error, /FAIL_ONCE_UNPROVEN/);
  assert.ok(body.details[0].includes('still passed with the change reverted'));

  const mutation = JSON.parse(fs.readFileSync(path.join(runDir, 'mutation.json'), 'utf8'));
  const survivors = mutation.mutants.filter((mutant) => mutant.status === 'survived');
  assert.ok(survivors.length > 0);
  // Mark the revert check satisfied by a fake strong run is not possible: only a
  // waiver in the Goal or a better test clears it. Rewrite the test instead.
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), STRONG_TEST);
  ok(ctx.cli('run', '--reopen', '--run', runId, '--reason', 'weak test', '--json'), 'reopen');
  makeAndReview(ctx, runId, runDir);
  refused = ctx.cli('gate', 'judge', '--run', runId, '--json');
  assert.match(JSON.parse(refused.stdout).error, /FAIL_ONCE_UNPROVEN/, 'the old mutation.json is bound to the old diff');
  ok(ctx.cli('verify', 'mutate', '--run', runId, '--json'), 'mutate strong');
  ok(ctx.cli('gate', 'judge', '--run', runId), 'gate judge passes');
});

test('fail_once gate: a surviving mutant blocks PASS until it is recorded as equivalent with a reason', () => {
  const ctx = setupRepo();
  setFailOnce(ctx, 'T0');
  ctx.commit('fail once');
  const { runId, runDir } = startRun(ctx);
  // `people || 1` has a mutant (`&&`) the strong test cannot see.
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD.replace('(cents, people) => {', '(cents, people) => {\n  people = people || 1;'));
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), STRONG_TEST);
  makeAndReview(ctx, runId, runDir);
  ctx.cli('verify', 'mutate', '--run', runId, '--json');
  const refused = ctx.cli('gate', 'judge', '--run', runId, '--json');
  const body = JSON.parse(refused.stdout);
  assert.match(body.error, /MUTANT_SURVIVED/);
  const mutation = JSON.parse(fs.readFileSync(path.join(runDir, 'mutation.json'), 'utf8'));
  const survivors = mutation.mutants.filter((mutant) => mutant.status === 'survived');
  assert.ok(survivors.length >= 1);
  const noReason = ctx.cli('verify', 'mutate', '--run', runId, '--equivalent', survivors[0].id, '--json');
  assert.notStrictEqual(noReason.status, 0);
  for (const mutant of survivors) {
    ok(ctx.cli('verify', 'mutate', '--run', runId, '--equivalent', mutant.id, '--reason', 'callers always pass people', '--json'), 'equivalent');
  }
  ok(ctx.cli('gate', 'judge', '--run', runId), 'gate judge after equivalents');
});

test('a waived AC skips the revert check', () => {
  const ctx = setupRepo();
  setFailOnce(ctx, 'T0');
  ctx.commit('fail once');
  const { runId, runDir } = startRun(ctx, { verify: { command: TEST_CMD, waiveFailOnce: 'refactor: behaviour must not change' } });
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), WEAK_TEST.replace('assert.ok(Array.isArray(split(100, 3)))', 'assert.ok(true)'));
  makeAndReview(ctx, runId, runDir);
  ctx.cli('verify', 'mutate', '--run', runId, '--json');
  const body = JSON.parse(ctx.cli('gate', 'judge', '--run', runId, '--json').stdout);
  assert.match(body.error, /MUTANT_SURVIVED/, 'the waiver covers the revert check, not planted bugs');
});

test('an interrupted mutation run is restored before the next one starts', () => {
  const ctx = setupRepo();
  const { runId, runDir } = startRun(ctx);
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), STRONG_TEST);
  makeAndReview(ctx, runId, runDir);
  const mutation = require('../lib/mutation.js');
  mutation.backupFiles(ctx.repo, runId, ['src/split.js']);
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), 'broken by a crash mid-mutant\n');
  ok(ctx.cli('verify', 'mutate', '--run', runId, '--max', '2', '--json'), 'mutate restores first');
  assert.strictEqual(fs.readFileSync(path.join(ctx.repo, 'src/split.js'), 'utf8'), SPLIT_GOOD);
  assert.strictEqual(mutation.readLock(ctx.repo, runId), null);
});

test('plain verify also restores a leftover mutation lock before recording evidence', () => {
  const ctx = setupRepo();
  const { runId } = startRun(ctx);
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), STRONG_TEST);
  ok(ctx.cli('gate', 'maker', '--from-git', '--run', runId), 'gate maker');
  const mutation = require('../lib/mutation.js');
  mutation.backupFiles(ctx.repo, runId, ['src/split.js']);
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), 'mutated and abandoned\n');
  ok(ctx.cli('verify', '--run', runId, '--cmd', TEST_CMD, '--json'), 'verify');
  assert.strictEqual(fs.readFileSync(path.join(ctx.repo, 'src/split.js'), 'utf8'), SPLIT_GOOD);
  assert.strictEqual(mutation.readLock(ctx.repo, runId), null);
});

test('mutant planning: added lines only, strings and comments untouched, round-robin cap', () => {
  const mutation = require('../lib/mutation.js');
  assert.strictEqual(mutation.maskCode('if (a === "x === y") // b === c').includes('x === y'), false);
  assert.deepStrictEqual(mutation.lineMutants('a.js', 1, 'const s = "a < b";').map((m) => m.op), []);
  assert.deepStrictEqual(mutation.lineMutants('a.js', 1, '// x === y').map((m) => m.op), []);
  const ops = mutation.lineMutants('a.js', 3, '  if (n >= 1 && ok === true) return total + 0;').map((m) => m.op);
  for (const op of ['strict-equality', 'greater-equal', 'and', 'plus', 'true', 'zero', 'one']) assert.ok(ops.includes(op), op);
  const added = mutation.addedLines('diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,2 +1,3 @@\n keep\n+added one\n-removed\n+added two\n');
  assert.deepStrictEqual(added.get('a.js'), [{ line: 2, text: 'added one' }, { line: 3, text: 'added two' }]);

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-plan-'));
  fs.mkdirSync(path.join(repo, 'src'));
  fs.mkdirSync(path.join(repo, 'test'));
  const lines = ['a === b && c', 'x < y || z', 'p + q - r'];
  fs.writeFileSync(path.join(repo, 'src/m.js'), `${lines.join('\n')}\n`);
  fs.writeFileSync(path.join(repo, 'test/m.test.js'), 'a === b\n');
  const diff = [
    'diff --git a/src/m.js b/src/m.js', '--- /dev/null', '+++ b/src/m.js', '@@ -0,0 +1,3 @@', ...lines.map((line) => `+${line}`),
    'diff --git a/test/m.test.js b/test/m.test.js', '--- /dev/null', '+++ b/test/m.test.js', '@@ -0,0 +1 @@', '+a === b'
  ].join('\n');
  const plan = mutation.planMutants(repo, diff, { max: 3 });
  assert.strictEqual(plan.mutants.length, 3);
  assert.deepStrictEqual(plan.mutants.map((m) => m.line), [1, 2, 3], 'one per line before a second on any line');
  assert.ok(plan.mutants.every((m) => m.file === 'src/m.js'), 'test files are never mutated');
});

test('blob hashes match git and test paths are recognised', () => {
  const ledger = require('../lib/proof-ledger.js');
  assert.strictEqual(ledger.blobHash(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
  for (const file of ['test/a.js', 'src/a.test.ts', 'pkg/a_test.go', 'tests/test_a.py', '__tests__/x.js', 'src/FooTest.java']) assert.ok(ledger.isTestPath(file), file);
  for (const file of ['src/a.js', 'lib/testing-utils.js', 'contest.js']) assert.ok(!ledger.isTestPath(file), file);
});

test('init writes fail_once: T2 for new projects; T2 Runs need the proof, lower tiers do not', () => {
  const ctx = setupRepo();
  const text = fs.readFileSync(path.join(ctx.repo, '.ai-engineering-loop/verification.md'), 'utf8');
  assert.match(text, /- \*\*fail_once\*\*: T2/);
  const mutation = require('../lib/mutation.js');
  assert.strictEqual(mutation.failOnceTier(ctx.repo), 'T2');
  const run = (tier) => ({ runId: 'x', tier: { current: tier }, artifacts: {} });
  assert.deepStrictEqual(mutation.failOnceProblems(ctx.repo, run('T1'), { acceptanceCriteria: [] }).problems, []);
  fs.writeFileSync(path.join(ctx.repo, '.ai-engineering-loop/verification.md'), text.replace('- **fail_once**: T2', '- **fail_once**: off'));
  assert.strictEqual(mutation.failOnceTier(ctx.repo), null);
});

// Cheap-model friction: unbound ACs are caught at `goal draft`, never slip
// through the gate, and waived groups do not pay for a revert run.

test('goal draft refuses an AC with no proof binding when fail_once applies; a waiver is accepted', () => {
  const ctx = setupRepo();
  setFailOnce(ctx, 'T0');
  ctx.commit('fail once');
  const run = JSON.parse(ok(ctx.cli('run', '--json', 'Split a bill so every cent is kept'), 'run').stdout);
  const draft = (verify) => {
    fs.writeFileSync(path.join(ctx.repo, '.ai-engineering-loop', 'goal-draft.json'), JSON.stringify({
      schemaVersion: 1,
      runId: run.runId,
      objective: 'Split a bill without losing cents',
      restatement: { problem: 'Splitting drops cents.', doneWhen: 'Shares add up to the bill.', failIf: 'A cent is lost or made.', unknowns: 'None.' },
      acceptanceCriteria: [{ id: 'AC-1', statement: 'shares add up to the bill', evidenceRequired: 'test exit 0', failureCases: ['100 cents over 3 people loses a cent'], verify }]
    }));
    return ctx.cli('goal', 'draft', '--json', '--run', run.runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', '0');
  };
  const refused = draft({});
  assert.notStrictEqual(refused.status, 0);
  const body = JSON.parse(refused.stdout);
  assert.match(body.error, /without a proof binding/);
  assert.deepStrictEqual(body.details, ['AC-1']);
  assert.ok(body.why && /verify\.command/.test(body.fix), 'fix names the field to add');
  ok(draft({ waiveFailOnce: 'copy-only change, no failing check exists' }), 'waived AC drafts');
});

test('fail_once gate: an AC with no proof binding blocks Judge PASS instead of passing silently', () => {
  const ctx = setupRepo();
  // This test is about fail_once alone; ac_binding would refuse the draft first.
  const vmd = path.join(ctx.repo, '.ai-engineering-loop/verification.md');
  fs.writeFileSync(vmd, fs.readFileSync(vmd, 'utf8').replace(/- \*\*ac_binding\*\*: \S+/, '- **ac_binding**: off'));
  ctx.commit('ac_binding off');
  const { runId, runDir } = startRun(ctx, { verify: {} });
  setFailOnce(ctx, 'T0');
  ctx.commit('fail once after the freeze');
  // A person changed verification.md after the freeze, so that person reseals the contract.
  ok(ctx.cli('contract', 'reseal', '--run', runId, '--by', 'Test Human', '--reason', 'turn on fail_once'), 'contract reseal');
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), STRONG_TEST);
  makeAndReview(ctx, runId, runDir);
  const refused = ctx.cli('gate', 'judge', '--run', runId, '--json');
  assert.notStrictEqual(refused.status, 0, refused.stdout);
  const body = JSON.parse(refused.stdout);
  assert.match(body.error, /FAIL_ONCE_UNBOUND/);
  assert.ok(body.details[0].startsWith('AC-1'));
  assert.ok(/run --new/.test(body.fix), 'fix names the only way out: a new Run');
  const mutate = ctx.cli('verify', 'mutate', '--run', runId, '--json');
  assert.match(JSON.parse(mutate.stdout).fix, /binds no check to AC-1/, 'NO_AC_COMMAND says the binding is missing');
});

test('verify mutate skips the revert run when every AC of a command waives fail_once', () => {
  const ctx = setupRepo();
  const { runId, runDir } = startRun(ctx, { verify: { command: TEST_CMD, waiveFailOnce: 'behaviour-preserving refactor' } });
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), STRONG_TEST);
  makeAndReview(ctx, runId, runDir);
  const body = JSON.parse(ok(ctx.cli('verify', 'mutate', '--run', runId, '--json'), 'mutate').stdout);
  assert.strictEqual(body.revert[0].status, 'n/a');
  assert.match(body.revert[0].reason, /waives fail_once/);
  assert.strictEqual(body.ok, true);
});

test('Judge PASS previews the receipt evidence a cross-component AC needs at deliver', () => {
  const ctx = setupRepo();
  const { runId, runDir } = startRun(ctx, { ac: { crossComponent: true } });
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), STRONG_TEST);
  ok(ctx.cli('gate', 'maker', '--from-git', '--run', runId), 'gate maker');
  ok(ctx.cli('verify', '--run', runId, '--cmd', TEST_CMD, '--json'), 'verify');
  fs.writeFileSync(
    path.join(ctx.repo, '.ai-engineering-loop/tasks/claimed-vs-reality.md'),
    `| AC | Claimed | Reality from command log | Layer |\n|---|---|---|---|\n| AC-1 | split keeps cents | ${TEST_CMD} exit 0 | L2; L3 waived: pure function, no boundary in this demo repo |\n`
  );
  fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify({ schemaVersion: 1, runId, diffHash: readState(runDir).artifacts.diff.sha256, findings: [] }));
  ok(ctx.cli('gate', 'review', '--run', runId, '--json'), 'gate review');
  ok(ctx.cli('verify', 'mutate', '--run', runId, '--json'), 'mutate');
  const pass = JSON.parse(ok(ctx.cli('gate', 'judge', '--run', runId, '--json'), 'gate judge').stdout);
  assert.deepStrictEqual(pass.receiptNeeds.evidence, ['AC-1']);
  assert.match(pass.receiptNeeds.hint, /--evidence AC-1=<https-url>/);
});
