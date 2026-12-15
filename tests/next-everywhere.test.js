'use strict';

// Every stage command's --json output carries `next`, equal to `ael step`,
// so an agent needs no extra `step` call (one model turn) per transition.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');

function setup(extraEnv = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-next-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-next-home-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', ...args], { cwd: repo, stdio: 'pipe' });
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'list.js'), 'module.exports = (items) => items.slice(0, 10);\n');
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"p","scripts":{"test":"node --version"}}\n');
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_NO_AUTO_UPDATE: '1', AEL_NO_SETUP_HINT: '1', AEL_GOAL_FREEZE_OK: '1', ...extraEnv };
  const raw = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  const json = (...args) => {
    const result = raw(...args);
    const body = JSON.parse(result.stdout.slice(result.stdout.search(/^\{/m)));
    assert.ok(body.ok !== false, `${args.join(' ')}: ${result.stdout}${result.stderr}`);
    return body;
  };
  const step = () => json('step', '--json').step;
  assert.strictEqual(raw('init').status, 0);
  const vmd = path.join(repo, '.ai-engineering-loop', 'verification.md');
  fs.writeFileSync(vmd, fs.readFileSync(vmd, 'utf8').replace(/- \*\*fail_once\*\*: \S+/, '- **fail_once**: off'));
  git('add', '-A');
  git('commit', '-qm', 'ctx');
  return { repo, git, json, raw, step };
}

test('goal, impact, verify, review ingest and deliver outputs carry the step as next', () => {
  const { repo, git, json, raw, step } = setup();
  const started = json('run', '--json', 'Add pagination to the list helper');
  const id = started.runId;
  assert.deepStrictEqual(started.next, step());

  const probed = json('goal', 'probe', '--run', id, '--json');
  assert.deepStrictEqual(probed.next, step());
  assert.strictEqual(probed.next.kind, 'artifact');

  const answers = Object.fromEntries((probed.probe.rows || []).map((row) => [row.id, { kind: 'out_of_scope', reason: 'not touched by this change' }]));
  const goal = {
    schemaVersion: 1,
    runId: id,
    objective: 'Add pagination to the list helper',
    restatement: { problem: 'No pagination', doneWhen: 'page 2 returns items 10-19', failIf: 'page 1 changes', unknowns: 'None.' },
    acceptanceCriteria: [{ id: 'AC-1', statement: 'page 2 returns items 10-19', evidenceRequired: 'node --version exit 0', failureCases: ['page 1 regresses'], verify: { command: 'node --version' } }],
    probeAnswers: answers
  };
  fs.mkdirSync(path.join(repo, '.ai-engineering-loop', 'drafts'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'drafts', 'goal.json'), JSON.stringify(goal));
  const drafted = json('goal', 'draft', '--json', '--run', id, '--file', '.ai-engineering-loop/drafts/goal.json', '--revision', '0');
  assert.deepStrictEqual(drafted.next, step());

  const frozen = json('goal', 'freeze', '--json', '--latest', '--run', id, '--by', 'tester', '--confirm-impact');
  assert.deepStrictEqual(frozen.next, step());
  assert.strictEqual(frozen.next.stage, 'maker');

  fs.writeFileSync(path.join(repo, 'src', 'list.js'), 'module.exports = (items, page = 1) => items.slice((page - 1) * 10, page * 10);\n');
  json('gate', 'maker', '--from-git', '--run', id, '--json');
  const verified = json('verify', '--related', '--run', id, '--cmd', 'node --version', '--json');
  assert.deepStrictEqual(verified.next, step());
  assert.strictEqual(verified.next.stage, 'review');

  // The scaffold is not ready: the pack refuses and names the rows to fix.
  const refused = JSON.parse(raw('review-pack', '--run', id, '--json').stdout);
  assert.strictEqual(refused.code, 'CLAIMED_VS_REALITY_INCOMPLETE');
  assert.ok(refused.details.length > 0);
  assert.strictEqual(step().command, `npx ai-engineering-loop review-pack --run ${id} --json`);
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'tasks', 'claimed-vs-reality.md'), '| AC | Claimed | Reality from command log | Layer |\n|---|---|---|---|\n| AC-1 | done | `node --version` exit 0 | L2 |\n');
  json('review-pack', '--run', id, '--json');
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'da.md'), '```json\n{"findings":[]}\n```\n');
  const ingested = json('review', 'ingest', '--run', id, '--child-id', 'da-1', '--file', '.ai-engineering-loop/da.md', '--json');
  assert.deepStrictEqual(ingested.next, step());
  // Never a jump past the final lane straight to delivery.
  assert.match(ingested.next.command || '', /verify --final/);

  const final = json('verify', '--final', '--run', id, '--cmd', 'node --version', '--json');
  assert.deepStrictEqual(final.next, step());
  assert.strictEqual(final.next.kind, 'ask_human');

  git('add', '-A');
  git('commit', '-qm', 'work');
  const delivered = json('deliver', '--run', id, '--destination', 'pr', '--summary', 'x', '--no-follow-ups', 'none', '--approve', '--by', 'tester', '--json');
  assert.deepStrictEqual(delivered.next, step());
  // --no-follow-ups already recorded them: no second follow-ups artifact.
  assert.strictEqual(delivered.next.kind, 'done');
});

