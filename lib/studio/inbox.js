'use strict';

// The GitLab inbox: cards assigned to me in every registered project, polled
// inside the Studio process. New cards and cards moved into a watched column
// become events; the OS is notified, and a long gap (Studio was off) gets one
// catch-up summary instead of a burst.

const fs = require('fs');
const path = require('path');
const { readUserConfig, userStateDir } = require('../user-state.js');
const { writePrivateJson } = require('../fsutil.js');
const { remoteOf, columnOf } = require('./gitlab.js');

const POLL_MS = 120_000;
const OVERLAP_MS = 120_000;
const BOARD_TTL_MS = 6 * 60 * 60_000;
const FULL_SYNC_EVERY = 15;
const CATCH_UP_AFTER_MS = 10 * 60_000;
const MAX_EVENTS = 500;
const MAX_SINGLE_NOTICES = 3;

function inboxFile(home) {
  return path.join(userStateDir(home), 'studio', 'inbox.json');
}

function emptyState() {
  return { schemaVersion: 1, polled: {}, cards: {}, events: [], errors: {}, boards: {}, sequence: 0 };
}

function loadState(home) {
  try {
    const state = JSON.parse(fs.readFileSync(inboxFile(home), 'utf8'));
    if (state && state.schemaVersion === 1) return { ...emptyState(), ...state };
  } catch {}
  return emptyState();
}

function gitlabSettings(home) {
  const studio = readUserConfig(home).studio;
  const gitlab = studio && typeof studio === 'object' ? studio.gitlab : null;
  return {
    enabled: !(gitlab && gitlab.enabled === false),
    projects: gitlab && gitlab.projects && typeof gitlab.projects === 'object' ? gitlab.projects : {}
  };
}

const sourceKey = (remote) => `${remote.host}/${remote.project}`;
const shortWhen = (ms) => new Date(ms).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });

