'use strict';

// S-01: token usage from the host's own records, never a model's estimate.
// Claude Code: assistant lines in ~/.claude/projects/<repo-slug>/<session>.jsonl
// (parent = maker) and <session>/subagents/agent-*.jsonl with agentType in the
// .meta.json beside it (devil-advocate/goal-critic = reviewer, judge = judge,
// anything else = gather). Codex: last_token_usage of token_count events in
// ~/.codex/sessions/**.jsonl whose session cwd is the repo. Only lines inside
// the Run's time window count. Transcripts are read, never copied: the ledger
// gets summed counts and a hashed session key, so re-running adds nothing.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOSTS = Object.freeze(['claude', 'codex']);
const ROLE_OF_AGENT = Object.freeze({ 'devil-advocate': 'reviewer', 'goal-critic': 'reviewer', judge: 'judge', maker: 'maker' });

const homeDir = () => process.env.HOME || process.env.USERPROFILE || os.homedir();

function readLines(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

function walk(dir, match, depth) {
  const out = [];
  const visit = (current, level) => {
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory() && level < depth) visit(full, level + 1);
      else if (entry.isFile() && match(entry.name)) out.push(full);
    }
  };
  visit(dir, 0);
  return out;
}

function sessionKey(host, file) {
  return `${host}:${crypto.createHash('sha256').update(path.basename(file)).digest('hex').slice(0, 16)}`;
}

function inWindow(timestamp, window) {
  const at = Date.parse(timestamp || '');
  return Number.isFinite(at) && at >= window.from && at <= window.to;
}

// DA-04: each ledger line records `until`; a later capture counts only lines
// after the last `until` of that session+model+role, so tokens spent between
// two captures are added, never dropped or doubled.
function bucketAdd(buckets, key, model, role, usage, at = null, since = null) {
  const id = `${key}|${model}|${role}`;
  if (since && at != null && at <= (since.get(id) || -Infinity)) return;
  const bucket = buckets.get(id) || { sessionKey: key, model, role, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 };
  // One assistant message is one model turn (each re-sends the context).
  bucket.turns += 1;
  bucket.input += usage.input || 0;
  bucket.output += usage.output || 0;
  bucket.cacheRead += usage.cacheRead || 0;
  bucket.cacheWrite += usage.cacheWrite || 0;
  buckets.set(id, bucket);
}

// One assistant message can span several lines that repeat the same usage.
function claudeFileUsage(file, window, role, buckets, since) {
  const key = sessionKey('claude', file);
  const byMessage = new Map();
  for (const line of readLines(file)) {
    if (line.type !== 'assistant' || !line.message?.usage || !inWindow(line.timestamp, window)) continue;
    byMessage.set(line.message.id || `${line.uuid}`, line);
  }
  for (const line of byMessage.values()) {
    const usage = line.message.usage;
    bucketAdd(buckets, key, String(line.message.model || 'unknown'), role, {
      input: usage.input_tokens || 0,
      output: usage.output_tokens || 0,
      cacheRead: usage.cache_read_input_tokens || 0,
      cacheWrite: usage.cache_creation_input_tokens || 0
    }, Date.parse(line.timestamp), since);
  }
}

function claudeUsage(repo, window, home, since) {
  // DA-05: Claude Code folds every non-alphanumeric character to '-'; the
  // narrower 3.x slug is kept as a fallback.
  const resolved = path.resolve(repo);
  const slugs = [...new Set([resolved.replace(/[^a-zA-Z0-9]/g, '-'), resolved.replace(/[\\/:.]/g, '-')])];
  const base = path.join(home, '.claude', 'projects');
  let dirs = [];
  try {
    dirs = fs.readdirSync(base).filter((name) => slugs.some((slug) => name === slug || name.startsWith(`${slug}--`)));
  } catch {
    return { found: false, buckets: new Map() };
  }
  const buckets = new Map();
  for (const dir of dirs) {
    const root = path.join(base, dir);
    for (const file of walk(root, (name) => name.endsWith('.jsonl'), 0)) {
      if (modifiedBefore(file, window.from)) continue;
      claudeFileUsage(file, window, 'maker', buckets, since);
    }
    for (const file of walk(root, (name) => /^agent-.*\.jsonl$/.test(name), 2)) {
      let agentType = null;
      try {
        agentType = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')).agentType || null;
      } catch {
        agentType = null;
      }
      if (modifiedBefore(file, window.from)) continue;
      claudeFileUsage(file, window, ROLE_OF_AGENT[agentType] || 'gather', buckets, since);
    }
  }
  return { found: dirs.length > 0, buckets };
}

