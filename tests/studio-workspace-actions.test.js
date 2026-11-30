'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createCardActions, readAudit, auditFile, scanProjects, checkInitPath, createInitJobs } = require('../lib/studio/workspace.js');

function home(config = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ael-ws-')));
  fs.mkdirSync(path.join(dir, '.ai-engineering-loop'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.ai-engineering-loop', 'config.json'), JSON.stringify(config));
  return dir;
}

const CARD = { key: 'g/r#7', host: 'gl.test', project: 'g/r', iid: 7, title: 'Fix login', column: 'To Do' };

function actionsFor(dir, { fail = null, clock = { t: 1_000_000 } } = {}) {
  const sent = [];
  const gitlab = {
    comment: async (...args) => { if (fail) throw fail; sent.push(['comment', ...args]); },
    moveColumn: async (...args) => sent.push(['move', ...args]),
    assignSelf: async (...args) => sent.push(['assign', ...args]),
    linkMr: async (...args) => sent.push(['link', ...args])
  };
  const inbox = { card: (key) => (key === CARD.key ? CARD : null) };
  return { actions: createCardActions({ home: dir, gitlab, secret: 'test-secret', inbox, actor: () => 'Ega', now: () => clock.t }), sent, clock };
}

test('every card action is previewed first; only the previewed payload is sent and audited', async () => {
  const dir = home();
  const { actions, sent } = actionsFor(dir);
  const preview = actions.preview({ key: 'g/r#7', action: 'move', to: 'Doing' });
  assert.equal(preview.summary, 'Move g/r#7 "Fix login" from To Do to Doing');
  assert.equal(preview.sends, 'labels: +Doing -To Do');
  assert.equal(sent.length, 0, 'a preview sends nothing');
  assert.deepEqual(await actions.perform(preview.confirm), { ok: true, summary: preview.summary, audited: true });
  assert.deepEqual(sent, [['move', 'gl.test', 'g/r', 7, { action: 'move', to: 'Doing', from: 'To Do' }]]);
  const [entry] = readAudit(dir);
  assert.equal(entry.ok, true);
  assert.equal(entry.actor, 'Ega');
  assert.equal(entry.key, 'g/r#7');
  if (process.platform !== 'win32') assert.equal((fs.statSync(auditFile(dir)).mode & 0o777), 0o600);
  for (const [input, summary] of [
    [{ action: 'comment', text: 'On it' }, 'Comment on g/r#7 "Fix login"'],
    [{ action: 'assign' }, 'Assign yourself to g/r#7 "Fix login"'],
    [{ action: 'link', mr: '!268' }, 'Link merge request !268 to g/r#7 "Fix login"']
  ]) {
    const next = actions.preview({ key: 'g/r#7', ...input });
    assert.equal(next.summary, summary);
    await actions.perform(next.confirm);
  }
  assert.deepEqual(sent.map((call) => call[0]), ['move', 'comment', 'assign', 'link']);
  assert.equal(readAudit(dir).length, 4);
});

test('a forged, edited or expired confirmation is refused and nothing is sent', async () => {
  const dir = home();
  const { actions, sent, clock } = actionsFor(dir);
  await assert.rejects(actions.perform('nope'), (error) => error.code === 'CONFIRM_REQUIRED');
  const preview = actions.preview({ key: 'g/r#7', action: 'comment', text: 'hello' });
  const [body, signature] = preview.confirm.split('.');
  const edited = Buffer.from(Buffer.from(body, 'base64url').toString().replace('hello', 'close this')).toString('base64url');
  await assert.rejects(actions.perform(`${edited}.${signature}`), (error) => error.code === 'CONFIRM_REQUIRED');
  clock.t += 11 * 60_000;
  await assert.rejects(actions.perform(preview.confirm), (error) => error.code === 'CONFIRM_EXPIRED');
  assert.equal(sent.length, 0);
  assert.throws(() => actions.preview({ key: 'g/r#7', action: 'close' }), (error) => error.code === 'INVALID_ACTION', 'closing a card is not an action Studio offers');
  assert.throws(() => actions.preview({ key: 'g/r#7', action: 'comment', text: '  ' }), /needs text/);
  assert.throws(() => actions.preview({ key: 'x#1', action: 'assign' }), (error) => error.code === 'CARD_NOT_FOUND');
});

test('a failed GitLab write is audited as failed and the error reaches the caller', async () => {
  const dir = home();
  const { actions } = actionsFor(dir, { fail: Object.assign(new Error('glab is not signed in'), { code: 'GLAB_AUTH' }) });
  await assert.rejects(actions.perform(actions.preview({ key: 'g/r#7', action: 'comment', text: 'x' }).confirm), /not signed in/);
  const [entry] = readAudit(dir);
  assert.equal(entry.ok, false);
  assert.match(entry.error, /not signed in/);
});

test('project scan lists git repos under the scan roots, skips registered ones and does not descend into repos', () => {
  const dir = home();
  const root = path.join(dir, 'Development');
  for (const repo of ['work/app-a', 'work/app-b', 'work/app-a/packages/inner', 'side/node_modules/dep']) fs.mkdirSync(path.join(root, repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, 'work/app-b/.ai-engineering-loop'));
  const registered = new Set([fs.realpathSync(path.join(root, 'work/app-b'))]);
  const found = scanProjects(dir, { registered });
  assert.deepEqual(found.map((item) => [path.relative(root, item.path).split(path.sep).join('/'), item.initialized]), [['work/app-a', false]]);
  const custom = home({ studio: { scanRoots: ['~/code'] } });
  fs.mkdirSync(path.join(custom, 'code', 'x', '.git'), { recursive: true });
  assert.deepEqual(scanProjects(custom).map((item) => item.name), ['x']);
});

test('ael init runs in the background for a git folder and reports its status', () => {
  const dir = home();
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  assert.throws(() => checkInitPath('relative/path'), (error) => error.code === 'INVALID_PATH');
  assert.throws(() => checkInitPath(path.join(dir, 'missing')), /not found/);
  assert.throws(() => checkInitPath(dir), /no \.git/);
  const spawned = [];
  const children = [];
  const run = (file, args, options) => {
    spawned.push({ file, args, cwd: options.cwd });
    const child = new EventEmitter();
    children.push(child);
    return child;
  };
  const jobs = createInitJobs({ home: dir, cli: '/pkg/bin/ai-engineering-loop.js', node: '/usr/bin/node', run });
  const job = jobs.start(repo);
  assert.equal(job.status, 'running');
  assert.deepEqual(spawned, [{ file: '/usr/bin/node', args: ['/pkg/bin/ai-engineering-loop.js', 'init'], cwd: fs.realpathSync(repo) }]);
  assert.equal(jobs.start(repo).id, job.id, 'a second click does not start a second init');
  children[0].emit('exit', 0);
  assert.equal(jobs.list()[0].status, 'done');
});

test('DA-01: a confirmation sends once; a double click or replay is refused', async () => {
  const dir = home();
  const { actions, sent } = actionsFor(dir);
  const preview = actions.preview({ key: 'g/r#7', action: 'comment', text: 'Once only' });
  await actions.perform(preview.confirm);
  await assert.rejects(actions.perform(preview.confirm), (error) => error.code === 'CONFIRM_USED');
  assert.equal(sent.length, 1);
});

test('DA-02: moving a card takes exactly one column, and only a configured column when the project lists them', () => {
  const dir = home();
  const { actions } = actionsFor(dir);
  assert.throws(() => actions.preview({ key: 'g/r#7', action: 'move', to: 'Done,security' }), (error) => error.code === 'INVALID_ACTION' && /one column/.test(error.message));
  const sent = [];
  const listed = createCardActions({
    home: dir,
    gitlab: { moveColumn: async (...args) => sent.push(args) },
    secret: 's',
    inbox: { card: () => ({ ...CARD, columns: ['To Do', 'Doing'] }) }
  });
  assert.throws(() => listed.preview({ key: 'g/r#7', action: 'move', to: 'Security' }), /not one of this project's columns/);
  assert.equal(listed.preview({ key: 'g/r#7', action: 'move', to: 'Doing' }).payload.to, 'Doing');
  const cased = createCardActions({ home: dir, gitlab: {}, secret: 's', inbox: { card: () => ({ ...CARD, labels: ['Ready to review'], column: 'Ready to Review', columns: ['Ready to Review', 'In QA'] }) } });
  assert.equal(cased.preview({ key: 'g/r#7', action: 'move', to: 'In QA' }).payload.from, 'Ready to review', 'the label is removed as the card spells it');
});

test('DA-03: the confirmation binds the GitLab host; a card that moved hosts must be previewed again', async () => {
  const dir = home();
  let host = 'gl.test';
  const sent = [];
  const actions = createCardActions({ home: dir, gitlab: { comment: async (...args) => sent.push(args) }, secret: 's', inbox: { card: () => ({ ...CARD, host }) } });
  const preview = actions.preview({ key: 'g/r#7', action: 'comment', text: 'x' });
  host = 'other.test';
  await assert.rejects(actions.perform(preview.confirm), /changed since the preview/);
  assert.equal(sent.length, 0);
});

test('DA-05: a GitLab write that landed is reported as done even if the audit file cannot be written', async () => {
  const dir = home();
  const { actions, sent } = actionsFor(dir);
  fs.mkdirSync(auditFile(dir), { recursive: true });
  const result = await actions.perform(actions.preview({ key: 'g/r#7', action: 'assign' }).confirm);
  assert.equal(result.ok, true);
  assert.equal(result.audited, false);
  assert.equal(sent.length, 1);
});
