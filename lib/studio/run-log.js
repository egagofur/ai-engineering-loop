'use strict';

// One readable record per Run, built only from the Run's own artifacts.
// Times stay ISO (UTC); the browser formats them in the viewer's time zone.

const fs = require('fs');
const { contextPath } = require('./projects.js');
const { loadRun, assertRunId } = require('../run-state.js');
const { listRunInteractions, isFreezeQuestion } = require('../run-interactions.js');
const { readIterations } = require('../no-progress.js');
const { branchForRun } = require('../pr-status.js');

const GATE_STAGE = {
  goal: 'goal',
  maker: 'maker',
  verification: 'verify',
  review: 'review',
  judge: 'judge',
  delivery: 'deliver',
  deliver: 'deliver'
};
const STAGES = ['goal', 'maker', 'verify', 'review', 'judge', 'deliver'];
const OUTCOME_BY_STATE = { DELIVERED: 'delivered', REPORTED: 'reported', CANCELLED: 'cancelled', ESCALATED: 'escalated' };
const BLOCKING = new Set(['BLOCKER', 'HIGH']);
const RUN_DIR_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function readJson(root, runId, file) {
  try {
    return JSON.parse(fs.readFileSync(contextPath(root, 'runs', runId, file), 'utf8'));
  } catch (error) {
    if (error.code === 'PATH_OUTSIDE_SCOPE') throw error;
    return null;
  }
}

function readLines(root, runId, file) {
  let text;
  try {
    text = fs.readFileSync(contextPath(root, 'runs', runId, file), 'utf8');
  } catch (error) {
    if (error.code === 'PATH_OUTSIDE_SCOPE') throw error;
    return [];
  }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {}
  }
  return out;
}

const time = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

function stageDurations(history) {
  const totals = Object.fromEntries(STAGES.map((stage) => [stage, 0]));
  let previous = null;
  for (const entry of history || []) {
    const at = time(entry && entry.at);
    if (at === null) continue;
    const stage = GATE_STAGE[entry.gate];
    if (previous !== null && stage && at >= previous) totals[stage] += at - previous;
    previous = at;
  }
  return STAGES.map((stage) => ({ stage, ms: totals[stage] }));
}

function waitsOf(root, runId, history, events) {
  const items = [];
  let ledger;
  try {
    ledger = listRunInteractions(root, runId);
  } catch {
    ledger = { questions: [] };
  }
  for (const question of ledger.questions) {
    const from = time(question.at);
    const to = question.answer ? time(question.answer.at) : null;
    if (from === null) continue;
    items.push({ kind: isFreezeQuestion(question) ? 'freeze' : 'question', from: question.at, to: question.answer ? question.answer.at : null, ms: to === null ? null : Math.max(0, to - from) });
  }
  const judged = [...(history || [])].reverse().find((entry) => entry && entry.to === 'JUDGED_PASS');
  const approved = events.find((event) => event.type === 'NODE_APPROVED' && event.nodeId === 'delivery-approval');
  if (judged && approved) {
    const from = time(judged.at);
    const to = time(approved.at);
    if (from !== null && to !== null && to >= from) items.push({ kind: 'approval', from: judged.at, to: approved.at, ms: to - from });
  }
  const totalMs = items.reduce((sum, item) => sum + (item.ms || 0), 0);
  return { totalMs, items };
}

const ISSUE_IN_TEXT = /(?:^|[\s(])(?:refs|closes|fixes|issue)?\s*#(\d{1,7})\b/i;
const ISSUE_IN_BRANCH = /(?:^|\/)(?:issue-)?(\d{1,7})(?:[-_]|$)/;
const MR_URL = /\/(?:merge_requests|pull)\/(\d+)/;

function cardOf(run, delivery, branch) {
  if (run.card && Number.isInteger(run.card.iid)) {
    return { iid: run.card.iid, project: run.card.project || null, source: 'explicit', from: 'run' };
  }
  const fromText = (text, from) => {
    const match = ISSUE_IN_TEXT.exec(String(text || ''));
    return match ? { iid: Number(match[1]), project: null, source: 'inferred', from } : null;
  };
  const fromBranch = () => {
    const match = ISSUE_IN_BRANCH.exec(String(branch || ''));
    return match ? { iid: Number(match[1]), project: null, source: 'inferred', from: 'branch' } : null;
  };
  return fromText(run.task, 'task') || fromBranch() || fromText(delivery && delivery.summary, 'mr') || null;
}

function mrOf(delivery) {
  const url = delivery && typeof delivery.destination === 'string' && /^https?:\/\//.test(delivery.destination) ? delivery.destination : null;
  if (!url) return null;
  const match = MR_URL.exec(url);
  return { url, iid: match ? Number(match[1]) : null };
}

function findingsOf(root, runId) {
  const ledger = readJson(root, runId, 'findings.json');
  const list = Array.isArray(ledger) ? ledger : ledger && ledger.findings;
  if (!Array.isArray(list)) return null;
  return { total: list.length, blocking: list.filter((finding) => finding && BLOCKING.has(finding.severity)).length };
}

function lastVerdict(root, runId) {
  const entries = readIterations(root, runId);
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index] && typeof entries[index].verdict === 'string') return entries[index].verdict;
  }
  return null;
}

