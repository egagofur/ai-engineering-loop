'use strict';

// C5 (#217): ambiguity lint at goal draft, critic kinds, critic before a T2 freeze.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { ambiguousPhrases, goalAmbiguity } = require('../lib/goal-ambiguity.js');
const { normalizeCriticItems, KINDS } = require('../lib/goal-critic.js');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');
const phrases = (text) => ambiguousPhrases(text).map((hit) => hit.phrase);

test('lint flags vague words, open lists, and/or and bare comparatives', () => {
  assert.deepStrictEqual(phrases('The page loads fast and shows the results properly'), ['properly', 'fast']);
  assert.deepStrictEqual(phrases('p95 under 300 ms for 1,000 rows'), []);
  assert.deepStrictEqual(phrases('Export CSV, JSON, etc.'), ['etc.']);
  assert.deepStrictEqual(phrases('Users can sign in and/or sign up'), ['and/or']);
  assert.deepStrictEqual(phrases('Search is faster'), ['faster']);
  assert.deepStrictEqual(phrases('Search is 2x faster than v1'), []);
  assert.deepStrictEqual(phrases('Halaman tampil dengan benar dan cepat'), ['dengan benar', 'cepat']);
  assert.deepStrictEqual(phrases('Unknown ids return 404 with body {"error":"not found"}'), []);
  assert.deepStrictEqual(phrases('A fast-forward merge keeps history'), []);
  // A number does not rescue a quality word.
  assert.deepStrictEqual(phrases('Renders 10 rows properly'), ['properly']);
});

test('goalAmbiguity names the AC and field, and marks accepted ACs', () => {
  const hits = goalAmbiguity({ acceptanceCriteria: [
    { id: 'AC-1', statement: 'Saves quickly', failureCases: ['the save fails silently, etc.'] },
    { id: 'AC-2', statement: 'Looks user-friendly', failureCases: ['x'], ambiguityAccepted: 'design review signs off' }
  ] });
  assert.deepStrictEqual(hits.map((hit) => [hit.ac, hit.field, hit.phrase, hit.accepted]), [
    ['AC-1', 'statement', 'quickly', false],
    ['AC-1', 'failureCases[0]', 'etc.', false],
    ['AC-2', 'statement', 'user-friendly', true]
  ]);
});

test('critic items keep the new kinds; ambiguous keeps readings, conflict its ACs', () => {
  assert.ok(KINDS.includes('ambiguous') && KINDS.includes('conflict'));
  const items = normalizeCriticItems([
    { kind: 'ambiguous', where: 'AC-1', issue: '"latest" can mean two things', suggest: 'x', readings: ['newest by created_at', 'last edited'] },
    { kind: 'conflict', where: 'AC-1 vs AC-3', issue: 'both cannot hold', suggest: 'y' },
    { kind: 'vibes', where: 'objective', issue: 'z', suggest: '' }
  ]);
  assert.deepStrictEqual(items[0].readings, ['newest by created_at', 'last edited']);
  assert.deepStrictEqual(items[1].acs, ['AC-1', 'AC-3']);
  assert.strictEqual(items[2].kind, 'other');
  assert.strictEqual(items[2].reportedKind, 'vibes');
  assert.strictEqual(normalizeCriticItems(new Array(9).fill({ kind: 'untestable' })).length, 5);
});

