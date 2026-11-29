'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRun } = require('../lib/run-state.js');
const { parseIssueRef, setRunCard } = require('../lib/run-card.js');
const { appendRunQuestion, appendRunAnswer, freezeQuestionMessage } = require('../lib/run-interactions.js');
const { runRecord, createRunLog, cardOf } = require('../lib/studio/run-log.js');

function repo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ael-runlog-')));
  fs.mkdirSync(path.join(root, '.ai-engineering-loop', 'runs'), { recursive: true });
  return root;
}

const runFile = (root, runId, file) => path.join(root, '.ai-engineering-loop', 'runs', runId, file);
const writeJson = (root, runId, file, value) => fs.writeFileSync(runFile(root, runId, file), JSON.stringify(value));
const writeLines = (root, runId, file, rows) => fs.writeFileSync(runFile(root, runId, file), rows.map((row) => JSON.stringify(row)).join('\n') + '\n');

function deliveredRun(root, runId = 'run-a') {
  createRun(root, { runId, task: 'Fix the rental lookup (Refs #201)', now: new Date('2026-11-26T09:56:00Z') });
  const state = JSON.parse(fs.readFileSync(runFile(root, runId, 'state.json'), 'utf8'));
  state.state = 'DELIVERED';
  state.tier = { current: 'T1' };
  state.history = [
    { from: null, to: 'STARTED', gate: 'start', at: '2026-11-26T09:56:00Z' },
    { from: 'STARTED', to: 'GOAL_FROZEN', gate: 'goal', at: '2026-11-26T10:00:00Z' },
    { from: 'GOAL_FROZEN', to: 'MAKER_COMPLETE', gate: 'maker', at: '2026-11-26T10:06:00Z' },
    { from: 'MAKER_COMPLETE', to: 'VERIFIED', gate: 'verification', at: '2026-11-26T10:07:00Z' },
    { from: 'VERIFIED', to: 'REVIEWED', gate: 'review', at: '2026-11-26T10:09:00Z' },
    { from: 'REVIEWED', to: 'JUDGED_PASS', gate: 'judge', at: '2026-11-26T10:10:00Z' },
    { from: 'JUDGED_PASS', to: 'DELIVERED', gate: 'delivery', at: '2026-11-26T10:25:00Z' }
  ];
  writeJson(root, runId, 'state.json', state);
  const question = appendRunQuestion(root, runId, { message: freezeQuestionMessage(1) }, { now: new Date('2026-11-26T09:57:00Z') });
  appendRunAnswer(root, runId, question.questionId, { message: 'Goal frozen', actor: 'Ega' }, { now: new Date('2026-11-26T10:00:00Z') });
  writeLines(root, runId, 'events.jsonl', [
    { type: 'NODE_APPROVED', nodeId: 'delivery-approval', at: '2026-11-26T10:24:00Z' }
  ]);
  writeLines(root, runId, 'iterations.jsonl', [{ iteration: 1, verdict: 'PASS' }]);
  writeJson(root, runId, 'findings.json', { findings: [{ severity: 'HIGH' }, { severity: 'LOW' }, { severity: 'LOW' }] });
  writeJson(root, runId, 'delivery.json', { destination: 'https://gitlab.example.com/g/r/-/merge_requests/268', summary: 'MR !268, Refs #201' });
  writeJson(root, runId, 'receipt.json', { host: { id: 'claude-code', model: 'claude-opus-5-5' } });
  return runId;
}

test('a delivered Run becomes one readable record: times, stage durations, waits, findings, card, MR, host', () => {
  const root = repo();
  const record = runRecord(root, deliveredRun(root));
  assert.equal(record.outcome, 'delivered');
  assert.equal(record.startedAt, '2026-11-26T09:56:00.000Z');
  assert.equal(record.endedAt, '2026-11-26T10:25:00Z');
  assert.equal(record.durationMs, 29 * 60_000);
  assert.deepEqual(record.stages.map((stage) => [stage.stage, stage.ms / 60_000]), [['goal', 4], ['maker', 6], ['verify', 1], ['review', 2], ['judge', 1], ['deliver', 15]]);
  assert.deepEqual(record.waits.items.map((wait) => [wait.kind, wait.ms / 60_000]), [['freeze', 3], ['approval', 14]]);
  assert.equal(record.waits.totalMs, 17 * 60_000);
  assert.deepEqual(record.findings, { total: 3, blocking: 1 });
  assert.deepEqual(record.card, { iid: 201, project: null, source: 'inferred', from: 'task' });
  assert.deepEqual(record.mr, { url: 'https://gitlab.example.com/g/r/-/merge_requests/268', iid: 268 });
  assert.deepEqual(record.host, { id: 'claude-code', model: 'claude-opus-5-5' });
  assert.equal(record.verdict, 'PASS');
  assert.equal(record.tier, 'T1');
});

