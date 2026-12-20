'use strict';

// Proof ledger (P-01, P-02). A proven AC outlives its Run: at delivery the
// CLI writes one row per AC proven by a command that passed on the gated
// diff, with the git blob hash of every file the proof covers. The ledger is
// tracked in git (.ai-engineering-loop/proofs.json) and holds commands, paths
// and hashes only, never command output. A later change to a covered file
// makes the row stale; `gate judge` refuses PASS on a diff that touches a
// covered file until the row's command passed again on that diff, and
// delivery re-hashes the row. No command marks a row fresh by hand.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { atomicWriteJson, runsDir } = require('./run-state.js');

const PROOFS_FILE = path.join('.ai-engineering-loop', 'proofs.json');
const FAILED_ONCE = Object.freeze(['yes', 'no', 'waived', 'unknown']);
const TEST_PATH = [
  /(^|\/)(tests?|__tests__|__mocks__|specs?|e2e|fixtures?)\//i,
  /\.(test|spec)\.[^./]+$/i,
  /_test\.(go|py|rb|exs?)$/i,
  /(^|\/)test_[^/]+\.py$/i,
  /Tests?\.(java|kt|cs|swift)$/
];

// A shell command is recorded as one JSON-quoted string; compare its text.
function norm(text) {
  let value = String(text || '').trim();
  if (/^".*"$/.test(value)) {
    try {
      value = JSON.parse(value);
    } catch {
      // Not a quoted string after all.
    }
  }
  return value.trim().replace(/\s+/g, ' ');
}

function isTestPath(file) {
  return TEST_PATH.some((pattern) => pattern.test(String(file || '')));
}

// git blob id of a buffer: matches `git hash-object <file>`.
function blobHash(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer));
  return crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

function fileHash(rootDir, file) {
  try {
    return blobHash(fs.readFileSync(path.join(rootDir, file)));
  } catch {
    return null;
  }
}

function proofsPath(rootDir) {
  return path.join(rootDir, PROOFS_FILE);
}

function emptyLedger() {
  return { schemaVersion: 1, rows: [], retired: [] };
}

function loadLedger(rootDir) {
  try {
    const value = JSON.parse(fs.readFileSync(proofsPath(rootDir), 'utf8'));
    if (!Array.isArray(value.rows)) return emptyLedger();
    return { schemaVersion: 1, rows: value.rows, retired: Array.isArray(value.retired) ? value.retired : [] };
  } catch {
    return emptyLedger();
  }
}

function saveLedger(rootDir, ledger) {
  atomicWriteJson(proofsPath(rootDir), { schemaVersion: 1, rows: ledger.rows, retired: ledger.retired || [] });
}

function readGatedDiff(rootDir, run) {
  const gated = run?.artifacts?.diff?.path;
  if (!gated) return '';
  try {
    return fs.readFileSync(path.join(rootDir, gated), 'utf8');
  } catch {
    return '';
  }
}

// Files the gated diff adds or changes (deleted files have nothing to hash).
function gatedFiles(rootDir, run) {
  const { extractChangedPaths } = require('./escalation.js');
  return extractChangedPaths(readGatedDiff(rootDir, run));
}

// Files the gated diff names at all, deletions included: a deleted covered
// file still invalidates the proof that covered it.
function touchedFiles(rootDir, run) {
  const files = new Set();
  for (const line of readGatedDiff(rootDir, run).split('\n')) {
    const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (match) {
      files.add(match[1]);
      files.add(match[2]);
    }
  }
  return [...files];
}

function trackedFiles(rootDir) {
  try {
    const { execFileSync } = require('child_process');
    return execFileSync('git', ['ls-files', '-z'], { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 })
      .split('\0').filter(Boolean);
  } catch {
    return [];
  }
}

// The files a proof of this AC covers: its `covers` globs when set, else the
// non-test files the gated diff changed.
function coveredFiles(rootDir, run, criterion, changed = gatedFiles(rootDir, run)) {
  const globs = Array.isArray(criterion?.covers) ? criterion.covers.map((glob) => String(glob).trim()).filter(Boolean) : [];
  if (!globs.length) return changed.filter((file) => !isTestPath(file) && !file.startsWith('.ai-engineering-loop/')).sort();
  const { matchesGlob } = require('./impact-map.js');
  const candidates = [...new Set([...trackedFiles(rootDir), ...changed])];
  return candidates.filter((file) => globs.some((glob) => matchesGlob(file, glob)) && fs.existsSync(path.join(rootDir, file))).sort();
}

