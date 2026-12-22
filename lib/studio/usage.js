'use strict';

// Token usage for Studio's Usage page, read from each project's usage ledger
// (.ai-engineering-loop/usage/YYYY-MM-DD.jsonl, written by `ael budget
// record`, including `--from-transcript`). The ledger holds counts, models and
// roles only; nothing from a prompt or a transcript is in it. Missing data is
// shown as missing, never as zero: a Run with no entry is "not recorded".

const fs = require('fs');
const { contextPath } = require('./projects.js');

const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/;
const RUN_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;
const ROLES = new Set(['maker', 'reviewer', 'judge', 'verification']);
const MAX_LINES = 20_000;
const DAY_MS = 86_400_000;

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);

function entryOf(line) {
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || !RUN_ID.test(String(value.runId || ''))) return null;
  const at = Date.parse(value.recordedAt);
  if (!Number.isFinite(at)) return null;
  return {
    runId: value.runId,
    at,
    model: MODEL.test(String(value.model || '')) ? value.model : 'unknown',
    role: ROLES.has(value.role) ? value.role : 'unlabeled',
    input: count(value.inputTokens),
    output: count(value.outputTokens),
    cacheRead: count(value.cacheReadTokens),
    total: count(value.totalTokens) || count(value.inputTokens) + count(value.outputTokens)
  };
}

// Entries recorded at or after `since` (ms). Day files older than the window
// are skipped by name. A symlinked file or folder is refused, as everywhere
// in Studio.
function readUsage(root, { since = 0 } = {}) {
  let dir;
  try {
    dir = contextPath(root, 'usage');
  } catch (error) {
    if (error.code === 'PATH_OUTSIDE_SCOPE') throw error;
    return [];
  }
  let names;
  try {
    if (fs.lstatSync(dir).isSymbolicLink()) return [];
    names = fs.readdirSync(dir).filter((name) => DAY_FILE.test(name)).sort();
  } catch {
    return [];
  }
  const firstDay = new Date(Math.max(0, since - DAY_MS)).toISOString().slice(0, 10);
  const out = [];
  for (const name of names) {
    if (name.slice(0, 10) < firstDay) continue;
    const file = contextPath(root, 'usage', name);
    let text;
    try {
      if (fs.lstatSync(file).isSymbolicLink()) continue;
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line || out.length >= MAX_LINES) continue;
      const entry = entryOf(line);
      if (entry && entry.at >= since) out.push(entry);
    }
  }
  return out;
}

function totals(entries) {
  return entries.reduce((sum, entry) => ({
    input: sum.input + entry.input,
    output: sum.output + entry.output,
    cacheRead: sum.cacheRead + entry.cacheRead,
    total: sum.total + entry.total
  }), { input: 0, output: 0, cacheRead: 0, total: 0 });
}

function rank(entries, keyOf, labelOf = keyOf) {
  const map = new Map();
  for (const entry of entries) {
    const key = keyOf(entry);
    const row = map.get(key) || { key, label: labelOf(entry), total: 0, input: 0, output: 0, cacheRead: 0, entries: 0 };
    row.total += entry.total;
    row.input += entry.input;
    row.output += entry.output;
    row.cacheRead += entry.cacheRead;
    row.entries += 1;
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

// The Usage page's numbers for a window of `days` ending now: totals, one
// bar per UTC day, and rankings by project, model, role and Run. `entries`
// carry projectId and projectName.
function summarizeUsage(entries, { days = 30, now = Date.now() } = {}) {
  const end = now;
  const start = end - days * DAY_MS;
  const inWindow = entries.filter((entry) => entry.at >= start && entry.at <= end);
  const firstDay = Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), new Date(start).getUTCDate());
  const byDay = [];
  for (let day = firstDay; day <= end; day += DAY_MS) {
    const list = inWindow.filter((entry) => entry.at >= day && entry.at < day + DAY_MS);
    byDay.push({ day: new Date(day).toISOString().slice(0, 10), total: list.reduce((sum, entry) => sum + entry.total, 0), runs: new Set(list.map((entry) => `${entry.projectId}:${entry.runId}`)).size });
  }
  return {
    from: new Date(start).toISOString(),
    to: new Date(end).toISOString(),
    days,
    ...totals(inWindow),
    entries: inWindow.length,
    runs: new Set(inWindow.map((entry) => `${entry.projectId}:${entry.runId}`)).size,
    byDay,
    byProject: rank(inWindow, (entry) => entry.projectId, (entry) => entry.projectName),
    byModel: rank(inWindow, (entry) => entry.model),
    byRole: rank(inWindow, (entry) => entry.role),
    byRun: rank(inWindow, (entry) => `${entry.projectId}:${entry.runId}`, (entry) => entry.runId).slice(0, 10)
      .map((row) => ({ ...row, projectId: row.key.split(':')[0], runId: row.label }))
  };
}

module.exports = { readUsage, summarizeUsage, entryOf, DAY_MS };
