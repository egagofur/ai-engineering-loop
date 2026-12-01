'use strict';

// A-01: one proposal feed from recorded data; a human answer is required.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { listProposals, answerProposal, recordSkillUse, collect } = require('../lib/proposals.js');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');

function gitRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-prop-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  return repo;
}

function seedFailures(repo, count, rule = 'maker:is-empty') {
  for (let index = 0; index < count; index += 1) {
    const dir = path.join(repo, '.ai-engineering-loop', 'runs', `2026010${index}T000000Z-a`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'gate-failures.jsonl'), `${JSON.stringify({ gate: 'maker', rule, host: 'agy', attempt: 1, at: '2026-01-01T00:00:00Z' })}\n`);
  }
}

test('missing init and a repeated gate failure become proposals with apply and evidence', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-prop-home-'));
  const bare = gitRepo();
  const first = listProposals(bare, { home })[0];
  assert.strictEqual(first.kind, 'missing-init');
  assert.strictEqual(first.apply, 'npx ai-engineering-loop init');
  const repo = gitRepo();
  seedFailures(repo, 2);
  assert.ok(!collect(repo, home).some((entry) => entry.kind === 'gate-failure-hotspot'), 'below the minimum');
  seedFailures(repo, 3);
  const hotspot = listProposals(repo, { home }).find((entry) => entry.kind === 'gate-failure-hotspot');
  assert.ok(hotspot, 'hotspot after 3 Runs');
  assert.match(hotspot.why[0], /3 of the last 3 Runs failed maker:is-empty/);
  assert.match(hotspot.apply, /lessons\.md/);
});

test('decline hides an item until its evidence changes; mute hides the kind', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-prop-home-'));
  const repo = gitRepo();
  seedFailures(repo, 3);
  const hotspot = () => listProposals(repo, { home }).find((entry) => entry.kind === 'gate-failure-hotspot');
  answerProposal(repo, { home, id: hotspot().id, answer: 'decline', by: 'Ega' });
  assert.strictEqual(hotspot(), undefined);
  seedFailures(repo, 4);
  assert.ok(hotspot(), 'new evidence brings it back');
  answerProposal(repo, { home, id: hotspot().id, answer: 'mute', by: 'Ega' });
  seedFailures(repo, 5);
  assert.strictEqual(hotspot(), undefined, 'muted kind stays hidden');
  assert.ok(listProposals(repo, { home, all: true }).some((entry) => entry.kind === 'gate-failure-hotspot'));
});

test('accept needs a human --by and is refused in UNATTENDED', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-prop-home-'));
  const repo = gitRepo();
  seedFailures(repo, 3);
  const { id } = listProposals(repo, { home }).find((entry) => entry.kind === 'gate-failure-hotspot');
  for (const name of ['agent', 'ael-auto', 'codex', 'gpt-6', 'claude-opus-5-5', 'review-bot']) {
    assert.throws(() => answerProposal(repo, { home, id, answer: 'accept', by: name }), /human/, name);
  }
  assert.throws(() => answerProposal(repo, { home, id, answer: 'accept', by: 'Ega', mode: 'UNATTENDED' }), (err) => err.code === 'UNATTENDED_REFUSED');
  assert.strictEqual(answerProposal(repo, { home, id, answer: 'accept', by: 'Ega' }).state, 'accepted');
  assert.throws(() => answerProposal(repo, { home, id: 'nope:1', answer: 'accept', by: 'Ega' }), (err) => err.code === 'UNKNOWN_PROPOSAL');
});

test('a skill loaded on demand in 3 Runs becomes an install proposal', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-prop-home-'));
  const repo = gitRepo();
  fs.mkdirSync(path.join(repo, '.ai-engineering-loop'));
  for (const runId of ['R1', 'R2']) recordSkillUse(home, { rootDir: repo, name: 'write-swift', runId });
  assert.ok(!collect(repo, home).some((entry) => entry.kind === 'skill-install'));
  recordSkillUse(home, { rootDir: repo, name: 'write-swift', runId: 'R3' });
  const install = collect(repo, home).find((entry) => entry.kind === 'skill-install');
  assert.match(install.apply, /sync-hosts --pack design/);
});

test('CLI: proposals --json lists items and accept records the answer', () => {
  const repo = gitRepo();
  const home = path.join(repo, '.home');
  fs.mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_NO_AUTO_UPDATE: '1', AEL_NO_SETUP_HINT: '1' };
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  const listed = JSON.parse(cli('proposals', '--json').stdout);
  assert.strictEqual(listed.items[0].kind, 'missing-init');
  const answered = JSON.parse(cli('proposals', 'accept', '--id', listed.items[0].id, '--by', 'Ega', '--json').stdout);
  assert.strictEqual(answered.state, 'accepted');
  assert.strictEqual(JSON.parse(cli('proposals', '--json').stdout).items.length, 0);
  const bad = JSON.parse(cli('proposals', 'accept', '--id', listed.items[0].id, '--json').stdout);
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.fix);
});

test('A-05: heavy checking share over 5+ Runs with a non-lean profile proposes lean; below the sample it stays quiet', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-prop-home-'));
  const repo = gitRepo();
  const usage = path.join(repo, '.ai-engineering-loop', 'usage');
  fs.mkdirSync(usage, { recursive: true });
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'runtime-policy.json'), JSON.stringify({ schemaVersion: 1, reviewProfile: 'thorough' }));
  const line = (runId, role, n) => JSON.stringify({ schemaVersion: 1, runId, inputTokens: n, outputTokens: 0, totalTokens: n, model: 'm', role, recordedAt: '2026-12-01T00:00:00Z' });
  const rows = [];
  for (let index = 0; index < 4; index += 1) rows.push(line(`2026120${index}T000000Z-a`, 'reviewer', 800), line(`2026120${index}T000000Z-a`, 'maker', 200));
  fs.writeFileSync(path.join(usage, '2026-12-01.jsonl'), `${rows.join('\n')}\n`);
  assert.ok(!collect(repo, home).some((entry) => /lean review profile/.test(entry.title)), 'under 5 Runs');
  fs.appendFileSync(path.join(usage, '2026-12-01.jsonl'), `${line('20261205T000000Z-a', 'reviewer', 800)}\n`);
  const lean = collect(repo, home).find((entry) => /lean review profile/.test(entry.title));
  assert.ok(lean);
  assert.match(lean.why[0], /89%|8\d%/);
  assert.match(lean.undo, /thorough/);
});
