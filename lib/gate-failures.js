'use strict';

// R-01: where agents stumble. Every failed gate appends one line to
// RUN_DIR/gate-failures.jsonl: gate, a stable rule key, the agent's host and
// model when known, the attempt number, and the gate's CLI-authored fix
// (redacted). The file is separate from the hash-chained events.jsonl and
// holds no error message text or source excerpts.

const fs = require('fs');
const path = require('path');
const { runsDir } = require('./run-state.js');

const FILE = 'gate-failures.jsonl';
const MAX_RULE_WORDS = 8;
const MAX_FIX_CHARS = 400;

// Gate messages embed run ids, paths, counts and quoted commands. Drop those
// so the same failure yields the same key in every Run.
function ruleKey(gate, message) {
  const text = String(message || '')
    .replace(/`[^`]*`/g, ' ')
    .replace(/"[^"]*"|'[^']*'/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .split(/[.:;](?=\s|$)|\n/)[0]
    .toLowerCase();
  const words = text
    .split(/\s+/)
    .filter((word) => word && /^[a-z][a-z-]*$/.test(word) && !word.includes('/'))
    .slice(0, MAX_RULE_WORDS);
  return `${gate}:${words.join('-') || 'unknown'}`;
}

function detectAgent(env = process.env) {
  const host = env.AEL_HOST || (env.CLAUDECODE ? 'claude' : env.CODEX_SANDBOX || env.CODEX_HOME ? 'codex' : null);
  const model = env.AEL_MODEL || null;
  return { host: host || 'unknown', model };
}

function failuresPath(rootDir, runId) {
  return path.join(runsDir(rootDir), runId, FILE);
}

function readGateFailures(rootDir, runId) {
  let text = '';
  try {
    text = fs.readFileSync(failuresPath(rootDir, runId), 'utf8');
  } catch {
    return [];
  }
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      // A torn last line from a crash is skipped, not fatal.
    }
  }
  return rows;
}

function recordGateFailure(rootDir, runId, { gate, err, env = process.env, now = new Date() } = {}) {
  if (!runId || !gate || !err) return null;
  const dir = path.join(runsDir(rootDir), runId);
  if (!fs.existsSync(dir)) return null;
  const rule = ruleKey(gate, err.message);
  // DA-06: attempts in a row, reset once the Run moves on (a newer history entry).
  let movedAt = 0;
  try {
    const state = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    movedAt = Date.parse((state.history || []).at(-1)?.at || '') || 0;
  } catch {
    movedAt = 0;
  }
  const attempt = readGateFailures(rootDir, runId).filter((row) => row.gate === gate && (Date.parse(row.at) || 0) > movedAt).length + 1;
  const { host, model } = detectAgent(env);
  // The fix is CLI-authored (a command to run next), kept so `ael step` can
  // hand it back; still redacted and capped like any stored text.
  const { redactHomePaths, redactSecrets } = require('./safe-context.js');
  const fix = err.fix ? redactHomePaths(redactSecrets(String(err.fix)).text).slice(0, MAX_FIX_CHARS) : null;
  const row = { schemaVersion: 1, at: now.toISOString(), gate, code: err.code || 'ERROR', rule, host, model, attempt, ...(fix ? { fix } : {}) };
  fs.appendFileSync(failuresPath(rootDir, runId), `${JSON.stringify(row)}\n`);
  return row;
}

// Top failure rules overall and per host+model, for `ael stats` and bench.
function summarizeGateFailures(rowsByRun, { top = 5 } = {}) {
  const byRule = {};
  const byAgent = {};
  let total = 0;
  for (const rows of rowsByRun) {
    for (const row of rows) {
      total += 1;
      byRule[row.rule] = (byRule[row.rule] || 0) + 1;
      const agent = `${row.host || 'unknown'}${row.model ? `/${row.model}` : ''}`;
      const bucket = byAgent[agent] || (byAgent[agent] = { total: 0, rules: {} });
      bucket.total += 1;
      bucket.rules[row.rule] = (bucket.rules[row.rule] || 0) + 1;
    }
  }
  const rank = (map) => Object.entries(map).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top).map(([rule, count]) => ({ rule, count }));
  const agents = Object.fromEntries(Object.entries(byAgent).map(([agent, bucket]) => [agent, { total: bucket.total, top: rank(bucket.rules) }]));
  return { total, top: rank(byRule), agents };
}

module.exports = { FILE, ruleKey, detectAgent, readGateFailures, recordGateFailure, summarizeGateFailures };
