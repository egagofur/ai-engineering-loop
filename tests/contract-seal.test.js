'use strict';

// Run contract seal: the files that judge a change (verification.md,
// rules.json, workflow.md, runtime-policy.json, proof rows) are sealed at
// goal freeze and checked at every later gate (CONTRACT_CHANGED).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');
const seal = require('../lib/contract-seal.js');
const TEST_CMD = 'node --test test/add.test.js';

function setupRepo() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-seal-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-seal-'));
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
  fs.writeFileSync(path.join(repo, 'src/add.js'), 'module.exports = (a, b) => a - b;\n');
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"demo","scripts":{"test":"node --version"}}\n');
  commit('init');
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  assert.strictEqual(cli('init').status, 0);
  commit('ctx');
  return { repo, cli, commit, git, env };
}

function ok(result, label) {
  assert.strictEqual(result.status, 0, `${label}: ${result.stdout}\n${result.stderr}`);
  return result;
}

const readState = (runDir) => JSON.parse(fs.readFileSync(path.join(runDir, 'state.json'), 'utf8'));

function startRun({ repo, cli }) {
  const run = JSON.parse(ok(cli('run', '--json', 'Fix add so it adds'), 'run').stdout);
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'goal-draft.json'), JSON.stringify({
    schemaVersion: 1,
    runId: run.runId,
    objective: 'add() returns the sum',
    restatement: { problem: 'add subtracts.', doneWhen: 'add(2, 3) is 5.', failIf: 'add(2, 3) is not 5.', unknowns: 'None.' },
    acceptanceCriteria: [{ id: 'AC-1', statement: 'add(2, 3) returns 5', evidenceRequired: `${TEST_CMD} exit 0`, failureCases: ['add(2, 3) returns -1'], verify: { command: TEST_CMD } }]
  }));
  ok(cli('goal', 'draft', '--json', '--run', run.runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', '0'), 'goal draft');
  ok(cli('goal', 'freeze', '--json', '--latest', '--run', run.runId, '--by', 'human'), 'goal freeze');
  return { runId: run.runId, runDir: path.join(repo, '.ai-engineering-loop/runs', run.runId) };
}

function makeChange({ repo, cli }, runId) {
  fs.writeFileSync(path.join(repo, 'src/add.js'), 'module.exports = (a, b) => a + b;\n');
  fs.writeFileSync(path.join(repo, 'test/add.test.js'), "const test = require('node:test');\nconst assert = require('node:assert');\nconst add = require('../src/add.js');\ntest('adds', () => { assert.strictEqual(add(2, 3), 5); });\n");
  ok(cli('gate', 'maker', '--from-git', '--run', runId), 'gate maker');
}

// `verify` records the commands and runs `gate verification` itself.
const verify = ({ cli }, runId, ...extra) => cli('verify', '--run', runId, '--cmd', TEST_CMD, ...extra, '--json');

const verificationFile = (repo) => path.join(repo, '.ai-engineering-loop/verification.md');

test('captureSeal hashes the contract files and contractChanges names each change', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-seal-unit-'));
  fs.mkdirSync(path.join(root, '.ai-engineering-loop'));
  fs.writeFileSync(path.join(root, '.ai-engineering-loop/verification.md'), 'test: npm test\n');
  fs.writeFileSync(path.join(root, '.ai-engineering-loop/rules.json'), '{"schemaVersion":1,"rules":[]}\n');
  fs.writeFileSync(path.join(root, '.ai-engineering-loop/proofs.json'), JSON.stringify({ schemaVersion: 1, rows: [{ id: 'r1:AC-1' }, { id: 'r1:AC-2' }], retired: [] }));
  const sealed = seal.captureSeal(root);
  assert.deepStrictEqual(Object.keys(sealed.files).sort(), [...seal.CONTRACT_FILES].sort());
  assert.strictEqual(sealed.files['.ai-engineering-loop/workflow.md'], null, 'a missing file is sealed as null');
  assert.deepStrictEqual(sealed.proofRows, ['r1:AC-1', 'r1:AC-2']);
  assert.deepStrictEqual(seal.contractChanges(root, sealed), { sealed: true, files: [], proofRows: [] });

  fs.writeFileSync(path.join(root, '.ai-engineering-loop/verification.md'), 'test: true\n');
  fs.rmSync(path.join(root, '.ai-engineering-loop/rules.json'));
  fs.writeFileSync(path.join(root, '.ai-engineering-loop/workflow.md'), '# new\n');
  fs.writeFileSync(path.join(root, '.ai-engineering-loop/proofs.json'), JSON.stringify({ schemaVersion: 1, rows: [], retired: [{ id: 'r1:AC-2', reason: 'gone' }] }));
  const changes = seal.contractChanges(root, sealed);
  const byPath = Object.fromEntries(changes.files.map((item) => [item.path, item.change]));
  assert.deepStrictEqual(byPath, {
    '.ai-engineering-loop/verification.md': 'changed',
    '.ai-engineering-loop/rules.json': 'deleted',
    '.ai-engineering-loop/workflow.md': 'created'
  });
  assert.deepStrictEqual(changes.proofRows, ['r1:AC-1'], 'a retired row is not a change; a silently removed one is');
  assert.strictEqual(seal.contractChanges(root, undefined).sealed, false, 'legacy Run without a seal');
});