// Passing verification records for the Run, annotated with key and layer.
function passingRecords(rootDir, run) {
  const lanes = require('./verification-lanes.js');
  const { recordedCommands } = require('./ac-status.js');
  return recordedCommands(rootDir, run.runId, { diffHash: run.artifacts?.diff?.sha256 })
    .filter((record) => record.exitCode === 0 && record.timeoutStatus === 'COMPLETED')
    .map((record) => {
      const key = record.key || lanes.keyOfCommand(rootDir, record.command);
      return { ...record, key, layer: record.layer || (key ? lanes.layerOfKey(key) : null) || 'L2' };
    });
}

// The exact command that proved this AC on the gated diff, or null.
function provingRecord(criterion, records) {
  const verify = criterion?.verify || {};
  if (verify.formal && typeof verify.formal === 'object') {
    const model = String(verify.formal.model || '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
    return records.find((record) => record.proveTarget === model) || null;
  }
  const command = norm(verify.command);
  if (command) return records.find((record) => norm(record.command) === command) || null;
  if (verify.key) return records.find((record) => record.key === verify.key) || null;
  if (verify.layer) return records.find((record) => record.layer === verify.layer) || null;
  return null;
}

function commandPassed(command, records) {
  return records.some((record) => norm(record.command) === norm(command));
}

function readMutation(rootDir, run) {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(runsDir(rootDir), run.runId, 'mutation.json'), 'utf8'));
    return value.diffHash && value.diffHash === run.artifacts?.diff?.sha256 ? value : null;
  } catch {
    return null;
  }
}

// yes: the command failed with the change reverted (P-03); no: it passed;
// waived: the AC carries verify.waiveFailOnce; unknown: not measured.
function failedOnceOf(criterion, mutation) {
  if (String(criterion?.verify?.waiveFailOnce || '').trim()) return 'waived';
  const entry = (mutation?.revert || []).find((item) => (item.acs || []).includes(criterion.id));
  if (!entry) return 'unknown';
  if (entry.status === 'killed') return 'yes';
  if (entry.status === 'survived') return 'no';
  return 'unknown';
}

function rowStatus(rootDir, row) {
  const changed = [];
  const missing = [];
  for (const cover of row.covers || []) {
    const current = fileHash(rootDir, cover.path);
    if (current === null) missing.push(cover.path);
    else if (current !== cover.hash) changed.push(cover.path);
  }
  const status = missing.length ? 'missing' : (changed.length ? 'stale' : 'fresh');
  return { id: row.id, status, changed, missing, neverFailed: row.failedOnce !== 'yes' && row.failedOnce !== 'waived' };
}

function ledgerStatus(rootDir, ledger = loadLedger(rootDir)) {
  const rows = ledger.rows.map((row) => ({ ...row, ...rowStatus(rootDir, row) }));
  const count = (status) => rows.filter((row) => row.status === status).length;
  return {
    rows,
    summary: {
      total: rows.length,
      fresh: count('fresh'),
      stale: count('stale'),
      missing: count('missing'),
      neverFailed: rows.filter((row) => row.neverFailed).length,
      retired: (ledger.retired || []).length
    }
  };
}

// Rows from earlier Runs whose covered files this Run's gated diff touches.
function touchedRows(rootDir, run, ledger = loadLedger(rootDir)) {
  const touched = new Set(touchedFiles(rootDir, run));
  if (!touched.size) return [];
  return ledger.rows
    .filter((row) => row.runId !== run.runId)
    .map((row) => ({ row, files: (row.covers || []).map((cover) => cover.path).filter((file) => touched.has(file)) }))
    .filter((entry) => entry.files.length);
}

// A formal row is re-proved by `ael prove run` (the Prove stage, after
// verification), so the verification gate leaves it to the Judge.
const isFormalRow = (row) => Boolean(row?.formal) || /^ael prove run /.test(String(row?.command || ''));

// P-02: problems that block Judge PASS. A touched row is current only when
// its command passed on this gated diff. `formal: false` skips formal rows.
function staleProofProblems(rootDir, run, { formal = true } = {}) {
  const ledger = loadLedger(rootDir);
  if (!ledger.rows.length) return [];
  if (require('./ablation.js').ablated(rootDir, 'ledger', run.runId)) return [];
  const records = passingRecords(rootDir, run);
  return touchedRows(rootDir, run, ledger)
    .filter(({ row }) => formal || !isFormalRow(row))
    .filter(({ row }) => !commandPassed(row.command, records))
    .map(({ row, files }) => ({ id: row.id, command: row.command, files }));
}

