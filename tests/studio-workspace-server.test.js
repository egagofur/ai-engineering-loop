'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRun } = require('../lib/run-state.js');
const { setRunCard } = require('../lib/run-card.js');
const { createStudioServer } = require('../lib/studio-server.js');

const TOKEN = 'workspace-test-token';
const tempDir = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

function fixture() {
  const home = tempDir('ael-ws-home-');
  const work = tempDir('ael-ws-work-');
  const root = path.join(work, 'backend');
  fs.mkdirSync(path.join(root, '.ai-engineering-loop', 'runs'), { recursive: true });
  fs.mkdirSync(path.join(home, '.ai-engineering-loop'), { recursive: true });
  fs.writeFileSync(path.join(home, '.ai-engineering-loop', 'projects.json'), JSON.stringify({ schemaVersion: 1, projects: [{ path: root }] }));
  fs.writeFileSync(path.join(home, '.ai-engineering-loop', 'config.json'), JSON.stringify({ studioActor: 'Ega' }));
  return { home, root, work };
}

function fakeGitlab(issues) {
  const writes = [];
  return {
    writes,
    assignedIssues: async (host, project) => issues.map((issue) => ({ key: `${project}#${issue.iid}`, project, iid: issue.iid, title: issue.title, labels: issue.labels || [], updatedAt: '2026-11-29T00:00:00Z' })),
    comment: async (...args) => writes.push(['comment', ...args]),
    moveColumn: async (...args) => writes.push(['move', ...args]),
    assignSelf: async (...args) => writes.push(['assign', ...args]),
    linkMr: async (...args) => writes.push(['link', ...args])
  };
}

async function withStudio(options, operation) {
  const studio = createStudioServer({ token: TOKEN, pollMs: 60_000, inboxPollMs: 0, ...options });
  await new Promise((resolve) => studio.server.listen(0, '127.0.0.1', resolve));
  try {
    await operation(`http://127.0.0.1:${studio.server.address().port}`);
  } finally {
    await studio.close();
  }
}

const api = (base, route, body) => fetch(`${base}${route}`, {
  method: body ? 'POST' : 'GET',
  headers: { 'x-ael-studio-token': TOKEN, ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined
}).then(async (response) => ({ status: response.status, body: await response.json() }));

test('the run log, the inbox and card links come from one Studio session', async () => {
  const { home, root } = fixture();
  createRun(root, { runId: 'run-1', task: 'Fix invoice export (Refs #197)', now: new Date('2026-11-27T02:00:00Z') });
  createRun(root, { runId: 'run-2', task: 'Retry invoice export', now: new Date('2026-11-28T02:00:00Z') });
  setRunCard(root, 'run-2', { iid: 197, project: 'g/backend' });
  const gitlab = fakeGitlab([{ iid: 197, title: 'Invoice export', labels: ['Doing'] }, { iid: 300, title: 'Untouched card' }]);
  await withStudio({ home, gitlab, remote: () => ({ host: 'gl.test', project: 'g/backend' }) }, async (base) => {
    const runs = await api(base, '/api/runs');
    assert.equal(runs.status, 200);
    assert.deepEqual(runs.body.runs.map((run) => [run.runId, run.card.key, run.card.source, run.projectName.split('/').pop()]), [
      ['run-2', 'g/backend#197', 'explicit', 'backend'],
      ['run-1', 'g/backend#197', 'inferred', 'backend']
    ]);
    const refreshed = await api(base, '/api/inbox/refresh', {});
    const cards = Object.fromEntries(refreshed.body.inbox.cards.map((card) => [card.iid, card.runs.length]));
    assert.deepEqual(cards, { 197: 2, 300: 0 }, 'a card worked twice shows both Runs');
    assert.equal((await api(base, '/api/runs?limit=1')).body.runs.length, 1);
  });
});

test('a card action needs the preview token; the write is audited', async () => {
  const { home } = fixture();
  const gitlab = fakeGitlab([{ iid: 7, title: 'Fix login', labels: ['To Do'] }]);
  await withStudio({ home, gitlab, remote: () => ({ host: 'gl.test', project: 'g/backend' }) }, async (base) => {
    await api(base, '/api/inbox/refresh', {});
    const refused = await api(base, '/api/cards/action', { confirm: 'forged.token' });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.code, 'CONFIRM_REQUIRED');
    const preview = await api(base, '/api/cards/preview', { key: 'g/backend#7', action: 'comment', text: 'Picking this up' });
    assert.equal(preview.body.preview.summary, 'Comment on g/backend#7 "Fix login"');
    assert.equal(gitlab.writes.length, 0);
    const done = await api(base, '/api/cards/action', { confirm: preview.body.preview.confirm });
    assert.equal(done.status, 200);
    assert.deepEqual(gitlab.writes, [['comment', 'gl.test', 'g/backend', 7, 'Picking this up']]);
    const audit = await api(base, '/api/audit');
    assert.equal(audit.body.entries[0].summary, 'Comment on g/backend#7 "Fix login"');
    assert.equal(audit.body.entries[0].actor, 'Ega');
    const unknown = await api(base, '/api/cards/preview', { key: 'g/backend#999', action: 'assign' });
    assert.equal(unknown.status, 404);
  });
});

