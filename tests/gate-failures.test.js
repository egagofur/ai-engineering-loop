'use strict';

// R-01: failed gates leave a countable trail per host and model.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { ruleKey, detectAgent, readGateFailures, recordGateFailure, summarizeGateFailures } = require('../lib/gate-failures.js');
const { computeStats, formatStats } = require('../lib/stats.js');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-gatefail-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"p","scripts":{"test":"node -e 0"}}\n');
  execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: root });
  return root;
}

function cli(root, args, env = {}) {
  const home = path.join(root, '.home');
  fs.mkdirSync(home, { recursive: true });
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_NO_SETUP_HINT: '1', AEL_NO_AUTO_UPDATE: '1', CLAUDECODE: '', ...env }
  });
}

test('ruleKey drops ids, paths, quotes and counts so one failure has one key', () => {
  const a = ruleKey('goal', 'Goal Contract for run 20260101T000000Z-abc is not frozen. FIX: run `goal freeze --run 20260101T000000Z-abc`');
  const b = ruleKey('goal', 'Goal Contract for run 20261201T101010Z-def is not frozen. FIX: run `goal freeze --run x`');
  assert.strictEqual(a, b);
  assert.strictEqual(a, 'goal:goal-contract-for-run-is-not-frozen');
  assert.strictEqual(ruleKey('maker', '.ai-engineering-loop/runs/x/diff.patch is empty (3 files)'), 'maker:is-empty');
  assert.strictEqual(ruleKey('judge', ''), 'judge:unknown');
});

test('detectAgent prefers AEL_HOST/AEL_MODEL, then known host env vars', () => {
  assert.deepStrictEqual(detectAgent({ AEL_HOST: 'agy', AEL_MODEL: 'gemini-4-hydrogen-medium' }), { host: 'agy', model: 'gemini-4-hydrogen-medium' });
  assert.deepStrictEqual(detectAgent({ CLAUDECODE: '1' }), { host: 'claude', model: null });
  assert.deepStrictEqual(detectAgent({}), { host: 'unknown', model: null });
});

test('recordGateFailure numbers attempts per gate and stores no message text', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-gatefail-unit-'));
  const runId = '20260101T000000Z-a';
  fs.mkdirSync(path.join(root, '.ai-engineering-loop', 'runs', runId), { recursive: true });
  const err = Object.assign(new Error('Secret path /home/me/.env is in diff.patch'), { code: 'GATE_FAILED' });
  recordGateFailure(root, runId, { gate: 'maker', err, env: { AEL_HOST: 'claude' } });
  recordGateFailure(root, runId, { gate: 'maker', err, env: { AEL_HOST: 'claude' } });
  recordGateFailure(root, runId, { gate: 'goal', err, env: { AEL_HOST: 'claude' } });
  const rows = readGateFailures(root, runId);
  assert.deepStrictEqual(rows.map((row) => [row.gate, row.attempt]), [['maker', 1], ['maker', 2], ['goal', 1]]);
  const raw = fs.readFileSync(path.join(root, '.ai-engineering-loop', 'runs', runId, 'gate-failures.jsonl'), 'utf8');
  assert.ok(!raw.includes('/home/me'), raw);
  assert.ok(!raw.includes('.env'), raw);
  assert.strictEqual(recordGateFailure(root, 'missing-run', { gate: 'maker', err }), null);
});

test('summarizeGateFailures ranks rules overall and per host+model', () => {
  const summary = summarizeGateFailures([
    [{ rule: 'maker:is-empty', host: 'agy', model: 'm1' }, { rule: 'maker:is-empty', host: 'agy', model: 'm1' }],
    [{ rule: 'goal:not-frozen', host: 'claude', model: null }]
  ]);
  assert.strictEqual(summary.total, 3);
  assert.deepStrictEqual(summary.top[0], { rule: 'maker:is-empty', count: 2 });
  assert.strictEqual(summary.agents['agy/m1'].total, 2);
  assert.strictEqual(summary.agents.claude.total, 1);
});

test('a failing gate through the CLI writes one line; stats reports it', () => {
  const root = repo();
  assert.strictEqual(cli(root, ['init']).status, 0);
  const started = cli(root, ['run', '--json', 'Add CSV export']);
  assert.strictEqual(started.status, 0, started.stdout + started.stderr);
  const runId = JSON.parse(started.stdout.slice(started.stdout.search(/^\{/m))).runId;
  assert.deepStrictEqual(readGateFailures(root, runId), []);
  const env = { AEL_HOST: 'agy', AEL_MODEL: 'gemini-4-hydrogen-medium' };
  const first = cli(root, ['gate', 'maker', '--run', runId, '--json'], env);
  assert.notStrictEqual(first.status, 0);
  cli(root, ['gate', 'maker', '--run', runId, '--json'], env);
  const rows = readGateFailures(root, runId);
  assert.strictEqual(rows.length, 2);
  assert.deepStrictEqual(rows.map((row) => row.attempt), [1, 2]);
  assert.strictEqual(rows[0].host, 'agy');
  assert.strictEqual(rows[0].model, 'gemini-4-hydrogen-medium');
  assert.match(rows[0].rule, /^maker:/);
  const stats = computeStats(root);
  assert.strictEqual(stats.gateFailures.total, 2);
  assert.strictEqual(stats.gateFailures.agents['agy/gemini-4-hydrogen-medium'].total, 2);
  assert.match(formatStats(stats), /Gate failures: 2/);
});

test('bench has an Antigravity CLI command and passes the agent under test to gate-failure rows', () => {
  const { getHost } = require('../lib/hosts/registry.js');
  const { buildBenchCommand } = require('../lib/bench-targets.js');
  const host = getHost('antigravity-cli');
  const command = buildBenchCommand(host, { model: 'gemini-4-hydrogen-medium', prompt: 'do it', bin: '/x/agy' });
  assert.deepStrictEqual(command.args, ['--print', 'do it', '--output-format', 'json', '--dangerously-skip-permissions', '--model', 'gemini-4-hydrogen-medium']);
  assert.strictEqual(command.input, null);
  const bench = fs.readFileSync(path.join(__dirname, '..', 'lib', 'bench.js'), 'utf8');
  assert.match(bench, /AEL_HOST: host\.id/);
  assert.match(bench, /AEL_MODEL: String\(model\)/);
});

test('DA-06: attempts count in a row and reset once the Run moves on', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-gatefail-reset-'));
  const runId = '20260101T000000Z-a';
  const dir = path.join(root, '.ai-engineering-loop', 'runs', runId);
  fs.mkdirSync(dir, { recursive: true });
  const err = Object.assign(new Error('x'), { code: 'GATE_FAILED' });
  const at = (minutes) => new Date(Date.parse('2026-01-01T00:00:00Z') + minutes * 60000);
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ history: [{ to: 'STARTED', at: at(0).toISOString() }] }));
  recordGateFailure(root, runId, { gate: 'maker', err, now: at(1) });
  recordGateFailure(root, runId, { gate: 'maker', err, now: at(2) });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ history: [{ to: 'STARTED', at: at(0).toISOString() }, { to: 'GOAL_FROZEN', at: at(3).toISOString() }] }));
  const row = recordGateFailure(root, runId, { gate: 'maker', err, now: at(4) });
  assert.strictEqual(row.attempt, 1);
});
