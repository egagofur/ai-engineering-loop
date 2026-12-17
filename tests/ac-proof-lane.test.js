'use strict';

// Runs burned iterations on reopens that changed no code: `verify`
// gates verification as soon as its commands pass, so an AC's own command
// run afterwards was refused (VERIFICATION_ALREADY_GATED) and the only way to
// record it was `run --reopen`, a new iteration. The same went for a comment
// or a regenerated file fixed between the Maker gate and verification.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, execFileSync } = require('child_process');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');
const AC_COMMAND = 'node -p 42';

function setupRepo() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-acproof-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-acproof-'));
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
  fs.writeFileSync(path.join(repo, 'src/page.js'), 'module.exports = (items) => items;\n');
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"demo","scripts":{"test":"node --version"}}\n');
  commit('init');
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  assert.strictEqual(cli('init').status, 0);
  commit('ctx');
  return { repo, cli };
}

function ok(result, label) {
  assert.strictEqual(result.status, 0, `${label}: ${result.stdout}\n${result.stderr}`);
  return result;
}

const runDir = ({ repo }, runId) => path.join(repo, '.ai-engineering-loop/runs', runId);
const readState = (ctx, runId) => JSON.parse(fs.readFileSync(path.join(runDir(ctx, runId), 'state.json'), 'utf8'));

function frozenRun(ctx) {
  const { repo, cli } = ctx;
  const runId = JSON.parse(ok(cli('run', '--json', '--new', '--tier', 'T1', '--tier-reason', 'test', 'Return the second page of results'), 'run').stdout).runId;
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'goal-draft.json'), JSON.stringify({
    schemaVersion: 1,
    runId,
    objective: 'Paginate the list',
    restatement: { problem: 'The list has no pages.', doneWhen: 'Page 2 shows items 11-20.', failIf: 'Page 2 repeats page 1.', unknowns: 'None.' },
    acceptanceCriteria: [{ id: 'AC-1', statement: 'page 2 returns items 11-20', evidenceRequired: `${AC_COMMAND} exit 0`, failureCases: ['page 2 repeats page 1'], verify: { command: AC_COMMAND } }]
  }));
  ok(cli('goal', 'draft', '--json', '--run', runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', '0'), 'draft');
  ok(cli('goal', 'freeze', '--json', '--latest', '--run', runId, '--by', 'human'), 'freeze');
  return runId;
}

function makeChange(ctx, body = 'module.exports = (items, page = 1) => items.slice((page - 1) * 10, page * 10);\n') {
  fs.writeFileSync(path.join(ctx.repo, 'src/page.js'), body);
}

const recordedCommands = (ctx, runId, file = 'verification.json') =>
  JSON.parse(fs.readFileSync(path.join(runDir(ctx, runId), file), 'utf8')).commands.map((record) => record.command);

test('verify without --cmd also runs each AC\'s own verify command, so one call proves the ACs', () => {
  const ctx = setupRepo();
  const runId = frozenRun(ctx);
  makeChange(ctx);
  ok(ctx.cli('gate', 'maker', '--from-git', '--run', runId), 'gate maker');
  ok(ctx.cli('verify', '--run', runId, '--json'), 'verify');
  assert.ok(recordedCommands(ctx, runId).some((command) => command.includes('42')), recordedCommands(ctx, runId).join(', '));
  assert.strictEqual(readState(ctx, runId).state, 'VERIFIED');
});

test('the verification gate refuses an AC whose command never ran (AC_NOT_PROVEN) and verify --cmd can still add it', () => {
  const ctx = setupRepo();
  const runId = frozenRun(ctx);
  makeChange(ctx);
  ok(ctx.cli('gate', 'maker', '--from-git', '--run', runId), 'gate maker');
  const refused = ctx.cli('verify', '--run', runId, '--cmd', 'node --version', '--json');
  assert.notStrictEqual(refused.status, 0);
  assert.match(refused.stdout + refused.stderr, /AC_NOT_PROVEN/);
  assert.match(refused.stdout + refused.stderr, /verify --run .* --cmd/);
  assert.strictEqual(readState(ctx, runId).state, 'MAKER_COMPLETE', 'evidence is still open, nothing was gated');
  ok(ctx.cli('verify', '--run', runId, '--cmd', AC_COMMAND, '--json'), 'verify the AC command');
  const state = readState(ctx, runId);
  assert.strictEqual(state.state, 'VERIFIED');
  assert.strictEqual(state.iteration, 1);
});

test('after the verification gate, verify --cmd <AC command> records ac-proof.json without a reopen; other commands stay refused', () => {
  const ctx = setupRepo();
  const runId = frozenRun(ctx);
  makeChange(ctx);
  ok(ctx.cli('gate', 'maker', '--from-git', '--run', runId), 'gate maker');
  ok(ctx.cli('verify', '--run', runId, '--json'), 'verify');
  // A Run gated before AC commands joined the plan: its bundle lacks the AC proof.
  const dir = runDir(ctx, runId);
  const bundlePath = path.join(dir, 'verification.json');
  const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
  bundle.commands = bundle.commands.filter((record) => !record.command.includes('42'));
  fs.writeFileSync(bundlePath, `${JSON.stringify(bundle, null, 2)}\n`);
  const state = readState(ctx, runId);
  state.artifacts.verification.sha256 = crypto.createHash('sha256').update(fs.readFileSync(bundlePath)).digest('hex');
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state, null, 2));
  const { runAcStatuses } = require('../lib/ac-status.js');
  const goal = JSON.parse(fs.readFileSync(path.join(dir, 'goal-contract.json'), 'utf8'));
  assert.strictEqual(runAcStatuses(ctx.repo, readState(ctx, runId), goal)[0].status, 'pending');

  const other = ctx.cli('verify', '--run', runId, '--cmd', 'node --version', '--json');
  assert.notStrictEqual(other.status, 0);
  assert.match(other.stdout + other.stderr, /VERIFICATION_ALREADY_GATED/);

  const proof = ok(ctx.cli('verify', '--run', runId, '--cmd', AC_COMMAND, '--json'), 'AC proof after the gate');
  assert.strictEqual(JSON.parse(proof.stdout).acProof.path.endsWith('ac-proof.json'), true);
  assert.ok(recordedCommands(ctx, runId, 'ac-proof.json').some((command) => command.includes('42')));
  assert.strictEqual(runAcStatuses(ctx.repo, readState(ctx, runId), goal)[0].status, 'proven');
  const after = readState(ctx, runId);
  assert.strictEqual(after.state, 'VERIFIED');
  assert.strictEqual(after.iteration, 1);
  assert.strictEqual(after.artifacts.verification.sha256, state.artifacts.verification.sha256, 'gated evidence untouched');
});

