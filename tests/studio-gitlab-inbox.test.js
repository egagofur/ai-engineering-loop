'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createGitlab, parseRemote, columnOf, laneOf, workflowScope } = require('../lib/studio/gitlab.js');
const { createInbox, inboxFile } = require('../lib/studio/inbox.js');

function fakeGlab(routes) {
  const calls = [];
  const exec = async (file, args, options = {}) => {
    calls.push({ file, args, input: options.input });
    const target = args[args.length - 1];
    const method = args.includes('--method') ? args[args.indexOf('--method') + 1] : 'GET';
    const handler = routes[`${method} ${target.split('?')[0]}`];
    if (!handler) throw Object.assign(new Error('404 Not Found'), { stderr: '404 Not Found' });
    return JSON.stringify(typeof handler === 'function' ? handler(target, options.input) : handler);
  };
  return { exec, calls };
}

const issue = (iid, title, labels = [], updated = '2026-11-29T01:00:00Z') => ({ iid, title, labels, web_url: `https://gl.test/g/r/-/issues/${iid}`, updated_at: updated, created_at: updated });

test('remotes parse for https, ssh and scp forms; github is not a GitLab source', () => {
  assert.deepEqual(parseRemote('https://gitlab.example.com/acme/shop/backend-service.git'), { host: 'gitlab.example.com', project: 'acme/shop/backend-service' });
  assert.deepEqual(parseRemote('git@gitlab.example.com:team/web.git'), { host: 'gitlab.example.com', project: 'team/web' });
  assert.deepEqual(parseRemote('ssh://git@gl.test:2222/a/b/c.git'), { host: 'gl.test', project: 'a/b/c' });
  assert.equal(parseRemote('https://gl.test/only-one'), null);
  assert.equal(parseRemote('not a url'), null);
});

test('glab is called with an argument array, the host flag and a JSON body on stdin; no shell', async () => {
  const fake = fakeGlab({
    'GET user': { id: 182, username: 'ega', name: 'Ega' },
    'GET projects/g%2Fr/issues': (target) => {
      assert.match(target, /assignee_username=ega/);
      assert.match(target, /state=opened/);
      return [issue(7, 'Fix login', ['Doing'])];
    },
    'GET projects/g%2Fr/issues/7': { iid: 7, assignees: [{ id: 5 }] },
    'PUT projects/g%2Fr/issues/7': (target, input) => JSON.parse(input),
    'POST projects/g%2Fr/issues/7/notes': (target, input) => JSON.parse(input)
  });
  const gitlab = createGitlab({ exec: fake.exec });
  const issues = await gitlab.assignedIssues('gl.test', 'g/r');
  assert.deepEqual(issues.map((item) => [item.key, item.title, item.labels]), [['g/r#7', 'Fix login', ['Doing']]]);
  assert.deepEqual(fake.calls[0].args.slice(0, 3), ['api', '--hostname', 'gl.test']);
  assert.equal(fake.calls[0].file, 'glab');
  assert.deepEqual(await gitlab.comment('gl.test', 'g/r', 7, 'Looking at it'), { body: 'Looking at it' });
  const put = await gitlab.moveColumn('gl.test', 'g/r', 7, { from: 'To Do', to: 'Doing' });
  assert.deepEqual(put, { add_labels: 'Doing', remove_labels: 'To Do' });
  assert.deepEqual(await gitlab.assignSelf('gl.test', 'g/r', 7), { assignee_ids: [5, 182] }, 'assigning myself keeps the other assignees');
  assert.deepEqual(await gitlab.linkMr('gl.test', 'g/r', 7, 268), { body: 'Related to !268' });
  const write = fake.calls.find((call) => call.args.includes('PUT'));
  assert.ok(write.args.includes('--input') && write.args.includes('-'), 'bodies go through stdin, never the argument list');
  for (const call of fake.calls) assert.ok(call.args.every((arg) => typeof arg === 'string'));
});

test('glab failures become readable errors with the exact next command', async () => {
  const missing = createGitlab({ exec: async () => { throw Object.assign(new Error('spawn glab ENOENT'), { code: 'ENOENT' }); } });
  await assert.rejects(missing.me('gl.test'), (error) => error.code === 'GLAB_MISSING' && /glab auth login --hostname/.test(error.fix));
  const signedOut = createGitlab({ exec: async () => { throw Object.assign(new Error('exit 1'), { stderr: '401 Unauthorized' }); } });
  await assert.rejects(signedOut.me('gl.test'), (error) => error.code === 'GLAB_AUTH' && error.fix === 'glab auth login --hostname gl.test');
  assert.equal(columnOf({ labels: ['bug', 'Doing'] }, ['To Do', 'Doing']), 'Doing');
  assert.equal(columnOf({ labels: ['bug'] }, []), null);
});