test('adding a project: candidates come from the scan roots and init runs as a background job', async () => {
  const { home, work } = fixture();
  fs.mkdirSync(path.join(work, 'new-app', '.git'), { recursive: true });
  fs.writeFileSync(path.join(home, '.ai-engineering-loop', 'config.json'), JSON.stringify({ studioActor: 'Ega', studio: { scanRoots: [work] } }));
  const started = [];
  const initJobs = { start: (target) => { started.push(target); return { id: 'j1', path: target, status: 'running' }; }, list: () => [] };
  await withStudio({ home, gitlab: fakeGitlab([]), remote: () => null, initJobs }, async (base) => {
    const candidates = await api(base, '/api/projects/candidates');
    assert.deepEqual(candidates.body.candidates.map((item) => item.name), ['new-app'], 'registered projects are not offered again');
    const job = await api(base, '/api/projects/init', { path: path.join(work, 'new-app') });
    assert.equal(job.body.job.status, 'running');
    assert.deepEqual(started, [path.join(work, 'new-app')]);
  });
});

test('specbooks: add, list, read a document with its linked cards and backlinks, search; unknown paths refused', async () => {
  const { home, work } = fixture();
  const specs = path.join(work, 'backend', 'team-specs');
  fs.mkdirSync(path.join(specs, 'specs', 'fsd'), { recursive: true });
  fs.writeFileSync(path.join(specs, 'specs', 'fsd', 'invoice-export.md'), '# Invoice Export\n\n## 1. Overview\n\nText.\n');
  fs.writeFileSync(path.join(specs, 'specs', 'fsd', 'gap-review.md'), '# Gap Review\n\nSee specs/fsd/invoice-export.md\n');
  fs.writeFileSync(path.join(specs, 'specs', 'fsd', 'other.md'), '# Other\n');
  const gitlab = fakeGitlab([{ iid: 197, title: '[BE] Invoice Export: import columns' }]);
  await withStudio({ home, gitlab, remote: () => ({ host: 'gl.test', project: 'g/backend' }) }, async (base) => {
    const candidates = await api(base, '/api/specbooks/candidates');
    assert.deepEqual(candidates.body.candidates.map((item) => item.name), ['team-specs'], 'spec folders inside registered projects are offered');
    const added = await api(base, '/api/specbooks', { path: specs });
    assert.equal(added.body.specbook.id, 'team-specs');
    const list = await api(base, '/api/specbooks');
    assert.equal(list.body.specbooks[0].docs.length, 3);
    const inbox = await api(base, '/api/inbox/refresh', {});
    assert.deepEqual(inbox.body.inbox.cards[0].specs.map((spec) => spec.path), ['specs/fsd/invoice-export.md'], 'a card links to its spec');
    const doc = await api(base, `/api/specbooks/team-specs/doc?path=${encodeURIComponent('specs/fsd/invoice-export.md')}`);
    assert.equal(doc.body.doc.title, 'Invoice Export');
    assert.deepEqual(doc.body.doc.cards.map((card) => card.iid), [197]);
    assert.deepEqual(doc.body.doc.backlinks.map((link) => link.path), ['specs/fsd/gap-review.md']);
    assert.equal((await api(base, `/api/specbooks/team-specs/doc?path=${encodeURIComponent('../../../etc/passwd')}`)).status, 404);
    assert.equal((await api(base, '/api/specbooks/nope/doc?path=x')).status, 404);
    const hits = await api(base, '/api/specbooks/team-specs/search?q=invoice');
    assert.equal(hits.body.hits[0].path, 'specs/fsd/invoice-export.md');
  });
});
