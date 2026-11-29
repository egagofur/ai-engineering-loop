// One reactive store for the whole Studio. Pages read from it; only the
// functions here talk to the server.
import { fetchInbox, fetchMe, fetchPins, fetchProjects, fetchRunLog, freezeGoal, markInboxRead, refreshInbox, saveActor, setPin } from '../js/api.js';

export const studio = $state({
  projects: [],
  loaded: false,
  live: 'connecting',
  me: { actor: null, actorValid: false },
  pinned: [],
  inbox: { cards: [], events: [], unread: 0, errors: [], polledAt: null },
  inboxLoaded: false,
  runs: [],
  runsLoaded: false,
  now: Date.now(),
  toasts: [],
  layer: null,
  finder: false,
  theme: 'system'
});

let toastId = 0;
export function toast(message, { tone = 'good', ms = 4200 } = {}) {
  const id = ++toastId;
  studio.toasts = [...studio.toasts, { id, message, tone }];
  setTimeout(() => dismissToast(id), ms);
}

export function dismissToast(id) {
  studio.toasts = studio.toasts.filter((item) => item.id !== id);
}

export function openLayer(layer) {
  studio.layer = layer;
}

export function closeLayer() {
  studio.layer = null;
}

export async function loadProjects() {
  try {
    studio.projects = await fetchProjects();
    studio.loaded = true;
  } catch (error) {
    studio.live = 'offline';
  }
}

export async function loadInbox({ refresh = false } = {}) {
  try {
    studio.inbox = refresh ? await refreshInbox() : await fetchInbox();
    studio.inboxLoaded = true;
  } catch (error) {
    if (refresh) toast(error.message, { tone: 'bad' });
  }
}

export async function readInbox(ids = null) {
  studio.inbox = await markInboxRead(ids);
}

export async function loadRuns() {
  try {
    studio.runs = await fetchRunLog();
    studio.runsLoaded = true;
  } catch (error) {
    toast(error.message, { tone: 'bad' });
  }
}

export async function loadPins() {
  try {
    studio.pinned = await fetchPins();
  } catch {
    studio.pinned = [];
  }
}

export async function togglePin(projectId) {
  const on = !studio.pinned.includes(projectId);
  studio.pinned = on ? [projectId, ...studio.pinned] : studio.pinned.filter((id) => id !== projectId);
  try {
    studio.pinned = await setPin(projectId, on);
  } catch (error) {
    toast(error.message, { tone: 'bad' });
    await loadPins();
  }
}

export const isPinned = (projectId) => studio.pinned.includes(projectId);

// Pinned projects first (in pin order), the rest keep their order.
export function pinnedFirst(list, idOf = (item) => item.id) {
  const rank = (item) => {
    const at = studio.pinned.indexOf(idOf(item));
    return at < 0 ? Infinity : at;
  };
  return [...list].map((item, index) => ({ item, index })).sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index).map(({ item }) => item);
}

export async function loadMe() {
  try {
    studio.me = await fetchMe();
  } catch {
    studio.me = { actor: null, actorValid: false };
  }
}

export async function setActor(name) {
  studio.me = await saveActor(name);
}

export async function freeze(projectId, runId, goalHash) {
  const result = await freezeGoal(projectId, runId, goalHash);
  toast(result.alreadyFrozen ? 'This Goal was already frozen in the agent host.' : `Goal frozen as ${studio.me.actor}.`);
  await Promise.all([loadProjects(), loadRuns()]);
  return result;
}

export function connect() {
  const source = new EventSource('/api/events');
  source.addEventListener('open', () => { studio.live = 'live'; });
  source.addEventListener('projects', (event) => {
    studio.live = 'live';
    try {
      studio.projects = JSON.parse(event.data).projects || [];
      studio.loaded = true;
    } catch {}
  });
  source.addEventListener('inbox', () => loadInbox());
  source.addEventListener('error', () => {
    studio.live = source.readyState === EventSource.CLOSED ? 'offline' : 'reconnecting';
  });
  const tick = setInterval(() => { studio.now = Date.now(); }, 30_000);
  return () => {
    source.close();
    clearInterval(tick);
  };
}

// Waits across every project and worktree Run, oldest first.
export function waits(projects) {
  const list = [];
  for (const project of projects || []) {
    const runs = [project.run && { ...project.run, targetId: project.id }, ...(project.worktreeRuns || []).map((run) => ({ ...run, targetId: run.worktreeId }))].filter(Boolean);
    for (const run of runs) {
      if (run.waiting) list.push({ project, run, since: Date.parse(run.waiting.since) || 0 });
    }
  }
  return list.sort((a, b) => a.since - b.since);
}

export function liveRuns(projects) {
  const finished = new Set(['REPORTED', 'DELIVERED', 'CANCELLED', 'ESCALATED']);
  const list = [];
  for (const project of projects || []) {
    if (project.run && !finished.has(project.run.state)) list.push({ project, run: project.run, targetId: project.id });
    for (const run of project.worktreeRuns || []) if (!finished.has(run.state)) list.push({ project, run, targetId: run.worktreeId });
  }
  return list;
}
