'use strict';

// C3 (#218): human corrections inside a Run become a log, delivery runs
// `learn`, repeated corrections become a proposal and a draft eval case.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const corrections = require('../lib/corrections.js');
const { validateCase } = require('../lib/evaluation.js');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');
const TEST_CMD = 'node --test test/split.test.js';
const SPLIT_GOOD = 'module.exports = (cents, people) => {\n  const base = Math.floor(cents / people);\n  const rest = cents - base * people;\n  return Array.from({ length: people }, (_, i) => base + (i < rest ? 1 : 0));\n};\n';
const TEST_BODY = "const test = require('node:test');\nconst assert = require('node:assert');\nconst split = require('../src/split.js');\ntest('keeps every cent', () => { assert.deepStrictEqual(split(100, 3), [34, 33, 33]); });\n";

const tmpRepo = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ael-corr-'));
const kinds = (repo) => corrections.readCorrections(repo).map((entry) => `${entry.runId}:${entry.kind}`);

test('a correction is stored once, redacted, and a plain approval is not a correction', () => {
  const repo = tmpRepo();
  const secret = 'ghp_' + 'a'.repeat(36);
  const first = corrections.recordCorrection(repo, { runId: 'R1', kind: 'reopen', by: 'human', text: `rework: token ${secret} leaked in the log`, ref: 'iteration 2' });
  assert.ok(first && !first.duplicate);
  assert.ok(!first.text.includes(secret), 'the token is redacted');
  const again = corrections.recordCorrection(repo, { runId: 'R1', kind: 'reopen', by: 'human', text: `rework: token ${secret} leaked in the log`, ref: 'iteration 2' });
  assert.strictEqual(again.duplicate, true);
  assert.strictEqual(corrections.readCorrections(repo).length, 1);
  assert.strictEqual(corrections.recordCorrection(repo, { runId: 'R1', kind: 'nonsense', text: 'x' }), null);
  assert.strictEqual(corrections.recordCorrection(repo, { runId: 'R1', kind: 'cancel', text: '  ' }), null);
  for (const yes of ['Freeze', 'ok', 'LGTM', 'ya', 'setuju', 'Goal frozen']) assert.ok(corrections.isApproval(yes), yes);
  assert.ok(!corrections.isApproval('Freeze, but AC-2 must cover 0 people'));
});

test('the same correction in 2 Runs is one proposal and drafts a valid eval case; 1 Run is not', () => {
  const repo = tmpRepo();
  const home = tmpRepo();
  fs.mkdirSync(path.join(repo, '.ai-engineering-loop'));
  corrections.recordCorrection(repo, { runId: 'R1', kind: 'goal-revise', by: 'h', text: 'the AC must cover an empty cart total', ref: 'Q1' });
  const { collect } = require('../lib/proposals.js');
  assert.strictEqual(collect(repo, home).filter((item) => item.kind === 'correction').length, 0, 'one Run is not a pattern');
  corrections.recordCorrection(repo, { runId: 'R2', kind: 'goal-revise', by: 'h', text: 'AC must cover the empty cart total', ref: 'Q1' });
  corrections.recordCorrection(repo, { runId: 'R2', kind: 'cancel', by: 'h', text: 'the AC must cover an empty cart total', ref: 'STARTED' });
  const items = collect(repo, home).filter((item) => item.kind === 'correction');
  assert.strictEqual(items.length, 1, 'same kind only');
  const clusterId = items[0].apply.split(' ').pop();
  assert.match(clusterId, /^K-[0-9a-f]{10}$/);
  const skillSrc = path.join(repo, 'skill-src');
  const written = corrections.correctionToEval(repo, clusterId);
  assert.match(written.path, /^evals\/cases\/drafts\/correction-goal-revise-[0-9a-f]{10}\.json$/);
  const draft = JSON.parse(fs.readFileSync(path.join(repo, written.path), 'utf8'));
  assert.deepStrictEqual(validateCase(draft), { valid: true, errors: [] });
  assert.strictEqual(JSON.parse(draft.files[0].content).length, 2);
  assert.ok(!fs.existsSync(skillSrc), 'skill-src/ is never touched');
  assert.throws(() => corrections.correctionToEval(repo, clusterId), /already exists/);
  assert.throws(() => corrections.correctionToEval(repo, 'K-0000000000'), /No correction/);
});

function setupRepo() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-corr-home-'));
  const repo = tmpRepo();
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
  fs.writeFileSync(path.join(repo, 'src/split.js'), 'module.exports = (cents) => [cents];\n');
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"demo","scripts":{"test":"node --version"}}\n');
  commit('init');
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  assert.strictEqual(cli('init').status, 0);
  commit('ctx');
  return { repo, cli, commit };
}

const ok = (result, label) => {
  assert.strictEqual(result.status, 0, `${label}: ${result.stdout}\n${result.stderr}`);
  return result;
};
const state = (repo, runId) => JSON.parse(fs.readFileSync(path.join(repo, '.ai-engineering-loop/runs', runId, 'state.json'), 'utf8'));

