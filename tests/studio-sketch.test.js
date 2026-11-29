'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');
const { createRun } = require('../lib/run-state.js');
const { saveGoalDraft, loadGoalDraft } = require('../lib/goal-runtime.js');
const { createStudioServer } = require('../lib/studio-server.js');
const { projectId } = require('../lib/studio/instance.js');

const TOKEN = 'sketch-test-token';
const studio = path.join(__dirname, '..', 'studio');
const load = (file) => import(pathToFileURL(path.join(studio, 'js', file)).href);

const FLOW = [
  { from: 'Paid', event: 'cancel', to: 'Cancelled', effects: [{ text: 'refund', ac: 'AC-1' }, { text: 'points?' }] },
  { from: 'Paid', event: 'ship', to: 'Shipped', hotspot: true },
  { from: 'Shipped', event: 'deliver', to: 'Done', effects: [{ text: 'email' }] }
];

function setup({ flow = FLOW, workflow = null } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ael-sketch-')));
  const home = path.join(base, 'home');
  const root = path.join(base, 'repo');
  fs.mkdirSync(path.join(home, '.ai-engineering-loop'), { recursive: true });
  fs.mkdirSync(path.join(root, '.ai-engineering-loop', 'runs'), { recursive: true });
  fs.writeFileSync(path.join(home, '.ai-engineering-loop', 'projects.json'), JSON.stringify({ schemaVersion: 1, projects: [{ path: root }] }));
  fs.writeFileSync(path.join(home, '.ai-engineering-loop', 'config.json'), JSON.stringify({ studioActor: 'Ega' }));
  if (workflow) fs.writeFileSync(path.join(root, '.ai-engineering-loop', 'workflow.md'), workflow);
  const runId = 'run-sketch';
  createRun(root, { runId, task: 'cancel orders' });
  const goal = {
    schemaVersion: 1,
    runId,
    objective: 'Cancel paid orders',
    acceptanceCriteria: [{ id: 'AC-1', statement: 'cancel works', evidenceRequired: 'test', failureCases: ['shipped order cancels'] }],
    ...(flow ? { flowSubject: 'order', flow } : {})
  };
  saveGoalDraft(root, runId, goal, { actor: 'agent', expectedRevision: 0 });
  return { home, root, runId, id: projectId(root), hash: loadGoalDraft(root, runId).metadata.contentHash };
}

async function withStudio(home, operation) {
  const instance = createStudioServer({ home, token: TOKEN, pollMs: 60_000 });
  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  try {
    await operation(`http://127.0.0.1:${instance.server.address().port}`);
  } finally {
    await instance.close();
  }
}

const get = (base, route, headers = { 'x-ael-studio-token': TOKEN }) => fetch(`${base}${route}`, { headers });

