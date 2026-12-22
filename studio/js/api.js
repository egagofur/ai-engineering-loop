export class StudioApiError extends Error {
  constructor(message, { status = 0, code = null, fix = null } = {}) {
    super(message);
    this.name = 'StudioApiError';
    this.status = status;
    this.code = code;
    this.fix = fix;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  const options = { method, credentials: 'same-origin', headers: { accept: 'application/json' } };
  if (body !== undefined) {
    options.headers['content-type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new StudioApiError('Studio is not reachable. Is `ael studio` still running?');
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || !payload || payload.ok === false) {
    const message = (payload && payload.error) || `Studio answered ${response.status}`;
    throw new StudioApiError(message, { status: response.status, code: payload && payload.code, fix: payload && payload.fix });
  }
  return payload;
}

const segment = (value) => encodeURIComponent(String(value));

export async function fetchProjects() {
  return (await request('/api/projects')).projects;
}

export async function fetchDetail(projectId, runId) {
  return (await request(`/api/projects/${segment(projectId)}/runs/${segment(runId)}`)).detail;
}

export function diagramUrl(projectId, runId, view, rev = null) {
  const base = `/api/projects/${segment(projectId)}/runs/${segment(runId)}/goal/diagram?view=${encodeURIComponent(view)}`;
  return rev ? `${base}&rev=${encodeURIComponent(rev)}` : base;
}

export async function fetchMe() {
  const { actor, actorValid, diners = [] } = await request('/api/me');
  return { actor, actorValid, diners: Array.isArray(diners) ? diners : [] };
}

export async function saveActor(actor) {
  const { actor: saved, actorValid, diners = [] } = await request('/api/me', { method: 'PUT', body: { actor } });
  return { actor: saved, actorValid, diners: Array.isArray(diners) ? diners : [] };
}

export async function freezeGoal(projectId, runId, expectedHash) {
  return request(`/api/projects/${segment(projectId)}/runs/${segment(runId)}/goal/freeze`, {
    method: 'POST',
    body: { expectedHash }
  });
}

export async function fetchRuns(projectId) {
  return (await request(`/api/projects/${segment(projectId)}/runs`)).runs;
}

export async function fetchRunLog({ project = null, limit = 300 } = {}) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (project) params.set('project', project);
  return (await request(`/api/runs?${params}`)).runs;
}

export async function fetchInbox() {
  return (await request('/api/inbox')).inbox;
}

export async function refreshInbox() {
  return (await request('/api/inbox/refresh', { method: 'POST', body: {} })).inbox;
}

export async function markInboxRead(ids = null) {
  return (await request('/api/inbox/read', { method: 'POST', body: ids ? { ids } : {} })).inbox;
}

export async function previewCardAction(input) {
  return (await request('/api/cards/preview', { method: 'POST', body: input })).preview;
}

export async function performCardAction(confirm) {
  return request('/api/cards/action', { method: 'POST', body: { confirm } });
}

export async function fetchAudit() {
  return (await request('/api/audit')).entries;
}

export async function fetchCandidates() {
  return (await request('/api/projects/candidates')).candidates;
}

export async function startInit(path) {
  return (await request('/api/projects/init', { method: 'POST', body: { path } })).job;
}

export async function fetchInitJobs() {
  return (await request('/api/projects/init')).jobs;
}

export async function fetchSpecbooks() {
  return (await request('/api/specbooks')).specbooks;
}

export async function fetchSpecCandidates() {
  return (await request('/api/specbooks/candidates')).candidates;
}

export async function addSpecbook(path, name = null, candidate = null) {
  return request('/api/specbooks', { method: 'POST', body: { ...(candidate ? { candidate } : { path }), ...(name ? { name } : {}) } });
}

export async function fetchSpecDoc(id, path) {
  return (await request(`/api/specbooks/${segment(id)}/doc?path=${encodeURIComponent(path)}`)).doc;
}

export async function searchSpecbook(id, q) {
  return (await request(`/api/specbooks/${segment(id)}/search?q=${encodeURIComponent(q)}`)).hits;
}

export async function cancelRun(projectId, runId, { reason, forceLive = false }) {
  return (await request(`/api/projects/${segment(projectId)}/runs/${segment(runId)}/cancel`, { method: 'POST', body: { reason, forceLive } })).result;
}

export async function linkSpecbook(id, projectId, link = true) {
  return request(`/api/specbooks/${segment(id)}/projects`, { method: 'POST', body: { projectId, link } });
}

export async function fetchReport({ project = null, weeks = 8 } = {}) {
  const params = new URLSearchParams({ weeks: String(weeks) });
  if (project) params.set('project', project);
  return (await request(`/api/reports?${params}`)).report;
}

export function reportExportUrl({ project = null, weeks = 8, format = 'md' } = {}) {
  const params = new URLSearchParams({ weeks: String(weeks), format });
  if (project) params.set('project', project);
  return `/api/reports/export?${params}`;
}

export async function fetchTimeline(project = null) {
  const params = project ? `?${new URLSearchParams({ project })}` : '';
  return request(`/api/timeline${params}`);
}

export async function fetchRunChanges(projectId, runId) {
  return (await request(`/api/projects/${segment(projectId)}/runs/${segment(runId)}/changes`)).changes;
}

export async function fetchErd(projectId, file = null) {
  return request(`/api/projects/${segment(projectId)}/erd${file ? `?${new URLSearchParams({ file })}` : ''}`);
}

export async function fetchSpecOverview(id) {
  return request(`/api/specbooks/${segment(id)}/overview`);
}

export async function fetchPins() {
  return (await request('/api/pins')).pinned;
}

export async function setPin(projectId, pinned) {
  return (await request('/api/pins', { method: 'POST', body: { projectId, pinned } })).pinned;
}

export async function fetchDrawings(projectId) {
  return request(`/api/projects/${segment(projectId)}/drawings`);
}

export async function fetchDrawingScene(projectId, key) {
  return (await request(`/api/projects/${segment(projectId)}/drawings/file?${new URLSearchParams({ key })}`)).scene;
}

export function drawingFileUrl(projectId, key) {
  return `/api/projects/${segment(projectId)}/drawings/file?${new URLSearchParams({ key })}`;
}

export async function fetchUsage({ project = null, days = 30 } = {}) {
  const params = new URLSearchParams({ days: String(days) });
  if (project) params.set('project', project);
  return (await request(`/api/usage?${params}`)).usage;
}

export async function fetchHealth() {
  return (await request('/api/health')).health;
}