function draftRun({ repo, cli }) {
  const run = JSON.parse(ok(cli('run', '--json', '--new', 'Split a bill so every cent is kept'), 'run').stdout);
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop/goal-draft.json'), JSON.stringify({
    objective: 'Split a bill without losing cents',
    restatement: { problem: 'Splitting drops cents.', doneWhen: 'Shares add up to the bill.', failIf: 'A cent is lost.', unknowns: 'None.' },
    acceptanceCriteria: [{ id: 'AC-1', statement: 'shares add up to the bill', evidenceRequired: `${TEST_CMD} exit 0`, failureCases: ['100 cents over 3 people loses a cent'], verify: { command: TEST_CMD } }]
  }));
  const drafted = JSON.parse(ok(cli('goal', 'draft', '--json', '--run', run.runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', '0'), 'goal draft').stdout);
  return { runId: run.runId, questionId: drafted.question.questionId };
}

function toJudged(ctx, runId, findings) {
  ok(ctx.cli('goal', 'freeze', '--json', '--latest', '--run', runId, '--by', 'human'), 'freeze');
  fs.writeFileSync(path.join(ctx.repo, 'src/split.js'), SPLIT_GOOD);
  fs.writeFileSync(path.join(ctx.repo, 'test/split.test.js'), TEST_BODY);
  ok(ctx.cli('gate', 'maker', '--from-git', '--run', runId), 'maker');
  ok(ctx.cli('verify', '--run', runId, '--cmd', TEST_CMD, '--json'), 'verify');
  fs.writeFileSync(path.join(ctx.repo, '.ai-engineering-loop/tasks/claimed-vs-reality.md'), `| AC | Claimed | Reality from command log |\n|---|---|---|\n| AC-1 | keeps cents | ${TEST_CMD} exit 0 |\n`);
  const diffHash = state(ctx.repo, runId).artifacts.diff.sha256;
  fs.writeFileSync(path.join(ctx.repo, '.ai-engineering-loop/runs', runId, 'findings.json'), JSON.stringify({ schemaVersion: 1, runId, diffHash, findings }));
  ok(ctx.cli('gate', 'review', '--run', runId, '--json'), 'review');
  ok(ctx.cli('gate', 'judge', '--run', runId), 'judge');
}

const FINDINGS = [
  { id: 'F-1', axis: 'spec', location: 'src/split.js:2', failureScenario: 'split with zero people divides by zero and returns NaN shares', evidence: 'Math.floor(cents / people)', severity: 'LOW', validity: 'VALID', disposition: 'ACCEPTABLE' },
  { id: 'F-2', axis: 'spec', location: 'src/split.js:4', failureScenario: 'remainder goes to the wrong person', evidence: 'i < rest', severity: 'LOW', validity: 'INVALID', disposition: 'ACCEPTABLE', dismissal: { by: 'human', evidence: 'the first people pay the extra cent by design' } }
];

test('freeze answers, dismissals and follow-ups are logged; delivery fills learnings', () => {
  const ctx = setupRepo();
  const { runId, questionId } = draftRun(ctx);
  ok(ctx.cli('interaction', 'answer', questionId, '--run', runId, '--message', 'Revise: AC-1 must also cover 0 people', '--by', 'human'), 'answer');
  toJudged(ctx, runId, FINDINGS);
  ctx.commit('work');
  ok(ctx.cli('deliver', '--follow-up', 'Zero people: split(5, 0) returns NaN', '--run', runId, '--destination', 'pr', '--summary', 'split', '--approve', '--by', 'human', '--json'), 'deliver');
  assert.deepStrictEqual(kinds(ctx.repo), [`${runId}:goal-revise`, `${runId}:dismissal`, `${runId}:follow-up`]);
  const logged = corrections.readCorrections(ctx.repo);
  assert.strictEqual(logged[1].text, 'the first people pay the extra cent by design');
  assert.strictEqual(logged[1].ref, 'F-2 src/split.js:4');
  const learnings = JSON.parse(fs.readFileSync(path.join(ctx.repo, '.ai-engineering-loop/learnings.json'), 'utf8'));
  assert.ok(learnings.entries.some((entry) => entry.runIds.includes(runId)), 'delivery mined the VALID finding without a manual learn');
  const list = JSON.parse(ok(ctx.cli('corrections', '--json'), 'corrections').stdout);
  assert.strictEqual(list.count, 3);
});

test('reopen and cancel are logged; a learn failure never blocks delivery', () => {
  const ctx = setupRepo();
  const { runId } = draftRun(ctx);
  toJudged(ctx, runId, []);
  ok(ctx.cli('run', '--reopen', '--run', runId, '--reason', 'the split must handle 0 people', '--by', 'human', '--json'), 'reopen');
  ok(ctx.cli('run', '--abandon', '--run', runId, '--reason', 'superseded by a new Goal', '--by', 'human', '--yes', '--force-live', '--json'), 'abandon');
  assert.deepStrictEqual(kinds(ctx.repo), [`${runId}:reopen`, `${runId}:cancel`]);

  const second = draftRun(ctx);
  toJudged(ctx, second.runId, FINDINGS.slice(0, 1));
  fs.mkdirSync(path.join(ctx.repo, '.ai-engineering-loop/learnings.json'), { recursive: true });
  ctx.commit('work');
  ok(ctx.cli('deliver', '--no-follow-ups', 'none in this test', '--run', second.runId, '--destination', 'pr', '--summary', 'split', '--approve', '--by', 'human', '--json'), 'deliver despite learn failure');
  const run = state(ctx.repo, second.runId);
  assert.strictEqual(run.state, 'DELIVERED');
  assert.match(run.history.at(-1).learnWarning, /learn at delivery failed/);
});

test('unfreezing a Goal with a reason is a goal-revise correction', () => {
  const ctx = setupRepo();
  const { runId } = draftRun(ctx);
  ok(ctx.cli('goal', 'freeze', '--json', '--latest', '--run', runId, '--by', 'human'), 'freeze');
  require('../lib/goal-runtime.js').unfreezeGoal(ctx.repo, runId, { actor: 'human', reason: 'AC-1 missed the zero-people case' });
  const [entry] = corrections.readCorrections(ctx.repo);
  assert.deepStrictEqual([entry.kind, entry.ref, entry.text], ['goal-revise', 'goal v1', 'AC-1 missed the zero-people case']);
});