function draftGoal(repo, json, id, probed) {
  const answers = Object.fromEntries((probed.probe.rows || []).map((row) => [row.id, { kind: 'out_of_scope', reason: 'not touched by this change' }]));
  fs.mkdirSync(path.join(repo, '.ai-engineering-loop', 'drafts'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'drafts', 'goal.json'), JSON.stringify({
    schemaVersion: 1,
    runId: id,
    objective: 'Fix auth session token refresh',
    restatement: { problem: 'Expired tokens are returned', doneWhen: 'an expired session returns null', failIf: 'a valid token is dropped', unknowns: 'None.' },
    acceptanceCriteria: [{ id: 'AC-1', statement: 'an expired session returns null', evidenceRequired: 'node --version exit 0', failureCases: ['a valid token is dropped'], verify: { command: 'node --version' } }],
    probeAnswers: answers
  }));
  return json('goal', 'draft', '--json', '--run', id, '--file', '.ai-engineering-loop/drafts/goal.json', '--revision', '0');
}

test('goal critic ingests the child output with its usage and hands over the freeze question', () => {
  const { repo, json, step } = setup();
  const id = json('run', '--json', '--tier', 'T2', '--tier-reason', 'auth', 'Fix auth session token refresh').runId;
  const drafted = draftGoal(repo, json, id, json('goal', 'probe', '--run', id, '--json'));
  assert.strictEqual(drafted.next.kind, 'do');
  assert.match(drafted.next.command, /goal critic --run/);
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'critic.md'), 'Review:\n```json\n{"items":[{"kind":"sunny-path","where":"AC-1","issue":"x","suggest":"y"}]}\n```\n');
  const critic = json('goal', 'critic', '--run', id, '--file', '.ai-engineering-loop/critic.md', '--unavailable', '--json');
  assert.strictEqual(critic.result.items, 1);
  assert.strictEqual(critic.usage.recorded, 'unavailable');
  assert.strictEqual(critic.next.kind, 'ask_human');
  assert.deepStrictEqual(critic.next, step());
  assert.match(critic.next.text, /goal-critic's 1 item/);
});

test('with the critic ablated in a bench repo, the draft goes straight to the freeze question', () => {
  const { repo, json } = setup({ AEL_BENCH_MODE: '1', AEL_ABLATE: 'critic' });
  require('../lib/ablation.js').writeMarker(repo, ['critic']);
  const id = json('run', '--json', '--tier', 'T2', '--tier-reason', 'auth', 'Fix auth session token refresh').runId;
  const drafted = draftGoal(repo, json, id, json('goal', 'probe', '--run', id, '--json'));
  assert.strictEqual(drafted.next.kind, 'ask_human');
  assert.match(fs.readFileSync(path.join(repo, '.ai-engineering-loop', 'runs', id, 'ablation.log'), 'utf8'), /critic/);
});
