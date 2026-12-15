'use strict';

// #214: proofs.json is tracked by default (teammates and CI see the proofs),
// `ael proofs track` fixes older setups, doctor warns, and a failed ledger
// write at delivery is recorded instead of swallowed.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const runtimeFiles = require('../lib/runtime-files.js');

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
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-tracked-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-tracked-'));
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


const ignored = (ctx, file) => spawnSync('git', ['check-ignore', '-q', file], { cwd: ctx.repo }).status === 0;
const gitignore = (ctx) => fs.readFileSync(path.join(ctx.repo, '.gitignore'), 'utf8');

test('first init keeps the context private but lets git track proofs.json', () => {
  const ctx = setupRepo();
  assert.match(gitignore(ctx), /^\.ai-engineering-loop\/\*\n!\.ai-engineering-loop\/proofs\.json\n/m);
  fs.writeFileSync(path.join(ctx.repo, '.ai-engineering-loop/proofs.json'), '{}\n');
  assert.strictEqual(ignored(ctx, '.ai-engineering-loop/proofs.json'), false, 'proofs.json is tracked');
  for (const file of ['.ai-engineering-loop/verification.md', '.ai-engineering-loop/runs/x/state.json', '.ai-engineering-loop/debt.json']) {
    assert.strictEqual(ignored(ctx, file), true, `${file} stays private`);
  }
  assert.strictEqual(runtimeFiles.rootIgnoreState(ctx.repo), 'shared-ledger');
});

test('a delivered proof row is committed with the change, not left behind', () => {
  const ctx = setupRepo();
  deliverSplit(ctx);
  const tracked = ctx.git('ls-files', '.ai-engineering-loop').split('\n').filter(Boolean);
  assert.deepStrictEqual(tracked, ['.ai-engineering-loop/proofs.json']);
});

test('proofs track rewrites an older whole-folder ignore in place and is idempotent', () => {
  const ctx = setupRepo();
  fs.writeFileSync(path.join(ctx.repo, '.gitignore'), 'node_modules/\r\n/.ai-engineering-loop/\r\ndist\r\n');
  fs.writeFileSync(path.join(ctx.repo, '.ai-engineering-loop/proofs.json'), '{}\n');
  assert.strictEqual(ignored(ctx, '.ai-engineering-loop/proofs.json'), true);
  const doctor = JSON.parse(ctx.cli('doctor', '--json').stdout);
  const warn = doctor.checks.find((item) => item.id === 'proof-ledger');
  assert.ok(warn && !warn.passed && warn.level === 'warn', JSON.stringify(warn));
  assert.match(warn.detail, /ael proofs track/);
  const first = JSON.parse(ok(ctx.cli('proofs', 'track', '--json'), 'proofs track').stdout);
  assert.deepStrictEqual(first, { ok: true, changed: true, state: 'shared-ledger' });
  assert.strictEqual(gitignore(ctx), 'node_modules/\r\n.ai-engineering-loop/*\r\n!.ai-engineering-loop/proofs.json\r\ndist\r\n');
  assert.strictEqual(ignored(ctx, '.ai-engineering-loop/proofs.json'), false);
  const second = JSON.parse(ok(ctx.cli('proofs', 'track', '--json'), 'proofs track again').stdout);
  assert.strictEqual(second.changed, false);
  const after = JSON.parse(ctx.cli('doctor', '--json').stdout).checks.find((item) => item.id === 'proof-ledger');
  assert.ok(after.passed, 'doctor is happy once tracked');
});

test('proofs track leaves a .gitignore without an ael line alone and refuses a symlink', () => {
  const ctx = setupRepo();
  fs.writeFileSync(path.join(ctx.repo, '.gitignore'), 'node_modules/\n');
  const result = JSON.parse(ok(ctx.cli('proofs', 'track', '--json'), 'proofs track').stdout);
  assert.deepStrictEqual(result, { ok: true, changed: false, state: 'none' });
  assert.strictEqual(gitignore(ctx), 'node_modules/\n');
  fs.rmSync(path.join(ctx.repo, '.gitignore'));
  fs.writeFileSync(path.join(ctx.repo, 'other-ignore'), '.ai-engineering-loop/\n');
  fs.symlinkSync('other-ignore', path.join(ctx.repo, '.gitignore'));
  const refused = ctx.cli('proofs', 'track', '--json');
  assert.notStrictEqual(refused.status, 0);
  assert.match(refused.stdout, /UNSAFE_GITIGNORE/);
});

test('a .gitignore holding only the ael lines stays out of the Run diff', () => {
  const ctx = setupRepo();
  ctx.git('rm', '-q', '--cached', '.gitignore');
  ctx.commit('untrack ignore');
  fs.writeFileSync(path.join(ctx.repo, '.gitignore'), '.ai-engineering-loop/*\n!.ai-engineering-loop/proofs.json\n');
  const { runId } = startRun(ctx);
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  const maker = JSON.parse(ok(ctx.cli('gate', 'maker', '--from-git', '--run', runId, '--json'), 'gate maker').stdout);
  const diff = fs.readFileSync(path.join(ctx.repo, '.ai-engineering-loop/runs', runId, 'diff.patch'), 'utf8');
  assert.ok(!diff.includes('.gitignore'), `diff should not include .gitignore: ${JSON.stringify(maker).slice(0, 200)}`);
});

test('a failed proof ledger write at delivery is recorded and printed, not swallowed', () => {
  const ctx = setupRepo();
  const { runId, runDir } = startRun(ctx);
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), STRONG_TEST);
  makeAndReview(ctx, runId, runDir);
  ok(ctx.cli('gate', 'judge', '--run', runId), 'gate judge');
  ctx.commit('work');
  fs.mkdirSync(path.join(ctx.repo, '.ai-engineering-loop/proofs.json'));
  const out = ok(ctx.cli('deliver', '--no-follow-ups', 'none in this test', '--run', runId, '--destination', 'pr', '--summary', 'split', '--approve', '--by', 'human', '--json'), 'deliver');
  const result = JSON.parse(out.stdout);
  assert.strictEqual(result.state, 'DELIVERED', 'a ledger failure never blocks delivery');
  assert.ok(result.ledgerWarnings?.some((line) => line.startsWith('.ai-engineering-loop/proofs.json not updated')), out.stdout);
  const entry = readState(runDir).history.at(-1);
  assert.deepStrictEqual(entry.ledgerWarnings, result.ledgerWarnings);
});
