'use strict';

// R-02: `ael step` returns one next action per Run state.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { computeStep, KINDS } = require('../lib/step.js');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');
const run = (state, extra = {}) => ({ runId: 'R1', state, mode: 'ASSISTED', tier: { current: 'T1' }, ...extra });

test('every state maps to one step of a known kind', () => {
  const table = [
    ['STARTED', {}, 'command', 'goal'],
    ['STARTED', { probed: true }, 'artifact', 'goal'],
    ['STARTED', { probed: true, goalDrafted: true, goalRevision: 2 }, 'ask_human', 'goal'],
    ['GOAL_FROZEN', { impactStatus: 'DRAFT' }, 'ask_human', 'impact'],
    ['GOAL_FROZEN', { impactStatus: 'CONFIRMED' }, 'do', 'maker'],
    ['MAKER_COMPLETE', {}, 'command', 'verification'],
    ['VERIFIED', { claimedVsRealityReady: false }, 'artifact', 'review'],
    ['VERIFIED', { claimedVsRealityReady: true }, 'do', 'review'],
    ['REVIEWED', { judgeRequired: true }, 'do', 'judge'],
    ['REVIEWED', { judgeRequired: false }, 'command', 'judge'],
    ['JUDGED_PASS', { finalVerification: { required: true, satisfied: false } }, 'command', 'deliver'],
    ['JUDGED_PASS', { finalVerification: { required: false, satisfied: true } }, 'ask_human', 'deliver'],
    ['DELIVERED', {}, 'artifact', 'follow-ups'],
    ['DELIVERED', { followUpsWritten: true }, 'done', 'done'],
    ['ESCALATED', {}, 'done', 'escalated'],
    ['CANCELLED', {}, 'done', 'cancelled'],
    ['REPORTED', {}, 'done', 'done']
  ];
  for (const [state, probes, kind, stage] of table) {
    const result = computeStep(run(state), probes);
    assert.ok(KINDS.includes(result.kind), state);
    assert.strictEqual(result.kind, kind, `${state} ${JSON.stringify(probes)}`);
    assert.strictEqual(result.stage, stage, state);
    assert.ok(result.text, state);
  }
});

test('ask_human appears only for freeze, impact confirm and delivery approval, always with --by and buttons', () => {
  const asks = [
    computeStep(run('STARTED'), { probed: true, goalDrafted: true, goalRevision: 3 }),
    computeStep(run('GOAL_FROZEN'), { impactStatus: 'DRAFT' }),
    computeStep(run('JUDGED_PASS'), {})
  ];
  for (const ask of asks) {
    assert.strictEqual(ask.kind, 'ask_human');
    assert.ok(ask.buttons.length === 2 && ask.question);
    assert.match(ask.onYes, /--by "<their name>"/);
    assert.ok(ask.onNo);
  }
  assert.match(asks[0].onNo, /--revision 3/);
  for (const state of ['MAKER_COMPLETE', 'VERIFIED', 'REVIEWED', 'DELIVERED']) {
    assert.notStrictEqual(computeStep(run(state), { claimedVsRealityReady: true }).kind, 'ask_human', state);
  }
});

test('UNATTENDED never asks: impact and delivery are commands, not questions', () => {
  const unattended = (state) => run(state, { mode: 'UNATTENDED' });
  assert.notStrictEqual(computeStep(unattended('GOAL_FROZEN'), { impactStatus: 'DRAFT' }).kind, 'ask_human');
  assert.strictEqual(computeStep(unattended('JUDGED_PASS'), {}).kind, 'command');
});

test('an unresolved gate failure becomes the step, with the gate fix', () => {
  const result = computeStep(run('GOAL_FROZEN'), { impactStatus: 'CONFIRMED', lastFailure: { gate: 'maker', rule: 'maker:is-empty', fix: 'Write diff.patch first' } });
  assert.strictEqual(result.kind, 'do');
  assert.strictEqual(result.stage, 'maker');
  assert.strictEqual(result.fix, 'Write diff.patch first');
  assert.match(result.command, /gate maker --run R1/);
  assert.strictEqual(computeStep(run('DELIVERED'), { followUpsWritten: true, lastFailure: { gate: 'maker', fix: 'x' } }).kind, 'done');
});

test('T0 skips the Devil\'s Advocate and the related lane', () => {
  const t0 = (state) => run(state, { tier: { current: 'T0' } });
  assert.doesNotMatch(computeStep(t0('MAKER_COMPLETE'), {}).command, /--related/);
  assert.match(computeStep(t0('VERIFIED'), { claimedVsRealityReady: true }).command, /gate review/);
});

test('CLI: step on a fresh Run asks for the Goal draft; a failed gate makes the fix the step', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-step-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"p","scripts":{"test":"node -e 0"}}\n');
  execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: repo });
  const home = path.join(repo, '.home');
  fs.mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_NO_AUTO_UPDATE: '1', AEL_NO_SETUP_HINT: '1' };
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  const none = cli('step', '--json');
  assert.notStrictEqual(none.status, 0);
  assert.strictEqual(JSON.parse(none.stdout).code, 'NO_RUN');
  assert.strictEqual(cli('init').status, 0);
  assert.strictEqual(cli('run', '--json', 'Add CSV export').status, 0);
  const first = JSON.parse(cli('step', '--json').stdout);
  assert.strictEqual(first.step.kind, 'command');
  assert.match(first.step.command, /goal probe --run/);
  assert.strictEqual(cli('goal', 'probe', '--run', first.runId, '--json').status, 0);
  const second = JSON.parse(cli('step', '--json').stdout);
  assert.strictEqual(second.step.kind, 'artifact');
  assert.match(second.step.command, /goal draft --json --run .* --revision 0/);
  // The maker gate fails with a fix that needs the human (freeze --by): the
  // step stays the goal path instead of handing the agent that fix (DA-01).
  cli('gate', 'maker', '--run', first.runId, '--json');
  const failed = JSON.parse(cli('step', '--json').stdout);
  assert.strictEqual(failed.step.stage, 'goal');
  assert.ok(!failed.step.fix, JSON.stringify(failed.step));
});