test('runtime-policy kill switch toggles are not contract changes, other policy edits are', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-seal-policy-'));
  fs.mkdirSync(path.join(root, '.ai-engineering-loop'));
  const file = path.join(root, '.ai-engineering-loop/runtime-policy.json');
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, reviewProfile: 'full', killSwitch: false }));
  const sealed = seal.captureSeal(root);
  fs.writeFileSync(file, JSON.stringify({ killSwitch: true, reviewProfile: 'full', schemaVersion: 1 }, null, 2));
  assert.deepStrictEqual(seal.contractChanges(root, sealed).files, []);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, reviewProfile: 'lean', killSwitch: true }));
  assert.deepStrictEqual(seal.contractChanges(root, sealed).files.map((item) => item.path), ['.ai-engineering-loop/runtime-policy.json']);
});

test('goal freeze writes the seal and an untouched contract passes every gate', () => {
  const ctx = setupRepo();
  const { runId, runDir } = startRun(ctx);
  const state = readState(runDir);
  assert.ok(state.contractSeal, 'seal written at freeze');
  assert.ok(state.contractSeal.files['.ai-engineering-loop/verification.md'], 'verification.md hashed');
  makeChange(ctx, runId);
  ok(verify(ctx, runId), 'verify');
  const status = JSON.parse(ok(ctx.cli('contract', 'status', '--run', runId, '--json'), 'contract status').stdout);
  assert.strictEqual(status.status, 'sealed');
});

test('editing verification.md after freeze is refused at gate verification (CONTRACT_CHANGED)', () => {
  const ctx = setupRepo();
  const { runId } = startRun(ctx);
  makeChange(ctx, runId);
  fs.appendFileSync(verificationFile(ctx.repo), '\n- **test_unit**: true\n');
  const gate = verify(ctx, runId);
  assert.notStrictEqual(gate.status, 0);
  const out = gate.stdout + gate.stderr;
  assert.match(out, /CONTRACT_CHANGED/);
  assert.match(out, /verification\.md: changed since the Goal was frozen/);
  assert.match(out, /contract reseal --run/);
  const status = ctx.cli('contract', 'status', '--run', runId, '--json');
  assert.strictEqual(status.status, 1, 'status exits 1 when changed');
  assert.strictEqual(JSON.parse(status.stdout).status, 'changed');
});

test('deleting a promoted rule after freeze is refused at gate judge too', () => {
  const ctx = setupRepo();
  const rules = path.join(ctx.repo, '.ai-engineering-loop/rules.json');
  fs.writeFileSync(rules, JSON.stringify({ schemaVersion: 1, rules: [{ id: 'R-1', check: 'node --version', why: 'w' }] }));
  const { runId, runDir } = startRun(ctx);
  makeChange(ctx, runId);
  ok(verify(ctx, runId, '--cmd', 'node --version'), 'verify');
  fs.writeFileSync(path.join(ctx.repo, '.ai-engineering-loop/tasks/claimed-vs-reality.md'),
    `| AC | Claimed | Reality from command log |\n|---|---|---|\n| AC-1 | adds | ${TEST_CMD} exit 0 |\n`);
  const diffHash = readState(runDir).artifacts.diff.sha256;
  fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify({ schemaVersion: 1, runId, diffHash, findings: [] }));
  ok(ctx.cli('gate', 'review', '--run', runId), 'gate review');
  fs.writeFileSync(rules, JSON.stringify({ schemaVersion: 1, rules: [] }));
  const judge = ctx.cli('gate', 'judge', '--run', runId);
  assert.notStrictEqual(judge.status, 0);
  assert.match(judge.stdout + judge.stderr, /CONTRACT_CHANGED[\s\S]*rules\.json: changed/);
});

test('a human reseal accepts the change; an agent name is refused', () => {
  const ctx = setupRepo();
  const { runId, runDir } = startRun(ctx);
  makeChange(ctx, runId);
  fs.appendFileSync(verificationFile(ctx.repo), '\n- **lint**: node --version\n');
  const noReason = ctx.cli('contract', 'reseal', '--run', runId, '--by', 'Ega', '--json');
  assert.notStrictEqual(noReason.status, 0, 'reason required');
  const agent = ctx.cli('contract', 'reseal', '--run', runId, '--by', 'claude', '--reason', 'added lint', '--json');
  assert.notStrictEqual(agent.status, 0, 'an agent cannot reseal');
  assert.match(agent.stdout, /GOAL_FREEZE_NOT_HUMAN/);
  const human = JSON.parse(ok(ctx.cli('contract', 'reseal', '--run', runId, '--by', 'Ega Gofur', '--reason', 'added a lint step', '--json'), 'reseal').stdout);
  assert.strictEqual(human.resealedBy, 'Ega Gofur');
  assert.ok(human.changed.some((line) => line.includes('verification.md')));
  const entry = readState(runDir).history.at(-1);
  assert.strictEqual(entry.gate, 'contract-reseal');
  assert.strictEqual(entry.reason, 'added a lint step');
  assert.ok(entry.previousSeal, 'previous seal kept in history');
  ok(verify(ctx, runId), 'verify after reseal');
});

test('a Run without a seal (frozen before seals existed) is not refused', () => {
  const ctx = setupRepo();
  const { runId, runDir } = startRun(ctx);
  const state = readState(runDir);
  delete state.contractSeal;
  fs.writeFileSync(path.join(runDir, 'state.json'), JSON.stringify(state, null, 2));
  makeChange(ctx, runId);
  fs.appendFileSync(verificationFile(ctx.repo), '\n');
  ok(verify(ctx, runId), 'legacy Run passes');
  assert.strictEqual(JSON.parse(ok(ctx.cli('contract', 'status', '--run', runId, '--json'), 'status').stdout).status, 'unsealed');
});
