'use strict';

// G-02 / G-03: repo-derived questions every Goal draft must answer.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { buildProbe, probeAnswerProblems, unknownQuestions, ROW_CAPS } = require('../lib/goal-probe.js');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');

function fixtureRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-probe-'));
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  };
  write('package.json', '{"name":"p","scripts":{"test":"node -e 0"}}\n');
  write('src/orders/export.js', "module.exports = (orders) => orders.map((o) => o.id).join(',');\n");
  write('src/orders/report.js', "const exportOrders = require('./export.js');\nmodule.exports = (o) => exportOrders(o);\n");
  write('src/orders/permissions.js', 'exports.canExport = (user) => Boolean(user.exporter);\n');
  write('test/orders/export.test.js', "require('../../src/orders/export.js');\n");
  const git = (...args) => execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', ...args], { cwd: repo });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');
  fs.appendFileSync(path.join(repo, 'src/orders/export.js'), '// tweak\n');
  git('commit', '-qam', 'fix: export dropped the last order');
  return repo;
}

test('probe rows come from callers, nearby rules, git fixes and tests; caps hold by tier', () => {
  const repo = fixtureRepo();
  const run = { runId: 'R1', task: 'Add CSV columns to the orders export', tier: { current: 'T2' } };
  const probe = buildProbe(repo, run);
  const kinds = new Set(probe.rows.map((row) => row.kind));
  assert.ok(probe.focus.includes('src/orders/export.js'), JSON.stringify(probe.focus));
  assert.ok(kinds.has('caller'), JSON.stringify(probe.rows));
  assert.ok(probe.rows.some((row) => row.kind === 'caller' && row.paths[0] === 'src/orders/report.js'));
  assert.ok(probe.rows.some((row) => row.kind === 'guard' && row.paths[0] === 'src/orders/permissions.js'));
  assert.ok(probe.rows.some((row) => row.kind === 'history' && /export dropped the last order/.test(row.summary)));
  assert.ok(kinds.has('test'));
  assert.deepStrictEqual(probe.rows.map((row) => row.id), probe.rows.map((_, index) => `P-${index + 1}`));
  for (const row of probe.rows) assert.ok(row.question.length > 10 && !row.question.includes('\n'));
  assert.strictEqual(buildProbe(repo, { ...run, tier: { current: 'T0' } }).rows.length, 0);
  assert.ok(buildProbe(repo, { ...run, tier: { current: 'T1' } }).rows.length <= ROW_CAPS.T1);
});

test('probe stores paths and one-line summaries only, never file contents', () => {
  const repo = fixtureRepo();
  const probe = buildProbe(repo, { runId: 'R1', task: 'orders export', tier: { current: 'T1' } });
  const text = JSON.stringify(probe);
  assert.ok(!text.includes('canExport = (user)'), 'no source excerpt');
  assert.ok(!text.includes('orders.map('), 'no source excerpt');
});

test('probeAnswerProblems: missing, dangling and empty answers fail; complete answers pass', () => {
  const probe = { rows: [{ id: 'P-1', kind: 'caller', summary: 'a' }, { id: 'P-2', kind: 'guard', summary: 'b' }, { id: 'P-3', kind: 'test', summary: 'c' }] };
  const acs = [{ id: 'AC-1' }];
  assert.strictEqual(probeAnswerProblems(probe, { acceptanceCriteria: acs }).length, 3);
  const dangling = probeAnswerProblems(probe, { acceptanceCriteria: acs, probeAnswers: { 'P-1': { kind: 'ac', ac: 'AC-9' }, 'P-2': { kind: 'out_of_scope' }, 'P-3': { kind: 'unknown' } } });
  assert.strictEqual(dangling.length, 3);
  assert.match(dangling[0], /AC-9/);
  const answers = { 'P-1': { kind: 'ac', ac: 'AC-1' }, 'P-2': { kind: 'out_of_scope', reason: 'read-only rule' }, 'P-3': { kind: 'unknown', question: 'Keep the old column order?' } };
  assert.deepStrictEqual(probeAnswerProblems(probe, { acceptanceCriteria: acs, probeAnswers: answers }), []);
  assert.deepStrictEqual(unknownQuestions(probe, { probeAnswers: answers }), [{ id: 'P-3', question: 'Keep the old column order?' }]);
  assert.deepStrictEqual(probeAnswerProblems(null, {}), []);
});

test('CLI: goal probe writes probe.json and goal draft refuses unanswered rows with { why, fix }', () => {
  const repo = fixtureRepo();
  const home = path.join(repo, '.home');
  fs.mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_NO_AUTO_UPDATE: '1', AEL_NO_SETUP_HINT: '1' };
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  assert.strictEqual(cli('init').status, 0);
  const started = cli('run', '--json', '--tier', 'T2', '--tier-reason', 'test', 'Add CSV columns to the orders export');
  const runId = JSON.parse(started.stdout.slice(started.stdout.search(/^\{/m))).runId;
  const probed = JSON.parse(cli('goal', 'probe', '--run', runId, '--json').stdout);
  assert.ok(probed.probe.rows.length > 0);
  assert.ok(fs.existsSync(path.join(repo, '.ai-engineering-loop', 'runs', runId, 'probe.json')));
  const goal = {
    objective: 'Export orders as CSV with extra columns',
    restatement: { problem: 'Orders export lacks columns', doneWhen: 'CSV has id and total', failIf: 'columns missing', unknowns: 'none' },
    acceptanceCriteria: [{ id: 'AC-1', statement: 'CSV has id and total columns', evidenceRequired: 'unit test', failureCases: ['missing total'], verify: { command: 'node --version' } }]
  };
  fs.mkdirSync(path.join(repo, '.ai-engineering-loop', 'drafts'), { recursive: true });
  const file = path.join('.ai-engineering-loop', 'drafts', 'goal.json');
  fs.writeFileSync(path.join(repo, file), JSON.stringify(goal));
  const refused = cli('goal', 'draft', '--json', '--run', runId, '--file', file, '--revision', '0');
  assert.notStrictEqual(refused.status, 0);
  const body = JSON.parse(refused.stdout);
  assert.strictEqual(body.code, 'PROBE_UNANSWERED');
  assert.ok(body.why && body.fix && body.details.length === probed.probe.rows.length);
  goal.probeAnswers = Object.fromEntries(probed.probe.rows.map((row) => [row.id, { kind: 'out_of_scope', reason: 'not touched' }]));
  fs.writeFileSync(path.join(repo, file), JSON.stringify(goal));
  const saved = cli('goal', 'draft', '--json', '--run', runId, '--file', file, '--revision', '0');
  assert.strictEqual(saved.status, 0, saved.stdout + saved.stderr);
});
