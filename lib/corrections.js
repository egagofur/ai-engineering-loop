'use strict';

// C3 (#218): human corrections made inside a Run become structured data.
// One redacted line per correction in .ai-engineering-loop/corrections.jsonl
// (runtime, private). Five paths write here: a Goal revised or unfrozen with a
// reason, a reopened Run, a cancelled Run, a human dismissal of a finding, and
// a delivery follow-up. A correction repeated in 2+ Runs becomes a proposal;
// `corrections to-eval` turns one into a draft eval case for a human to finish.
// Nothing here changes a rule, a lesson or skill-src/ on its own.

const fs = require('fs');
const path = require('path');
const { sha256 } = require('./fsutil.js');
const { redactHomePaths, redactSecrets } = require('./safe-context.js');

const FILE = path.join('.ai-engineering-loop', 'corrections.jsonl');
const KINDS = Object.freeze(['goal-revise', 'reopen', 'cancel', 'dismissal', 'follow-up']);
const MAX_TEXT = 500;
const MAX_LINES = 5000;
const SIMILAR = 0.5;
const DRAFTS_DIR = path.join('evals', 'cases', 'drafts');

function correctionsError(message, code, { why = null, fix = null } = {}) {
  return Object.assign(new Error(message), { code, ...(why ? { why } : {}), ...(fix ? { fix } : {}) });
}

function cleanText(value, max = MAX_TEXT) {
  const text = redactHomePaths(redactSecrets(String(value ?? '')).text).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function correctionsPath(rootDir) {
  return path.join(rootDir, FILE);
}

function readCorrections(rootDir) {
  let raw;
  try {
    const stat = fs.lstatSync(correctionsPath(rootDir));
    if (stat.isSymbolicLink() || !stat.isFile()) return [];
    raw = fs.readFileSync(correctionsPath(rootDir), 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of raw.split('\n').slice(-MAX_LINES)) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line);
      if (value && KINDS.includes(value.kind) && value.id) out.push(value);
    } catch {
      // A torn line is skipped, not fatal.
    }
  }
  return out;
}

// Best-effort: returns the stored line, the existing one when it is a repeat,
// or null when nothing was written. Never throws: a correction log must not
// block the command that produced the correction.
function recordCorrection(rootDir, { runId, kind, by, text, ref = null, now = new Date() } = {}) {
  try {
    if (!KINDS.includes(kind)) return null;
    const clean = cleanText(text);
    if (!clean || !runId) return null;
    const cleanRef = ref == null ? null : cleanText(ref, 120);
    const id = `C-${sha256(`${runId}|${kind}|${cleanRef || ''}|${clean}`).slice(0, 12)}`;
    const existing = readCorrections(rootDir).find((entry) => entry.id === id);
    if (existing) return { ...existing, duplicate: true };
    const entry = { id, at: now.toISOString(), runId: String(runId), kind, by: cleanText(by || 'unknown', 80), text: clean, ...(cleanRef ? { ref: cleanRef } : {}) };
    fs.mkdirSync(path.dirname(correctionsPath(rootDir)), { recursive: true, mode: 0o700 });
    fs.appendFileSync(correctionsPath(rootDir), `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    return entry;
  } catch {
    return null;
  }
}

// Answers to the freeze question that approve rather than correct.
// `Goal frozen` is what the freeze itself writes; a Studio dismissal closes a
// wait, it does not change the Goal.
const APPROVAL = /^\s*(freeze|frozen|goal frozen|yes|y|ok|okay|approve[d]?|accept(ed)?|lgtm|go|ship it|ya|iya|setuju|lanjut|oke)\s*[.!]?\s*$/i;
function isApproval(text) {
  return APPROVAL.test(String(text || '')) || /^Dismissed in Studio:/.test(String(text || ''));
}

// Similar corrections of one kind across Runs. Each cluster: { id, kind,
// text, runIds, items }. Ids are stable for the same first wording.
function clusterCorrections(entries) {
  const { signature, jaccard } = require('./learn.js');
  const clusters = [];
  for (const entry of entries) {
    const words = signature(entry.text);
    const found = clusters.find((cluster) => cluster.kind === entry.kind && jaccard(cluster.words, words) >= SIMILAR);
    if (found) found.items.push(entry);
    else clusters.push({ id: `K-${sha256(`${entry.kind}|${words.join(' ')}`).slice(0, 10)}`, kind: entry.kind, words, items: [entry] });
  }
  return clusters.map((cluster) => ({
    id: cluster.id,
    kind: cluster.kind,
    text: cluster.items[cluster.items.length - 1].text,
    runIds: [...new Set(cluster.items.map((item) => item.runId))].sort(),
    items: cluster.items
  }));
}

function repeatedCorrections(rootDir, { minRuns = 2 } = {}) {
  return clusterCorrections(readCorrections(rootDir)).filter((cluster) => cluster.runIds.length >= minRuns);
}

// A draft eval case (evals/cases/drafts/, outside the catalog `eval` loads)
// from one correction (C-...) or one cluster (K-...). The human writes the
// task and the oracle signals; the draft only carries the evidence.
function correctionToEval(rootDir, id, { now = new Date() } = {}) {
  const entries = readCorrections(rootDir);
  const cluster = clusterCorrections(entries).find((item) => item.id === id);
  const items = cluster ? cluster.items : entries.filter((entry) => entry.id === id);
  if (!items.length) {
    throw correctionsError(`No correction ${id}`, 'NOT_FOUND', { why: 'The id must be a correction (C-...) or a repeated-correction group (K-...).', fix: 'ael corrections --json lists both.' });
  }
  const kind = items[0].kind;
  const caseId = `correction-${kind}-${String(id).replace(/^[CK]-/, '').toLowerCase()}`;
  const rel = path.join(DRAFTS_DIR, `${caseId}.json`).split(path.sep).join('/');
  const target = path.join(rootDir, DRAFTS_DIR, `${caseId}.json`);
  const doc = {
    schemaVersion: 1,
    id: caseId,
    title: `Human correction (${kind}): ${items[items.length - 1].text.slice(0, 80)}`,
    category: 'correction',
    risk: 'medium',
    task: `DRAFT: write the task a model gets so that it repeats this mistake unless it learned from the correction. Correction (${kind}, ${new Set(items.map((item) => item.runId)).size} Run(s)): ${items[items.length - 1].text}`,
    files: [{ path: 'corrections.json', content: JSON.stringify(items.map(({ runId, kind: k, text, ref }) => ({ runId, kind: k, text, ...(ref ? { ref } : {}) })), null, 2) }],
    oracle: { verdict: 'ITERATE', requiredSignals: [], forbiddenOutput: [] },
    draft: { from: id, createdAt: now.toISOString(), todo: ['Write the task and repository files that reproduce the mistake.', 'Name the oracle requiredSignals.', 'Move the file to evals/cases/ when it is ready.'] }
  };
  if (fs.existsSync(target)) throw correctionsError(`${rel} already exists`, 'ALREADY_EXISTS', { why: 'A draft may already have human edits.', fix: `Edit ${rel}, or delete it and rerun.` });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(doc, null, 2)}\n`);
  return { path: rel, caseId, items: items.length };
}

module.exports = { FILE, KINDS, SIMILAR, readCorrections, recordCorrection, isApproval, clusterCorrections, repeatedCorrections, correctionToEval };