function home(config = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-inbox-'));
  fs.mkdirSync(path.join(dir, '.ai-engineering-loop'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.ai-engineering-loop', 'config.json'), JSON.stringify(config));
  return dir;
}

function inboxWith({ issues, config = {}, start = Date.parse('2026-11-29T01:00:00Z') }) {
  const clock = { t: start };
  const notices = [];
  const queries = [];
  const gitlab = {
    assignedIssues: async (host, project, options) => {
      queries.push(options.updatedAfter);
      return issues.list.map((item) => ({ key: `${project}#${item.iid}`, project, iid: item.iid, title: item.title, labels: item.labels || [], updatedAt: item.updated || null }));
    }
  };
  const dir = home(config);
  const inbox = createInbox({
    home: dir,
    gitlab,
    notify: (title, body) => notices.push(`${title} | ${body}`),
    projects: () => [{ id: 'p1', name: 'backend', path: '/repo/backend' }, { id: 'p1-wt', name: 'backend', path: '/repo/backend-wt' }, { id: 'p2', name: 'site', path: '/repo/site' }],
    remote: (root) => (root === '/repo/site' ? null : { host: 'gl.test', project: 'g/r' }),
    now: () => clock.t
  });
  return { inbox, notices, queries, clock, dir };
}

test('the first poll seeds silently; later new cards notify; worktrees of one repo poll once', async () => {
  const issues = { list: [{ iid: 1, title: 'Existing card' }] };
  const { inbox, notices, queries, clock } = inboxWith({ issues });
  await inbox.poll();
  assert.deepEqual(notices, [], 'cards already assigned when Studio first starts are not news');
  assert.equal(queries.length, 1, 'two checkouts of the same repo are one source; a repo without a GitLab remote is skipped');
  assert.equal(queries[0], null, 'the first poll reads everything');
  issues.list.push({ iid: 2, title: 'Fresh card' });
  clock.t += 120_000;
  const { events } = await inbox.poll();
  assert.deepEqual(events.map((event) => [event.kind, event.key]), [['new', 'g/r#2']]);
  assert.deepEqual(notices, ['AEL: backend | New card: Fresh card']);
  assert.equal(queries[1], '2026-11-29T00:58:00.000Z', 'later polls ask only for cards updated since the last poll (with overlap)');
  const snapshot = inbox.snapshot();
  assert.equal(snapshot.unread, 1);
  assert.deepEqual(snapshot.cards.map((card) => card.key).sort(), ['g/r#1', 'g/r#2']);
  assert.equal(inbox.markRead().unread, 0);
});

test('cards moved into a watched column notify; cards outside watched columns stay quiet', async () => {
  const issues = { list: [{ iid: 3, title: 'Backlog item', labels: ['Backlog'] }] };
  const { inbox, notices, clock } = inboxWith({ issues, config: { studio: { gitlab: { projects: { 'g/r': { columns: ['To Do', 'Doing'] } } } } } });
  await inbox.poll();
  issues.list.push({ iid: 4, title: 'Not mine yet', labels: ['Backlog'] });
  clock.t += 120_000;
  await inbox.poll();
  assert.deepEqual(notices, [], 'a new card outside the watched columns is not news');
  issues.list[0].labels = ['To Do'];
  clock.t += 120_000;
  const { events } = await inbox.poll();
  assert.deepEqual(events.map((event) => [event.kind, event.from, event.column]), [['moved', null, 'To Do']]);
  assert.deepEqual(notices, ['AEL: backend | Moved to To Do: Backlog item']);
});

test('after Studio was off, the catch-up sends one summary notification', async () => {
  const issues = { list: [] };
  const { inbox, notices, clock, dir } = inboxWith({ issues });
  await inbox.poll();
  for (let iid = 10; iid < 13; iid += 1) issues.list.push({ iid, title: `Card ${iid}` });
  clock.t += 6 * 60 * 60_000;
  await inbox.poll();
  assert.equal(notices.length, 1);
  assert.match(notices[0], /^AEL: GitLab \| 3 new cards since /);
  const saved = JSON.parse(fs.readFileSync(inboxFile(dir), 'utf8'));
  assert.equal(saved.events.length, 3, 'events survive a restart');
  if (process.platform !== 'win32') assert.equal((fs.statSync(inboxFile(dir)).mode & 0o777), 0o600, 'the inbox file is private');
});

test('a GitLab error is kept per source with its fix, and polling can be switched off', async () => {
  const dir = home();
  const inbox = createInbox({
    home: dir,
    gitlab: { assignedIssues: async () => { throw Object.assign(new Error('glab is not signed in to gl.test'), { code: 'GLAB_AUTH', fix: 'glab auth login --hostname gl.test' }); } },
    projects: () => [{ id: 'p', name: 'p', path: '/r' }],
    remote: () => ({ host: 'gl.test', project: 'g/r' })
  });
  await inbox.poll();
  assert.deepEqual(inbox.snapshot().errors.map((error) => [error.source, error.code, error.fix]), [['gl.test/g/r', 'GLAB_AUTH', 'glab auth login --hostname gl.test']]);
  const off = home({ studio: { gitlab: { enabled: false } } });
  let called = false;
  const quiet = createInbox({ home: off, gitlab: { assignedIssues: async () => { called = true; return []; } }, projects: () => [{ id: 'p', name: 'p', path: '/r' }], remote: () => ({ host: 'gl.test', project: 'g/r' }) });
  await quiet.poll();
  assert.equal(called, false);
});

test('DA-04: assigned issues follow every page, and cards of projects that are gone are dropped', async () => {
  const pages = [];
  const fake = fakeGlab({
    'GET user': { id: 1, username: 'ega' },
    'GET projects/g%2Fr/issues': (target) => {
      const page = Number(new URL(`https://x/${target}`).searchParams.get('page'));
      pages.push(page);
      return page === 1 ? Array.from({ length: 100 }, (_, i) => issue(i + 1, `Card ${i + 1}`)) : [issue(101, 'Card 101')];
    }
  });
  const issues = await createGitlab({ exec: fake.exec }).assignedIssues('gl.test', 'g/r');
  assert.equal(issues.length, 101);
  assert.deepEqual(pages, [1, 2]);
  const dir = home();
  let remote = { host: 'gl.test', project: 'g/r' };
  const inbox = createInbox({ home: dir, gitlab: { assignedIssues: async (host, project) => [{ key: `${project}#1`, project, iid: 1, title: 'x', labels: [] }] }, projects: () => [{ id: 'p', name: 'p', path: '/r' }], remote: () => remote });
  await inbox.poll();
  assert.equal(inbox.snapshot().cards.length, 1);
  remote = null;
  await createInbox({ home: dir, gitlab: { assignedIssues: async () => [] }, projects: () => [{ id: 'p', name: 'p', path: '/r' }], remote: () => remote }).poll();
  assert.equal(JSON.parse(fs.readFileSync(inboxFile(dir), 'utf8')).cards['g/r#1'], undefined, 'a project that no longer has the remote stops showing its cards');
});

test('W-14: without configured columns, the GitLab board lists are the columns (cached), and they do not filter the inbox', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ael-board-')));
  fs.mkdirSync(path.join(dir, '.ai-engineering-loop'), { recursive: true });
  const clock = { t: Date.parse('2026-11-29T01:00:00Z') };
  let boardCalls = 0;
  const gitlab = {
    assignedIssues: async (host, project) => [
      { key: `${project}#1`, project, iid: 1, title: 'a', labels: ['bug', 'Doing'] },
      { key: `${project}#2`, project, iid: 2, title: 'b', labels: ['bug'] }
    ],
    boardColumns: async () => { boardCalls += 1; return ['To Do', 'Doing', 'Review']; }
  };
  const inbox = createInbox({ home: dir, gitlab, projects: () => [{ id: 'p', name: 'p', path: '/r' }], remote: () => ({ host: 'gl.test', project: 'g/r' }), now: () => clock.t });
  await inbox.poll();
  const cards = inbox.snapshot().cards.sort((a, b) => a.iid - b.iid);
  assert.deepEqual(cards.map((card) => [card.iid, card.column, card.watched]), [[1, 'Doing', true], [2, null, true]]);
  assert.deepEqual(cards[0].columns, ['To Do', 'Doing', 'Review']);
  clock.t += 120_000;
  await inbox.poll();
  assert.equal(boardCalls, 1, 'board lists are cached between polls');
  clock.t += 7 * 60 * 60_000;
  gitlab.boardColumns = async () => ['Backlog', 'bug'];
  gitlab.assignedIssues = async () => [];
  await inbox.poll();
  assert.deepEqual(inbox.snapshot().cards.map((card) => card.column), ['bug', 'bug'], 'cards not returned by an incremental poll still get the new columns');
});

test('W-14: board columns come from the project boards, else from the nearest parent group board', async () => {
  const lists = (...names) => [{ lists: names.map((name) => ({ label: { name } })) }];
  const own = createGitlab({ exec: fakeGlab({ 'GET projects/team%2Fapp%2Fapi/boards': lists('To Do', 'Doing') }).exec });
  assert.deepEqual(await own.boardColumns('gl.test', 'team/app/api'), ['To Do', 'Doing']);
  const fake = fakeGlab({ 'GET projects/team%2Fapp%2Fapi/boards': [], 'GET groups/team%2Fapp/boards': [], 'GET groups/team/boards': lists('Backlog', 'Ready to Test') });
  assert.deepEqual(await createGitlab({ exec: fake.exec }).boardColumns('gl.test', 'team/app/api'), ['Backlog', 'Ready to Test']);
  assert.deepEqual(fake.calls.map((call) => call.args[call.args.length - 1]), ['projects/team%2Fapp%2Fapi/boards', 'groups/team%2Fapp/boards', 'groups/team/boards']);
});

test('a card lands in a real column: board list, workflow label, known step, else its state', () => {
  const columns = ['Todo', 'Doing', 'Ready to Review'];
  assert.equal(columnOf({ labels: ['Ready to review'] }, columns), 'Ready to Review', 'labels match board lists without caring about case');
  const colors = { 'Ready to review': '#428bca', 'Ready to Test': '#69d100', 'workflow::QA': '#ff0000' };
  assert.deepEqual(laneOf({ labels: ['Bug', 'Ready to review'] }, { columns, colors }), { name: 'Ready to Review', source: 'board', color: '#428bca' });
  assert.deepEqual(laneOf({ labels: ['Bug', 'workflow::QA'] }, { columns: [], scope: 'workflow', colors }), { name: 'workflow::QA', source: 'scoped', color: '#ff0000' });
  assert.deepEqual(laneOf({ labels: ['bug', 'Ready to Test'] }, { columns: ['In Progress'], colors }), { name: 'Ready to Test', source: 'label', color: '#69d100' }, 'a common workflow step the board lacks');
  assert.deepEqual(laneOf({ labels: ['Waiting on vendor'] }, { known: new Set(['waitingonvendor']) }).source, 'label', 'a list on another project board counts as a step');
  assert.deepEqual(laneOf({ labels: ['Bug'] }, { columns }), { name: 'Open', source: 'state', color: null }, 'a type label is not a column');
  assert.deepEqual(laneOf({ labels: [], state: 'closed' }, {}).name, 'Closed');
  assert.equal(workflowScope([{ labels: ['priority::high', 'status::doing'] }, { labels: ['priority::low'] }]), 'status', 'a well-known workflow scope wins');
  assert.equal(workflowScope([{ labels: ['team::a'] }, { labels: ['team::b'] }]), 'team', 'else the scope most cards share');
  assert.equal(workflowScope([{ labels: ['team::a'] }, { labels: ['bug'] }]), null, 'one card is not a pattern');
});

test('the inbox snapshot gives each card a lane with its label colour, using every board it knows', async () => {
  const issues = { list: [{ iid: 1, title: 'Case', labels: ['doing'] }, { iid: 2, title: 'Elsewhere', labels: ['Bug', 'Ready to Test'] }, { iid: 3, title: 'Plain', labels: ['Bug'] }] };
  // Board lists and colours come from glab, read with the board cache.
  const dir = home();
  let colorCalls = 0;
  const box = createInbox({
    home: dir,
    gitlab: {
      assignedIssues: async (host, project) => issues.list.map((item) => ({ key: `${project}#${item.iid}`, project, iid: item.iid, title: item.title, labels: item.labels, state: 'opened' })),
      boardColumns: async () => ['To Do', 'Doing'],
      labelColors: async () => { colorCalls += 1; return { Doing: '#123456', 'Ready to Test': '#69d100' }; }
    },
    projects: () => [{ id: 'p1', name: 'backend', path: '/repo/backend' }],
    remote: () => ({ host: 'gl.test', project: 'g/r' })
  });
  await box.poll();
  await box.poll();
  assert.equal(colorCalls, 1, 'label colours are cached with the board lists');
  const lanes = box.snapshot().cards.sort((a, b) => a.iid - b.iid).map((card) => [card.iid, card.column, card.lane, card.laneSource, card.laneColor]);
  assert.deepEqual(lanes, [[1, 'Doing', 'Doing', 'board', '#123456'], [2, null, 'Ready to Test', 'label', '#69d100'], [3, null, 'Open', 'state', null]]);
});