// DA-05: files last written before the Run started cannot hold its usage.
function modifiedBefore(file, from) {
  try {
    return fs.statSync(file).mtimeMs < from;
  } catch {
    return true;
  }
}

function codexUsage(repo, window, home, since) {
  const dir = path.join(home, '.codex', 'sessions');
  if (!fs.existsSync(dir)) return { found: false, buckets: new Map() };
  const target = path.resolve(repo);
  const buckets = new Map();
  for (const file of walk(dir, (name) => name.endsWith('.jsonl'), 4)) {
    if (modifiedBefore(file, window.from)) continue;
    const lines = readLines(file);
    const cwd = lines.find((line) => line.type === 'session_meta')?.payload?.cwd;
    if (!cwd || (path.resolve(cwd) !== target && !path.resolve(cwd).startsWith(`${target}${path.sep}`))) continue;
    let model = 'unknown';
    const key = sessionKey('codex', file);
    for (const line of lines) {
      if (line.type === 'turn_context' && line.payload?.model) model = String(line.payload.model);
      const info = line.payload?.type === 'token_count' ? line.payload.info : null;
      if (!info?.last_token_usage || !inWindow(line.timestamp, window)) continue;
      const usage = info.last_token_usage;
      const cached = usage.cached_input_tokens || 0;
      bucketAdd(buckets, key, model, 'maker', {
        input: Math.max(0, (usage.input_tokens || 0) - cached),
        output: usage.output_tokens || 0,
        cacheRead: cached,
        cacheWrite: usage.cache_write_input_tokens || 0
      }, Date.parse(line.timestamp), since);
    }
  }
  return { found: true, buckets };
}

function runWindow(run, now = new Date()) {
  const from = Date.parse(run.createdAt || run.history?.[0]?.at || '') || 0;
  return { from, to: now.getTime() };
}

// Sum host usage for a Run. Returns ledger-ready rows, or unavailable.
function transcriptUsage(repo, run, { host = null, home = homeDir(), now = new Date(), since = null } = {}) {
  const hosts = host ? [host] : HOSTS;
  for (const name of hosts) {
    if (!HOSTS.includes(name)) throw Object.assign(new Error(`--host must be one of ${HOSTS.join(', ')}`), { code: 'INVALID_USAGE' });
  }
  const window = runWindow(run, now);
  const rows = [];
  let found = false;
  for (const name of hosts) {
    const result = name === 'claude' ? claudeUsage(repo, window, home, since) : codexUsage(repo, window, home, since);
    found = found || result.found;
    for (const bucket of result.buckets.values()) {
      if (bucket.input + bucket.output === 0) continue;
      rows.push({ host: name, ...bucket });
    }
  }
  return { found, rows };
}

// Append one ledger line per session+model+role not already recorded.
function recordTranscriptUsage(repo, run, options = {}) {
  const budget = require('./budget.js');
  const now = options.now || new Date();
  const since = new Map();
  for (const entry of budget.readAllUsage(repo).filter((item) => item.runId === run.runId && item.source?.sessionKey)) {
    const id = `${entry.source.sessionKey}|${entry.model}|${entry.role}`;
    const until = Date.parse(entry.source.until || entry.recordedAt) || 0;
    if (until > (since.get(id) || 0)) since.set(id, until);
  }
  const { found, rows } = transcriptUsage(repo, run, { ...options, now, since });
  const written = [];
  for (const row of rows) {
    const { entry } = budget.recordTokenUsage(repo, {
      runId: run.runId,
      inputTokens: row.input,
      outputTokens: row.output,
      model: row.model,
      role: row.role,
      extra: { source: { kind: 'transcript', host: row.host, sessionKey: row.sessionKey, until: now.toISOString() }, cacheReadTokens: row.cacheRead, cacheWriteTokens: row.cacheWrite, turns: row.turns },
      now
    });
    written.push(entry);
  }
  if (!found && !rows.length) return { status: 'unavailable', written };
  return { status: 'recorded', written };
}

module.exports = { HOSTS, ROLE_OF_AGENT, transcriptUsage, recordTranscriptUsage, runWindow };
