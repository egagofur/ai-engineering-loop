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
    assert.equal(JSON.stringify(candidates.body).includes(specs), false, 'suggestions carry a key, not the folder path');
    const added = await api(base, '/api/specbooks', { candidate: candidates.body.candidates[0].key });
    assert.equal(JSON.stringify(added.body).includes(work), false, 'the reply carries no absolute path');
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

test('W-16: cancelling a Run from Studio uses the abandon rules, records the human and is audited', async () => {
  const { projectId } = require('../lib/studio/instance.js');
  const { loadRun } = require('../lib/run-state.js');
  const { readAudit } = require('../lib/studio/workspace.js');
  const { home, root } = fixture();
  const old = new Date(Date.now() - 3 * 60 * 60_000);
  createRun(root, { runId: 'run-old', task: 'Stuck task', now: old });
  createRun(root, { runId: 'run-live', task: 'Busy task' });
  createRun(root, { runId: 'run-auto', task: 'Night task', mode: 'UNATTENDED', now: old });
  const id = projectId(root);
  await withStudio({ home }, async (base) => {
    const route = (runId) => `/api/projects/${id}/runs/${runId}/cancel`;
    const noReason = await api(base, route('run-old'), { reason: ' ' });
    assert.equal(noReason.status, 400);
    assert.equal(noReason.body.code, 'INVALID_ABANDON_REASON');

    const live = await api(base, route('run-live'), { reason: 'wrong task' });
    assert.equal(live.status, 409, 'a Run an agent touched minutes ago needs an explicit "cancel anyway"');
    assert.equal(live.body.code, 'RUN_LIVE');
    assert.equal(loadRun(root, 'run-live').state === 'CANCELLED', false);
    assert.equal((await api(base, route('run-live'), { reason: 'wrong task', forceLive: true })).status, 200);

    const auto = await api(base, route('run-auto'), { reason: 'not needed' });
    assert.equal(auto.status, 403);
    assert.equal(auto.body.code, 'UNATTENDED_REQUIRES_HUMAN');

    const done = await api(base, route('run-old'), { reason: 'card moved to next sprint' });
    assert.equal(done.status, 200);
    assert.equal(done.body.result.state, 'CANCELLED');
    assert.equal(done.body.result.by, 'Ega');
    assert.equal(loadRun(root, 'run-old').state, 'CANCELLED');
    const again = await api(base, route('run-old'), { reason: 'again' });
    assert.equal(again.body.code, 'RUN_ALREADY_FINISHED', 'a finished Run that waits for nothing has nothing to cancel');
    const { appendRunQuestion, listRunInteractions } = require('../lib/run-interactions.js');
    appendRunQuestion(root, 'run-old', { message: 'Rebase onto main?' });
    const dismissed = await api(base, route('run-old'), { reason: 'already merged' });
    assert.equal(dismissed.status, 200, 'a finished Run still waiting on a question: Cancel closes the wait');
    assert.equal(dismissed.body.result.dismissed, 1);
    assert.equal(listRunInteractions(root, 'run-old').pending.length, 0);
    assert.equal(loadRun(root, 'run-old').state, 'CANCELLED', 'the finished state is not touched');
  });
  assert.equal(readAudit(home).filter((entry) => entry.action === 'dismiss-wait').length, 1);
  const entries = readAudit(home).filter((entry) => entry.action === 'cancel-run');
  assert.deepEqual(entries.map((entry) => [entry.runId, entry.actor, entry.reason]), [['run-old', 'Ega', 'card moved to next sprint'], ['run-live', 'Ega', 'wrong task']]);
});

test('W-18: a specbook lists the projects it belongs to; a project can be linked and unlinked; paths stay on the server', async () => {
  const { projectId } = require('../lib/studio/instance.js');
  const { home, work, root } = fixture();
  const specs = path.join(work, 'shared-specs');
  fs.mkdirSync(specs, { recursive: true });
  fs.writeFileSync(path.join(specs, 'billing.md'), '# Billing\n');
  const id = projectId(root);
  await withStudio({ home }, async (base) => {
    await api(base, '/api/specbooks', { path: specs });
    const before = (await api(base, '/api/specbooks')).body.specbooks[0];
    assert.deepEqual(before.projects, [], 'a folder outside every project belongs to none until linked');
    const specbook = require('../lib/studio/specbook.js');
    assert.deepEqual(specbook.specbookFor(home, work, [work, root]).map((entry) => entry.id), ['shared-specs'], 'inside a registered parent folder');
    fs.mkdirSync(path.join(root, 'inner-specs'));
    fs.writeFileSync(path.join(root, 'inner-specs', 'a.md'), '# A\n');
    specbook.addSpecbook(home, path.join(root, 'inner-specs'));
    assert.deepEqual(specbook.specbookFor(home, work, [work, root]).map((entry) => entry.id), ['shared-specs'], 'a spec folder inside a deeper project belongs to that project, not to the parent folder');
    assert.equal(JSON.stringify(before).includes(specs), false, 'the specbook folder path is not sent to the browser');
    assert.equal((await api(base, '/api/specbooks/shared-specs/projects', { projectId: id })).status, 200);
    assert.deepEqual((await api(base, '/api/specbooks')).body.specbooks[0].projects, [id]);
    await api(base, '/api/specbooks/shared-specs/projects', { projectId: id, link: false });
    assert.deepEqual((await api(base, '/api/specbooks')).body.specbooks[0].projects, []);
    const inner = specbook.registry(home).find((entry) => entry.path.startsWith(root));
    specbook.linkProject(home, inner.id, root, false);
    assert.deepEqual(specbook.specbookFor(home, root, [work, root]).map((entry) => entry.id), [], 'DA-01: unlinking wins over "the folder sits inside the project"');
    specbook.addSpecbook(home, specs, { projects: [root] });
    assert.deepEqual(specbook.specbookFor(home, path.join(work, 'old', 'backend'), [path.join(work, 'old', 'backend'), root]).map((entry) => entry.id), [], 'DA-02: a project with the same folder name is not linked');
    assert.equal((await api(base, '/api/specbooks/shared-specs/projects', { projectId: 'ffffffffffff' })).status, 404);
    assert.equal((await api(base, '/api/specbooks/nope/projects', { projectId: id })).status, 404);
  });
});

