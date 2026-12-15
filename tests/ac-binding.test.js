'use strict';

// #215: with `ac_binding` on (ael init writes T1), every AC at that tier needs
// something that proves it: a check, a rubric or a written waiver. An unbound
// AC used to pass AC_NOT_PROVEN at T1 because nothing was asked of it.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const binding = require('../lib/ac-binding.js');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');

function setupRepo() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-binding-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-binding-'));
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
  return { repo, cli, commit };
}

function ok(result, label) {
  assert.strictEqual(result.status, 0, `${label}: ${result.stdout}\n${result.stderr}`);
  return result;
}

const vmdPath = (repo) => path.join(repo, '.ai-engineering-loop/verification.md');
function setBinding({ repo }, value) {
  fs.writeFileSync(vmdPath(repo), fs.readFileSync(vmdPath(repo), 'utf8').replace(/- \*\*ac_binding\*\*: \S+/, `- **ac_binding**: ${value}`));
}

function newRun({ cli }, tier = 'T1') {
  return JSON.parse(ok(cli('run', '--json', '--new', '--tier', tier, '--tier-reason', 'test', 'Return the second page of results'), 'run').stdout).runId;
}

function draft({ repo, cli }, runId, ac = {}, revision = 0) {
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'goal-draft.json'), JSON.stringify({
    schemaVersion: 1,
    runId,
    objective: 'Paginate the list',
    restatement: { problem: 'The list has no pages.', doneWhen: 'Page 2 shows items 11-20.', failIf: 'Page 2 repeats page 1.', unknowns: 'None.' },
    acceptanceCriteria: [{ id: 'AC-1', statement: 'page 2 returns items 11-20', evidenceRequired: 'node --version exit 0', failureCases: ['page 2 repeats page 1'], ...ac }]
  }));
  return cli('goal', 'draft', '--json', '--run', runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', String(revision));
}

const freeze = ({ cli }, runId) => cli('goal', 'freeze', '--json', '--latest', '--run', runId, '--by', 'human');
const readState = ({ repo }, runId) => JSON.parse(fs.readFileSync(path.join(repo, '.ai-engineering-loop/runs', runId, 'state.json'), 'utf8'));

test('unboundCriteria accepts a check, a rubric or a written waiver, and nothing else', () => {
  const goal = (acs) => ({ acceptanceCriteria: acs.map((extra, index) => ({ id: `AC-${index + 1}`, ...extra })) });
  assert.deepStrictEqual(binding.unboundCriteria(goal([
    { verify: { command: 'npm test' } },
    { verify: { key: 'test_unit' } },
    { verify: { layer: 'L3' } },
    { rubric: [{ criterion: 'contrast', pass: '>= 4.5:1' }] },
    { verify: { waiveBinding: 'copy text only' } },
    { verify: { command: 'npm test', waiveFailOnce: 'refactor' } },
    { verify: { waiveFailOnce: 'no failing check is possible' } },
    {},
    { verify: { waiveBinding: '   ' } },
    { rubric: [] },
    { verify: { command: '  ' } }
  ])), ['AC-8', 'AC-9', 'AC-10', 'AC-11']);
});

test('ael init writes ac_binding: T1; a project without the key is unchanged', () => {
  const ctx = setupRepo();
  assert.match(fs.readFileSync(vmdPath(ctx.repo), 'utf8'), /- \*\*ac_binding\*\*: T1/);
  assert.strictEqual(binding.acBindingTier(ctx.repo), 'T1');
  fs.writeFileSync(vmdPath(ctx.repo), fs.readFileSync(vmdPath(ctx.repo), 'utf8').replace(/- \*\*ac_binding\*\*: T1\n/, ''));
  assert.strictEqual(binding.acBindingTier(ctx.repo), null);
  const runId = newRun(ctx);
  ok(draft(ctx, runId), 'unbound AC drafts when the key is absent');
});

test('T1 goal draft refuses an unbound AC (GOAL_AC_UNBOUND); a bound or waived AC drafts', () => {
  const ctx = setupRepo();
  const runId = newRun(ctx);
  const refused = draft(ctx, runId);
  assert.notStrictEqual(refused.status, 0);
  const body = JSON.parse(refused.stdout);
  assert.strictEqual(body.code, 'GOAL_AC_UNBOUND');
  assert.deepStrictEqual(body.details, ['AC-1']);
  assert.ok(body.why && /verify\.command/.test(body.fix) && /waiveBinding/.test(body.fix), body.fix);
  assert.notStrictEqual(draft(ctx, runId, { verify: { waiveBinding: '  ' } }).status, 0, 'a blank waiver is no waiver');
  ok(draft(ctx, runId, { verify: { waiveBinding: 'wording change, checked by eye in review' } }), 'waived AC drafts');
  ok(draft(ctx, runId, { verify: { command: 'node --version' } }, 1), 'bound AC drafts');
});