// Called by the delivery gate: add rows for this Run's proven ACs and
// re-hash touched rows whose command passed on the gated diff.
function onDelivered(rootDir, run, goal, { now = new Date() } = {}) {
  const ledger = loadLedger(rootDir);
  const records = passingRecords(rootDir, run);
  const mutation = readMutation(rootDir, run);
  const changed = gatedFiles(rootDir, run);
  let added = 0;
  let resynced = 0;
  for (const { row } of touchedRows(rootDir, run, ledger)) {
    if (!commandPassed(row.command, records)) continue;
    row.covers = row.covers
      .map((cover) => ({ path: cover.path, hash: fileHash(rootDir, cover.path) }))
      .filter((cover) => cover.hash !== null);
    row.syncedAt = now.toISOString();
    row.syncedRunId = run.runId;
    resynced += 1;
  }
  ledger.rows = ledger.rows.filter((row) => (row.covers || []).length);
  for (const criterion of goal?.acceptanceCriteria || []) {
    const record = provingRecord(criterion, records);
    if (!record) continue;
    const formal = criterion?.verify?.formal && typeof criterion.verify.formal === 'object' ? criterion.verify.formal : null;
    const files = coveredFiles(rootDir, run, criterion, changed);
    // A formal proof also goes stale when its model or a property file changes.
    if (formal) {
      const prove = require('./prove.js');
      const target = prove.goalTargets({ acceptanceCriteria: [criterion] })[0];
      for (const file of target ? [target.model, ...target.sealed] : []) {
        if (!files.includes(file) && fileHash(rootDir, file) !== null) files.push(file);
      }
    }
    const covers = files.sort()
      .map((file) => ({ path: file, hash: fileHash(rootDir, file) }))
      .filter((cover) => cover.hash !== null);
    if (!covers.length) continue;
    const id = `${run.runId}:${criterion.id}`;
    const row = {
      id,
      runId: run.runId,
      ac: criterion.id,
      statement: String(criterion.statement || '').slice(0, 240),
      command: norm(record.command),
      layer: record.layer,
      covers,
      failedOnce: formal ? 'yes' : failedOnceOf(criterion, mutation),
      ...(formal ? { formal: { engine: formal.engine, model: require('./prove.js').goalTargets({ acceptanceCriteria: [criterion] })[0]?.model || String(formal.model), properties: [...(formal.properties || [])] } } : {}),
      createdAt: now.toISOString(),
      syncedAt: now.toISOString(),
      syncedRunId: run.runId
    };
    const index = ledger.rows.findIndex((item) => item.id === id);
    if (index === -1) ledger.rows.push(row);
    else ledger.rows[index] = row;
    added += 1;
  }
  if (added || resynced) saveLedger(rootDir, ledger);
  return { added, resynced };
}

// `proofs cover <path>`: the rows whose proof covers this file.
function coverQuery(rootDir, file, ledger = loadLedger(rootDir)) {
  const target = String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
  return ledger.rows
    .filter((row) => (row.covers || []).some((cover) => cover.path === target))
    .map((row) => ({ ...row, ...rowStatus(rootDir, row) }));
}

function retireRow(rootDir, id, { reason, by, now = new Date() } = {}) {
  if (!String(reason || '').trim()) {
    throw Object.assign(new Error('proofs retire needs --reason'), {
      code: 'INVALID_USAGE',
      why: 'A retired proof stops guarding its code; the reason is the only record of why that was safe.',
      fix: `ael proofs retire ${id || '<row>'} --reason "<why this proof no longer applies>"`
    });
  }
  const ledger = loadLedger(rootDir);
  const row = ledger.rows.find((item) => item.id === id);
  if (!row) {
    throw Object.assign(new Error(`No proof row ${id}`), {
      code: 'PROOF_NOT_FOUND',
      why: 'Only rows listed by `proofs status` can be retired.',
      fix: 'ael proofs status'
    });
  }
  ledger.rows = ledger.rows.filter((item) => item.id !== id);
  ledger.retired.push({ id, ac: row.ac, command: row.command, reason: String(reason).trim(), by: by || null, at: now.toISOString() });
  saveLedger(rootDir, ledger);
  return row;
}

module.exports = {
  FAILED_ONCE,
  PROOFS_FILE,
  blobHash,
  coverQuery,
  coveredFiles,
  failedOnceOf,
  fileHash,
  gatedFiles,
  isTestPath,
  isFormalRow,
  ledgerStatus,
  loadLedger,
  normCommand: norm,
  onDelivered,
  provingRecord,
  passingRecords,
  retireRow,
  rowStatus,
  saveLedger,
  staleProofProblems,
  touchedFiles,
  touchedRows
};