function createInbox({ home, gitlab, notify = () => {}, projects, now = () => Date.now(), remote = remoteOf }) {
  let state = loadState(home);
  let polls = 0;
  let running = null;
  const remotes = new Map();

  function save() {
    try {
      writePrivateJson(inboxFile(home), state);
    } catch {}
  }

  function sources() {
    const seen = new Map();
    for (const project of projects()) {
      if (project.missing) continue;
      if (!remotes.has(project.path)) remotes.set(project.path, remote(project.path));
      const found = remotes.get(project.path);
      if (!found) continue;
      const key = sourceKey(found);
      if (!seen.has(key)) seen.set(key, { key, ...found, projectId: project.id, name: project.name });
    }
    return [...seen.values()];
  }

  function addEvent(event) {
    state.sequence += 1;
    state.events.unshift({ id: state.sequence, read: false, ...event });
    if (state.events.length > MAX_EVENTS) state.events.length = MAX_EVENTS;
    return state.events[0];
  }

  // Without configured columns, the project's own GitLab board lists are the
  // columns (read at most every 6 hours). They never filter the inbox.
  async function boardLists(source) {
    const cached = state.boards[source.key];
    if (cached && now() - cached.at < (cached.names.length ? BOARD_TTL_MS : BOARD_TTL_MS / 12)) return cached.names;
    let names = cached ? cached.names : [];
    try {
      if (gitlab.boardColumns) names = (await gitlab.boardColumns(source.host, source.project)).map(String);
    } catch {}
    state.boards[source.key] = { at: now(), names };
    return names;
  }

  async function pollSource(source, settings, full) {
    const config = settings.projects[source.project] || {};
    const configured = Array.isArray(config.columns) ? config.columns.map(String) : [];
    const columns = configured.length ? configured : await boardLists(source);
    const lastPolled = state.polled[source.key] || null;
    const seeding = !lastPolled;
    const since = full || seeding ? null : new Date(lastPolled - OVERLAP_MS).toISOString();
    const issues = await gitlab.assignedIssues(source.host, source.project, { updatedAfter: since });
    const at = new Date(now()).toISOString();
    const fresh = [];
    const present = new Set();
    for (const issue of issues) {
      present.add(issue.key);
      const column = columnOf(issue, columns);
      const watched = !configured.length || Boolean(column);
      const previous = state.cards[issue.key];
      state.cards[issue.key] = { ...issue, host: source.host, projectId: source.projectId, projectName: source.name, column, columns, watched, firstSeenAt: previous ? previous.firstSeenAt : at };
      if (seeding) continue;
      if (!previous && watched) fresh.push(addEvent({ kind: 'new', at, key: issue.key, title: issue.title, project: source.name, column }));
      else if (previous && previous.column !== column && watched) fresh.push(addEvent({ kind: 'moved', at, key: issue.key, title: issue.title, project: source.name, from: previous.column, column }));
    }
    // Cards GitLab did not return this time keep their labels, but the
    // columns may have changed (config edit, new board list): re-apply them.
    for (const card of Object.values(state.cards)) {
      if (card.host !== source.host || card.project !== source.project || present.has(card.key)) continue;
      card.columns = columns;
      card.column = columnOf(card, columns);
      card.watched = !configured.length || Boolean(card.column);
    }
    if (full || seeding) {
      for (const [key, card] of Object.entries(state.cards)) {
        if (card.host === source.host && card.project === source.project && !present.has(key)) delete state.cards[key];
      }
    }
    state.polled[source.key] = now();
    delete state.errors[source.key];
    return { fresh, lastPolled };
  }

  function announce(events, gapFrom) {
    if (!events.length) return;
    if (gapFrom !== null || events.length > MAX_SINGLE_NOTICES) {
      const fresh = events.filter((event) => event.kind === 'new').length;
      const moved = events.length - fresh;
      const parts = [fresh ? `${fresh} new card${fresh === 1 ? '' : 's'}` : '', moved ? `${moved} moved` : ''].filter(Boolean).join(', ');
      notify('AEL: GitLab', gapFrom !== null ? `${parts} since ${shortWhen(gapFrom)}` : parts);
      return;
    }
    for (const event of events) {
      notify(`AEL: ${event.project}`, event.kind === 'new' ? `New card: ${event.title}` : `Moved to ${event.column || 'another column'}: ${event.title}`);
    }
  }

  async function pollOnce() {
    const settings = gitlabSettings(home);
    if (!settings.enabled) return { events: [] };
    polls += 1;
    const full = polls % FULL_SYNC_EVERY === 0;
    const all = [];
    let gapFrom = null;
    const current = sources();
    const live = new Set(current.map((source) => source.key));
    for (const [key, card] of Object.entries(state.cards)) if (!live.has(`${card.host}/${card.project}`)) delete state.cards[key];
    for (const key of Object.keys(state.errors)) if (!live.has(key)) delete state.errors[key];
    for (const key of Object.keys(state.polled)) if (!live.has(key)) delete state.polled[key];
    for (const source of current) {
      try {
        const { fresh, lastPolled } = await pollSource(source, settings, full);
        if (fresh.length && lastPolled && now() - lastPolled > CATCH_UP_AFTER_MS) gapFrom = gapFrom === null ? lastPolled : Math.min(gapFrom, lastPolled);
        all.push(...fresh);
      } catch (error) {
        state.errors[source.key] = { code: error.code || 'GITLAB_FAILED', message: error.message, fix: error.fix || null, at: new Date(now()).toISOString() };
      }
    }
    save();
    announce(all, gapFrom);
    return { events: all };
  }

  function poll() {
    if (!running) running = pollOnce().finally(() => { running = null; });
    return running;
  }

  function snapshot() {
    const cards = Object.values(state.cards).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return {
      cards,
      events: state.events.slice(0, 100),
      unread: state.events.filter((event) => !event.read).length,
      errors: Object.entries(state.errors).map(([source, error]) => ({ source, ...error })),
      polledAt: Object.values(state.polled).reduce((latest, value) => Math.max(latest, value), 0) || null
    };
  }

  function markRead(ids = null) {
    const wanted = ids ? new Set(ids.map(Number)) : null;
    for (const event of state.events) if (!wanted || wanted.has(event.id)) event.read = true;
    save();
    return snapshot();
  }

  function card(key) {
    return state.cards[key] || null;
  }

  return { poll, snapshot, markRead, card, POLL_MS };
}

module.exports = { createInbox, inboxFile, POLL_MS };