function setupRepo() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-amb-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-amb-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_GOAL_FREEZE_OK: '1' };
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe', encoding: 'utf8' });
  git('init', '-q');
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"demo","scripts":{"test":"node --version"}}\n');
  git('add', '.');
  git('-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'init');
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  assert.strictEqual(cli('init').status, 0);
  git('add', '-A');
  git('-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'ctx', '--allow-empty');
  const write = (rel, value) => fs.writeFileSync(path.join(repo, rel), typeof value === 'string' ? value : JSON.stringify(value));
  return { repo, cli, write };
}

const goal = (statement, extra = {}) => ({
  objective: 'Show invoice totals',
  restatement: { problem: 'Totals are missing.', doneWhen: 'Totals show.', failIf: 'Totals are wrong.', unknowns: 'None.' },
  acceptanceCriteria: [{ id: 'AC-1', statement, evidenceRequired: 'node --version exit 0', failureCases: ['the total is 0 for a non-empty invoice'], verify: { command: 'node --version' }, ...extra }]
});

function startRun(ctx, tier) {
  const out = ctx.cli('run', '--json', '--tier', tier, '--tier-reason', 'test fixture', 'Show invoice totals');
  assert.strictEqual(out.status, 0, out.stderr);
  const run = JSON.parse(out.stdout);
  assert.strictEqual(run.tier?.current || run.tier, tier);
  return run.runId;
}

const draft = (ctx, runId, body, revision) => {
  ctx.write('.ai-engineering-loop/goal-draft.json', body);
  return ctx.cli('goal', 'draft', '--run', runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', String(revision), '--json');
};
const critic = (ctx, runId) => {
  ctx.write('.ai-engineering-loop/critic-output.json', '{"items":[]}');
  return ctx.cli('goal', 'critic', '--run', runId, '--file', '.ai-engineering-loop/critic-output.json', '--unavailable', '--json');
};
const freeze = (ctx, runId) => ctx.cli('goal', 'freeze', '--latest', '--run', runId, '--by', 'Test Human', '--json');

test('T2 goal draft refuses an ambiguous AC until it is rewritten or accepted with a reason', () => {
  const ctx = setupRepo();
  const runId = startRun(ctx, 'T2');
  const refused = draft(ctx, runId, goal('The page loads fast and shows the results properly'), 0);
  assert.notStrictEqual(refused.status, 0);
  assert.match(refused.stdout + refused.stderr, /GOAL_AMBIGUOUS/);
  assert.match(JSON.parse(refused.stdout).error, /AC-1 statement: "properly"/);
  const accepted = draft(ctx, runId, goal('The page loads fast', { ambiguityAccepted: 'perf budget lives in AC-2 of the next Run' }), 0);
  assert.strictEqual(accepted.status, 0, accepted.stderr);
  assert.strictEqual(JSON.parse(accepted.stdout).ambiguity[0].accepted, true);
});

test('T1 goal draft only warns; goal show lists the hits', () => {
  const ctx = setupRepo();
  const runId = startRun(ctx, 'T1');
  const saved = draft(ctx, runId, goal('Totals render correctly'), 0);
  assert.strictEqual(saved.status, 0, saved.stderr);
  assert.strictEqual(JSON.parse(saved.stdout).ambiguity[0].phrase, 'correctly');
  const shown = ctx.cli('goal', 'show', '--run', runId, '--human');
  assert.match(shown.stdout, /## Ambiguous wording\n\n- AC-1 statement: "correctly"/);
  assert.match(JSON.parse(ctx.cli('goal', 'show', '--run', runId, '--json').stdout).ambiguity[0].phrase, /correctly/);
});

test('T2 freeze needs the goal-critic at the revision being frozen; T1 does not', () => {
  const ctx = setupRepo();
  const runId = startRun(ctx, 'T2');
  assert.strictEqual(draft(ctx, runId, goal('The total equals the sum of line amounts'), 0).status, 0);
  const missing = freeze(ctx, runId);
  assert.notStrictEqual(missing.status, 0);
  assert.match(missing.stdout + missing.stderr, /GOAL_CRITIC_MISSING/);
  assert.strictEqual(critic(ctx, runId).status, 0);
  // A new revision makes the critic's read stale.
  assert.strictEqual(draft(ctx, runId, goal('The total equals the sum of all line amounts'), 1).status, 0);
  const stale = freeze(ctx, runId);
  assert.match(stale.stdout + stale.stderr, /GOAL_CRITIC_MISSING[\s\S]*revision 1, but revision 2/);
  assert.strictEqual(critic(ctx, runId).status, 0);
  const frozen = freeze(ctx, runId);
  assert.strictEqual(frozen.status, 0, frozen.stdout + frozen.stderr);

  const t1 = setupRepo();
  const t1Run = startRun(t1, 'T1');
  assert.strictEqual(draft(t1, t1Run, goal('The total equals the sum of line amounts'), 0).status, 0);
  const t1Frozen = freeze(t1, t1Run);
  assert.strictEqual(t1Frozen.status, 0, t1Frozen.stdout + t1Frozen.stderr);
});