test('gate maker --from-git re-captures the diff before the verification gate without a new iteration', () => {
  const ctx = setupRepo();
  const runId = frozenRun(ctx);
  makeChange(ctx, 'module.exports = (items, page = 1) => items.slice((page - 1) * 10, page * 10); // TODO paginate\n');
  ok(ctx.cli('gate', 'maker', '--from-git', '--run', runId), 'gate maker');
  const first = readState(ctx, runId).artifacts.diff.sha256;
  const failed = ctx.cli('verify', '--run', runId, '--cmd', 'node --no-such-flag', '--json');
  assert.ok(fs.existsSync(path.join(runDir(ctx, runId), 'verification.json')), 'the failed run is on record');
  assert.notStrictEqual(failed.status, 0);
  makeChange(ctx);
  ok(ctx.cli('gate', 'maker', '--from-git', '--run', runId), 're-capture');
  const state = readState(ctx, runId);
  assert.strictEqual(state.state, 'MAKER_COMPLETE');
  assert.strictEqual(state.iteration, 1);
  assert.notStrictEqual(state.artifacts.diff.sha256, first);
  assert.ok(state.history.some((entry) => entry.gate === 'maker' && entry.recapture === true));
  assert.ok(!fs.existsSync(path.join(runDir(ctx, runId), 'verification.json')), 'ungated evidence of the old diff is set aside');
  assert.ok(fs.readdirSync(path.join(runDir(ctx, runId), 'superseded')).length > 0);
  ok(ctx.cli('verify', '--run', runId, '--json'), 'verify the new diff');
  const refused = ctx.cli('gate', 'maker', '--from-git', '--run', runId, '--json');
  assert.notStrictEqual(refused.status, 0, 'after the verification gate a new diff still needs run --reopen');
  assert.match(refused.stdout + refused.stderr, /reopen/);
});

test('ac-proof.json counts only while it is bound to the gated diff', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-acproof-unit-'));
  const dir = path.join(root, '.ai-engineering-loop/runs/run-1');
  fs.mkdirSync(dir, { recursive: true });
  const record = { command: AC_COMMAND, exitCode: 0, timeoutStatus: 'COMPLETED' };
  fs.writeFileSync(path.join(dir, 'ac-proof.json'), JSON.stringify({ runId: 'run-1', diffHash: 'old', commands: [record] }));
  const { recordedCommands } = require('../lib/ac-status.js');
  assert.deepStrictEqual(recordedCommands(root, 'run-1', { diffHash: 'new' }), []);
  assert.deepStrictEqual(recordedCommands(root, 'run-1'), []);
  assert.strictEqual(recordedCommands(root, 'run-1', { diffHash: 'old' }).length, 1);
});