test('W-10: /api/reports gives the eight metrics with sentences; export downloads CSV or Markdown', async () => {
  const { home, root } = fixture();
  createRun(root, { runId: 'run-r', task: 'Report me' });
  await withStudio({ home }, async (base) => {
    const report = await api(base, '/api/reports?weeks=4');
    assert.equal(report.status, 200);
    assert.equal(report.body.report.metrics.length, 8);
    assert.equal(report.body.report.weeks.length, 4);
    assert.ok(report.body.report.metrics.every((metric) => typeof metric.text === 'string'));
    const csv = await fetch(`${base}/api/reports/export?format=csv`, { headers: { 'x-ael-studio-token': TOKEN } });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-disposition'), /attachment; filename="ael-report-\d{4}-\d{2}-\d{2}\.csv"/);
    assert.match(await csv.text(), /^week_ending,leadTime,/);
    const md = await fetch(`${base}/api/reports/export`, { headers: { 'x-ael-studio-token': TOKEN } });
    assert.match(md.headers.get('content-type'), /text\/markdown/);
    assert.match(await md.text(), /^# AEL report/);
  });
});

test('W-11: /api/timeline lists projects with a plan and returns plan rows with actuals', async () => {
  const { projectId } = require('../lib/studio/instance.js');
  const { home, root } = fixture();
  const empty = await withStudio({ home }, async (base) => {
    const none = await api(base, '/api/timeline');
    assert.deepEqual([none.body.projects, none.body.timeline], [[], null]);
  });
  void empty;
  fs.writeFileSync(path.join(root, '.ai-engineering-loop', 'timeline.json'), JSON.stringify({ schemaVersion: 1, source: 'plan.xlsx', rows: [{ id: 'r1', task: 'Invoice export', start: '2026-11-02', end: '2026-11-06', card: 197 }] }));
  createRun(root, { runId: 'run-t', task: 'Invoice export (Refs #197)' });
  await withStudio({ home }, async (base) => {
    const body = (await api(base, '/api/timeline')).body;
    assert.deepEqual(body.projects.map((item) => item.id), [projectId(root)]);
    assert.equal(body.timeline.rows[0].match, 'card');
    assert.equal(body.timeline.rows[0].status, 'in_progress');
    assert.equal(body.timeline.rows[0].runs[0].projectId, projectId(root), 'a row links to its Runs for the drawer');
  });
});

test('W-12: run changes, the project ERD and the specbook overview are served; unknown .dbml paths are refused', async () => {
  const { projectId } = require('../lib/studio/instance.js');
  const { home, root, work } = fixture();
  createRun(root, { runId: 'run-d', task: 'Diagram me' });
  fs.writeFileSync(path.join(root, '.ai-engineering-loop', 'runs', 'run-d', 'diff.patch'), 'diff --git a/src/a.js b/src/a.js\n+x\n');
  fs.mkdirSync(path.join(root, 'db'));
  fs.writeFileSync(path.join(root, 'db', 'schema.dbml'), 'Table users { id int [pk] }\nTable posts { id int [pk]\n user_id int [ref: > users.id] }');
  const specs = path.join(work, 'specs-x');
  fs.mkdirSync(specs);
  fs.writeFileSync(path.join(specs, 'a.md'), '# A\n');
  const id = projectId(root);
  await withStudio({ home }, async (base) => {
    const changes = await api(base, `/api/projects/${id}/runs/run-d/changes`);
    assert.equal(changes.body.changes.totals.files, 1);
    const erd = await api(base, `/api/projects/${id}/erd`);
    assert.deepEqual([erd.body.files, erd.body.schema.tables.length, erd.body.schema.refs.length], [['db/schema.dbml'], 2, 1]);
    assert.equal((await api(base, `/api/projects/${id}/erd?file=${encodeURIComponent('../../etc/passwd')}`)).status, 404);
    await api(base, '/api/specbooks', { path: specs });
    const overview = await api(base, '/api/specbooks/specs-x/overview');
    assert.equal(overview.body.overview, null);
    assert.equal(overview.body.map.folders[0].docs, 1);
  });
});

test('pinned projects are stored in the user config, newest first; unknown ids are refused', async () => {
  const { projectId } = require('../lib/studio/instance.js');
  const { home, root } = fixture();
  const id = projectId(root);
  await withStudio({ home }, async (base) => {
    assert.deepEqual((await api(base, '/api/pins')).body.pinned, []);
    assert.deepEqual((await api(base, '/api/pins', { projectId: id })).body.pinned, [id]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, '.ai-engineering-loop', 'config.json'), 'utf8')).studio.pinned, [id]);
    assert.deepEqual((await api(base, '/api/pins', { projectId: id, pinned: false })).body.pinned, []);
    assert.equal((await api(base, '/api/pins', { projectId: 'ffffffffffff' })).status, 404);
  });
});