test('T0 Runs and ac_binding: off are not affected', () => {
  const ctx = setupRepo();
  ok(draft(ctx, newRun(ctx, 'T0')), 'T0 draft');
  setBinding(ctx, 'off');
  ok(draft(ctx, newRun(ctx, 'T1')), 'off draft');
  setBinding(ctx, 'T0');
  assert.notStrictEqual(draft(ctx, newRun(ctx, 'T0')).status, 0, 'T0 widens the rule to T0 Runs');
});

test('freeze records the rule and refuses when verification.md was tightened after the draft', () => {
  const ctx = setupRepo();
  const bound = newRun(ctx);
  ok(draft(ctx, bound, { verify: { command: 'node --version' } }), 'draft');
  ok(freeze(ctx, bound), 'freeze');
  assert.deepStrictEqual(readState(ctx, bound).acBinding, { tier: 'T1', required: true });

  setBinding(ctx, 'off');
  const loose = newRun(ctx);
  ok(draft(ctx, loose), 'draft while off');
  setBinding(ctx, 'T1');
  const refused = freeze(ctx, loose);
  assert.notStrictEqual(refused.status, 0);
  assert.match(refused.stdout + refused.stderr, /GOAL_AC_UNBOUND/);
});

function toJudge(ctx, runId) {
  fs.writeFileSync(path.join(ctx.repo, 'src/page.js'), 'module.exports = (items, page = 1) => items.slice((page - 1) * 10, page * 10);\n');
  ok(ctx.cli('gate', 'maker', '--from-git', '--run', runId), 'gate maker');
  ok(ctx.cli('verify', '--run', runId, '--cmd', 'node --version', '--json'), 'verify');
  fs.writeFileSync(path.join(ctx.repo, '.ai-engineering-loop/tasks/claimed-vs-reality.md'),
    '| AC | Claimed | Reality from command log |\n|---|---|---|\n| AC-1 | pages | node --version exit 0 |\n');
  const runDir = path.join(ctx.repo, '.ai-engineering-loop/runs', runId);
  const diffHash = readState(ctx, runId).artifacts.diff.sha256;
  fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify({ schemaVersion: 1, runId, diffHash, findings: [] }));
  ok(ctx.cli('gate', 'review', '--run', runId), 'gate review');
  return ctx.cli('gate', 'judge', '--run', runId, '--json');
}

test('Judge refuses PASS with AC_UNBOUND when the rule applied at freeze', () => {
  const ctx = setupRepo();
  setBinding(ctx, 'off');
  ctx.commit('off');
  const runId = newRun(ctx);
  ok(draft(ctx, runId), 'draft');
  ok(freeze(ctx, runId), 'freeze');
  // A Goal that reached the freeze some other way (e.g. a workflow node)
  // while the rule applied: the gate is the backstop.
  const file = path.join(ctx.repo, '.ai-engineering-loop/runs', runId, 'state.json');
  fs.writeFileSync(file, JSON.stringify({ ...readState(ctx, runId), acBinding: { tier: 'T1', required: true } }));
  const judge = toJudge(ctx, runId);
  assert.notStrictEqual(judge.status, 0);
  const body = JSON.parse(judge.stdout);
  assert.match(body.error, /AC_UNBOUND/);
  assert.ok(body.details[0].startsWith('AC-1'));
  assert.ok(body.why && /run --new/.test(body.fix), body.fix);
});

test('a Run frozen without the rule still reaches Judge PASS with an unbound AC', () => {
  const ctx = setupRepo();
  setBinding(ctx, 'off');
  ctx.commit('off');
  const runId = newRun(ctx);
  ok(draft(ctx, runId), 'draft');
  ok(freeze(ctx, runId), 'freeze');
  assert.deepStrictEqual(readState(ctx, runId).acBinding, { tier: 'off', required: false });
  ok(toJudge(ctx, runId), 'gate judge');
});