test('the goal diagram route renders the draft under its own sandboxed CSP and never writes a file', async () => {
  const { home, root, runId, id } = setup();
  await withStudio(home, async (base) => {
    const route = `/api/projects/${id}/runs/${runId}/goal/diagram`;
    assert.equal((await get(base, `${route}?view=state`, {})).status, 401, 'needs the Studio session');
    for (const view of ['state', 'storyboard', 'lanes']) {
      const response = await get(base, `${route}?view=${view}`);
      assert.equal(response.status, 200, view);
      assert.match(response.headers.get('content-type'), /^text\/html/);
      const html = await response.text();
      assert.match(html, /Cancel paid orders/);
      assert.doesNotMatch(html, /<script|\sstyle="|\son[a-z]+="/, 'no scripts or inline style attributes');
      const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
      const hash = crypto.createHash('sha256').update(style).digest('base64');
      const csp = response.headers.get('content-security-policy');
      assert.equal(csp, `default-src 'none'; style-src 'sha256-${hash}'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox`);
    }
    assert.equal((await get(base, `${route}?view=state`)).headers.get('cache-control'), 'no-store');
    const detail = (await (await get(base, `/api/projects/${id}/runs/${runId}`)).json()).detail;
    assert.ok(detail.goalHash);
    const cached = await get(base, `${route}?view=state&rev=${encodeURIComponent(detail.goalHash)}`);
    assert.equal(cached.status, 200);
    assert.equal(cached.headers.get('cache-control'), 'private, max-age=3600, immutable', 'a URL pinned to the current draft hash is cacheable');
    assert.equal((await get(base, `${route}?view=state&rev=stale`)).headers.get('cache-control'), 'no-store', 'a stale hash is never cached');
    assert.equal((await get(base, `${route}?view=gantt`)).status, 400);
    assert.equal((await get(base, route)).status, 400);
    assert.equal((await get(base, `/api/projects/${id}/runs/nope-run/goal/diagram?view=state`)).status, 404);
    assert.equal((await get(base, `/api/projects/missing/runs/${runId}/goal/diagram?view=state`)).status, 404);
    assert.equal((await fetch(`${base}${route}?view=state`, { method: 'POST', headers: { 'x-ael-studio-token': TOKEN, 'content-type': 'application/json' }, body: '{}' })).status, 405);
  });
  assert.equal(fs.existsSync(path.join(root, '.ai-engineering-loop', 'runs', runId, 'diagrams')), false, 'read-only: no diagrams folder');
});

test('the diagram route is 404 without a flow, without a draft, or with freeze_diagram off', async () => {
  const noFlow = setup({ flow: null });
  await withStudio(noFlow.home, async (base) => {
    const response = await get(base, `/api/projects/${noFlow.id}/runs/${noFlow.runId}/goal/diagram?view=state`);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).code, 'GOAL_DIAGRAM_NOT_FOUND');
  });
  const off = setup({ workflow: '# Workflow\n\n- **freeze_diagram**: off\n' });
  await withStudio(off.home, async (base) => {
    assert.equal((await get(base, `/api/projects/${off.id}/runs/${off.runId}/goal/diagram?view=state`)).status, 404);
    const detail = (await (await get(base, `/api/projects/${off.id}/runs/${off.runId}`)).json()).detail;
    assert.equal(detail.diagramOptions, undefined);
  });
  const empty = setup();
  createRun(empty.root, { runId: 'run-empty', task: 'nothing drafted' });
  await withStudio(empty.home, async (base) => {
    assert.equal((await get(base, `/api/projects/${empty.id}/runs/run-empty/goal/diagram?view=state`)).status, 404);
  });
});

test('the run detail carries diagramOptions and flow counts only while the draft waits for freeze', async () => {
  const { home, root, runId, id } = setup({ workflow: '# Workflow\n\n- **freeze_diagram**: lanes\n' });
  await withStudio(home, async (base) => {
    const detail = (await (await get(base, `/api/projects/${id}/runs/${runId}`)).json()).detail;
    assert.equal(detail.summary.waiting.kind, 'freeze');
    assert.equal(detail.summary.waiting.sketch, true);
    assert.deepEqual(detail.diagramOptions.map((option) => option.view), ['lanes', 'state', 'storyboard'], 'the project default comes first');
    assert.equal(detail.diagramOptions[0].recommended, true);
    assert.deepEqual(detail.flowCounts, { undecided: 3, hotspots: 1, sideEffects: 2 });
    const projects = (await (await get(base, '/api/projects')).json()).projects;
    assert.equal(projects[0].run.waiting.sketch, true);
  });
  const file = path.join(root, '.ai-engineering-loop', 'runs', runId, 'state.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...state, state: 'GOAL_FROZEN' }));
  await withStudio(home, async (base) => {
    const detail = (await (await get(base, `/api/projects/${id}/runs/${runId}`)).json()).detail;
    assert.equal(detail.summary.waiting, null);
    assert.equal(detail.diagramOptions, undefined);
    assert.equal(detail.flowCounts, undefined);
  });
});