test('an explicit --issue card wins over inference; inference falls back to branch then MR text', () => {
  assert.deepEqual(cardOf({ card: { iid: 7, project: 'g/r' }, task: 'Refs #201' }, null, null), { iid: 7, project: 'g/r', source: 'explicit', from: 'run' });
  assert.deepEqual(cardOf({ task: 'No ref here' }, null, 'feat/315-cash-allocation'), { iid: 315, project: null, source: 'inferred', from: 'branch' });
  assert.deepEqual(cardOf({ task: 'No ref here' }, { summary: 'Done (Refs #44)' }, 'main'), { iid: 44, project: null, source: 'inferred', from: 'mr' });
  assert.equal(cardOf({ task: 'Bump to 3.2.0' }, null, 'chore/release'), null);
});

test('--issue accepts a number, #number or an issue URL and is stored on the Run under its lock', () => {
  assert.deepEqual(parseIssueRef('123'), { iid: 123, project: null });
  assert.deepEqual(parseIssueRef('#9'), { iid: 9, project: null });
  assert.deepEqual(parseIssueRef('https://gitlab.dot.co.id/dltx-solution/smart-stock-engine/backend-service/-/issues/201'), {
    iid: 201,
    project: 'dltx-solution/smart-stock-engine/backend-service',
    url: 'https://gitlab.dot.co.id/dltx-solution/smart-stock-engine/backend-service/-/issues/201'
  });
  assert.equal(parseIssueRef('https://github.com/o/r/issues/5').project, 'o/r');
  assert.throws(() => parseIssueRef('nope'), (error) => error.code === 'INVALID_USAGE' && /ael run --issue/.test(error.fix));
  assert.throws(() => parseIssueRef(''), /--issue needs/);
  const root = repo();
  createRun(root, { runId: 'run-b', task: 'Card work' });
  setRunCard(root, 'run-b', { iid: 12, project: 'g/r' }, { now: new Date('2026-11-29T00:00:00Z') });
  const record = runRecord(root, 'run-b');
  assert.deepEqual(record.card, { iid: 12, project: 'g/r', source: 'explicit', from: 'run' });
  assert.equal(record.outcome, 'in_progress');
  assert.equal(record.endedAt, null);
  assert.equal(record.durationMs, null);
});

test('the run log caches records until state.json changes, newest first', () => {
  const root = repo();
  deliveredRun(root, 'run-2026a');
  createRun(root, { runId: 'run-2026b', task: 'Second' });
  const log = createRunLog();
  const first = log.recordsFor(root);
  assert.deepEqual(first.map((record) => record.runId), ['run-2026b', 'run-2026a']);
  assert.equal(log.recordsFor(root)[1], first[1], 'unchanged Runs come from the cache');
  const file = runFile(root, 'run-2026b', 'state.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...state, state: 'CANCELLED', history: [...state.history, { to: 'CANCELLED', gate: 'cancel', at: '2026-11-29T01:00:00Z' }] }));
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(file, later, later);
  assert.equal(log.recordsFor(root)[0].outcome, 'cancelled');
  assert.equal(log.recordsFor(root, { limit: 1 }).length, 1);
});

test('the CLI accepts run --issue and reports the card', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js'), 'utf8');
  assert.match(source, /const RUN_VALUED = \[[^\]]*'--issue'/);
  assert.match(source, /for \(const flag of \['--mode', '--recipe', '--tier', '--tier-reason', '--issue'\]\)/, 'worktree Runs pass the card through');
  assert.match(source, /card: run\.card \? \{ iid: run\.card\.iid, project: run\.card\.project \|\| null \} : null/);
});