test('run --json and gate --json carry the same next step as `ael step`', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-step-next-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"p","scripts":{"test":"node -e 0"}}\n');
  execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: repo });
  const home = path.join(repo, '.home');
  fs.mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_NO_AUTO_UPDATE: '1', AEL_NO_SETUP_HINT: '1' };
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  assert.strictEqual(cli('init').status, 0);
  const started = cli('run', '--json', 'Add CSV export');
  const body = JSON.parse(started.stdout.slice(started.stdout.search(/^\{/m)));
  assert.strictEqual(body.next.kind, 'command');
  assert.match(body.next.command, /goal probe/);
  const gate = JSON.parse(cli('gate', 'maker', '--run', body.runId, '--json').stdout);
  assert.strictEqual(gate.ok, false);
  assert.strictEqual(gate.next.stage, 'goal');
  assert.deepStrictEqual(gate.next, JSON.parse(cli('step', '--json').stdout).step);
});

test('visible state: working, waiting_on_you, blocked after 3 failed attempts, done', () => {
  const { visibleState } = require('../lib/step.js');
  assert.strictEqual(visibleState({ kind: 'do', stage: 'maker' }, null).state, 'working');
  const waiting = visibleState({ kind: 'ask_human', question: 'Freeze?', buttons: ['Freeze', 'Revise'] }, null);
  assert.deepStrictEqual(waiting, { state: 'waiting_on_you', question: 'Freeze?', buttons: ['Freeze', 'Revise'] });
  assert.strictEqual(visibleState({ kind: 'do', stage: 'maker' }, { gate: 'maker', rule: 'maker:x', attempt: 2 }).state, 'working');
  assert.deepStrictEqual(visibleState({ kind: 'do', stage: 'maker' }, { gate: 'maker', rule: 'maker:x', attempt: 3 }), { state: 'blocked', gate: 'maker', rule: 'maker:x', attempts: 3 });
  assert.strictEqual(visibleState({ kind: 'done', text: 'Delivered.' }, null).state, 'done');
});

test('R-06: unaccepted drift is one ask_human at Deliver, before the delivery approval', () => {
  const drift = computeStep(run('JUDGED_PASS'), { unacceptedDrift: ['src/a.js', 'src/b.js'] });
  assert.strictEqual(drift.kind, 'ask_human');
  assert.strictEqual(drift.stage, 'impact');
  assert.match(drift.question, /2 file\(s\) changed outside the confirmed map \(src\/a\.js, src\/b\.js\)/);
  assert.match(drift.onYes, /impact confirm --run R1 --by "<their name>" --allow src\/a\.js --allow src\/b\.js/);
  assert.strictEqual(computeStep(run('JUDGED_PASS'), { unacceptedDrift: [] }).stage, 'deliver');
  assert.strictEqual(computeStep({ ...run('JUDGED_PASS'), mode: 'UNATTENDED' }, { unacceptedDrift: ['x'] }).kind, 'command');
});

test('DA-01..03: human-only fixes, UNATTENDED freeze and UNATTENDED proposals never reach the agent', () => {
  const freezeFix = { gate: 'maker', rule: 'x', fix: 'Freeze the Goal first: goal freeze --latest --run R1 --by <name>' };
  assert.strictEqual(computeStep(run('STARTED'), { probed: true, goalDrafted: true, lastFailure: freezeFix }).kind, 'ask_human');
  assert.strictEqual(computeStep(run('JUDGED_PASS'), { lastFailure: { gate: 'delivery', rule: 'y', fix: 'deliver --approve --by <name>' } }).kind, 'ask_human');
  const unattended = { ...run('STARTED'), mode: 'UNATTENDED' };
  const stopped = computeStep(unattended, { probed: true, goalDrafted: true });
  assert.strictEqual(stopped.kind, 'done');
  assert.match(stopped.text, /do not freeze it yourself/);
  const delivered = computeStep({ ...run('DELIVERED'), mode: 'UNATTENDED' }, { followUpsWritten: true, proposal: null });
  assert.ok(!delivered.proposal);
});

test('the freeze question confirms the blast radius in the same human stop', () => {
  const ask = computeStep(run('STARTED'), { probed: true, goalDrafted: true });
  assert.strictEqual(ask.kind, 'ask_human');
  assert.match(ask.onYes, /goal freeze .*--by "<their name>" --confirm-impact$/);
  assert.match(ask.text, /impactPreview/);
});

test('an unready claimed-vs-reality names its problems and leads straight to the review pack', () => {
  const unready = computeStep(run('VERIFIED'), { claimedVsRealityReady: false, claimedVsRealityProblems: ['AC-1: needs L3 end-to-end evidence'] });
  assert.strictEqual(unready.kind, 'artifact');
  assert.deepStrictEqual(unready.problems, ['AC-1: needs L3 end-to-end evidence']);
  assert.match(unready.text, /needs L3/);
  assert.match(unready.command, /review-pack --run R1 --json/);
  assert.match(unready.then, /review ingest/);
});

test('a recorded delivery approval is not asked again', () => {
  const finish = computeStep(run('JUDGED_PASS'), { deliveryApprovedBy: 'Dana' });
  assert.strictEqual(finish.kind, 'do');
  assert.match(finish.command, /deliver --run R1 --approve --by "Dana" --destination/);
  assert.strictEqual(computeStep(run('JUDGED_PASS'), {}).kind, 'ask_human');
});