function outcomeOf(run, mr) {
  if (OUTCOME_BY_STATE[run.state]) return OUTCOME_BY_STATE[run.state];
  if (mr) return 'delivered';
  return 'in_progress';
}

function endOf(run, outcome, events) {
  if (outcome === 'in_progress') return null;
  const terminal = [...(run.history || [])].reverse().find((entry) => entry && OUTCOME_BY_STATE[entry.to]);
  if (terminal && time(terminal.at) !== null) return terminal.at;
  const delivery = [...events].reverse().find((event) => event.type === 'NODE_STARTED' && event.nodeId === 'delivery');
  return (delivery && delivery.at) || run.updatedAt || null;
}

function hostOf(root, runId) {
  const receipt = readJson(root, runId, 'receipt.json');
  const host = receipt && receipt.host;
  if (!host) return null;
  const id = host.id && host.id !== 'unspecified' ? host.id : null;
  return id || host.model ? { id, model: host.model || null } : null;
}

function tierOf(tier) {
  if (typeof tier === 'string') return tier || null;
  return tier && typeof tier.current === 'string' ? tier.current : null;
}

function lastActivity(run, events) {
  const times = [run.updatedAt, ...events.slice(-5).map((event) => event && event.at)].map(time).filter((value) => value !== null);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

function runRecord(root, runId) {
  assertRunId(runId);
  const run = loadRun(root, runId);
  const events = readLines(root, runId, 'events.jsonl');
  const delivery = readJson(root, runId, 'delivery.json');
  const branch = branchForRun(root, runId);
  const mr = mrOf(delivery);
  const outcome = outcomeOf(run, mr);
  const startedAt = run.createdAt || null;
  const endedAt = endOf(run, outcome, events);
  const start = time(startedAt);
  const end = time(endedAt);
  const waits = waitsOf(root, runId, run.history, events);
  return {
    runId,
    title: run.displayName || run.task || runId,
    task: run.task || '',
    state: run.state,
    outcome,
    tier: tierOf(run.tier),
    iterations: run.iteration || 1,
    verdict: lastVerdict(root, runId),
    startedAt,
    endedAt,
    lastActivityAt: lastActivity(run, events),
    durationMs: start !== null && end !== null && end >= start ? end - start : null,
    stages: stageDurations(run.history),
    waits,
    findings: findingsOf(root, runId),
    card: cardOf(run, delivery, branch),
    branch: branch || null,
    mr,
    host: hostOf(root, runId)
  };
}

function runIds(root) {
  try {
    return fs.readdirSync(contextPath(root, 'runs'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && RUN_DIR_NAME.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .reverse();
  } catch (error) {
    if (error.code === 'PATH_OUTSIDE_SCOPE') throw error;
    return [];
  }
}

function stateStamp(root, runId) {
  try {
    const stat = fs.statSync(contextPath(root, 'runs', runId, 'state.json'));
    const events = fs.statSync(contextPath(root, 'runs', runId, 'events.jsonl'), { throwIfNoEntry: false });
    return `${stat.mtimeMs}:${events ? events.mtimeMs : 0}`;
  } catch {
    return null;
  }
}

// Records are cached per Run until its state.json or events.jsonl changes.
function createRunLog() {
  const cache = new Map();
  function recordsFor(root, { limit = 200 } = {}) {
    const out = [];
    for (const runId of runIds(root)) {
      if (out.length >= limit) break;
      const key = `${root}\0${runId}`;
      const stamp = stateStamp(root, runId);
      if (!stamp) continue;
      const cached = cache.get(key);
      if (cached && cached.stamp === stamp) {
        out.push(cached.record);
        continue;
      }
      try {
        const record = runRecord(root, runId);
        cache.set(key, { stamp, record });
        out.push(record);
      } catch (error) {
        if (error.code === 'PATH_OUTSIDE_SCOPE') throw error;
      }
    }
    return out;
  }
  return { recordsFor, clear: () => cache.clear() };
}

module.exports = { STAGES, runRecord, createRunLog, cardOf, stageDurations };
