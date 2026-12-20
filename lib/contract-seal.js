'use strict';

// Run contract seal. The files that decide how a change is judged live in
// .ai-engineering-loop/, which every Run diff excludes (lib/change-diff.js).
// Without a seal the Maker could rewrite them mid-Run (swap the test command
// for `true`, delete a promoted rule or a proof row) and no gate would see it.
// The seal records their hashes when the Goal is frozen; every later gate
// recomputes them and refuses on a difference (CONTRACT_CHANGED). Only a
// human can accept a changed contract (`contract reseal --by <human>`).

const fs = require('fs');
const path = require('path');
const { sha256 } = require('./fsutil.js');

const CONTRACT_FILES = Object.freeze([
  '.ai-engineering-loop/verification.md',
  '.ai-engineering-loop/rules.json',
  '.ai-engineering-loop/workflow.md',
  '.ai-engineering-loop/runtime-policy.json'
]);
const PROOFS_FILE = '.ai-engineering-loop/proofs.json';

// Fields that switch the CLI on or off rather than decide how a change is
// judged; toggling them during a Run (e.g. `budget kill`) is not a contract
// change.
const POLICY_RUNTIME_FIELDS = Object.freeze(['killSwitch']);

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function hashOrNull(rootDir, rel) {
  let bytes;
  try {
    bytes = fs.readFileSync(path.join(rootDir, rel));
  } catch (cause) {
    if (cause.code === 'ENOENT' || cause.code === 'EISDIR') return null;
    throw cause;
  }
  if (rel.endsWith('runtime-policy.json')) {
    try {
      const policy = JSON.parse(bytes.toString('utf8'));
      for (const field of POLICY_RUNTIME_FIELDS) delete policy[field];
      return sha256(canonicalJson(policy));
    } catch {
      // Unparseable policy: hash the bytes, so any edit still shows.
    }
  }
  return sha256(bytes);
}

function readProofs(rootDir) {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(rootDir, PROOFS_FILE), 'utf8'));
    return {
      rows: Array.isArray(value.rows) ? value.rows : [],
      retired: Array.isArray(value.retired) ? value.retired : []
    };
  } catch {
    return { rows: [], retired: [] };
  }
}

// { sealedAt, files: { path: sha256|null }, proofRows: [ids] }
// With the frozen Goal, the property files of its formal models that exist at
// freeze (a TLA+ .cfg/.matrix, a Lean .statements) are sealed too: weakening an
// invariant mid-Run is a contract change, not a code change (Prove stage).
function captureSeal(rootDir, { now = new Date(), goal = null } = {}) {
  const files = {};
  for (const rel of CONTRACT_FILES) files[rel] = hashOrNull(rootDir, rel);
  if (goal) {
    for (const rel of require('./prove.js').sealedFiles(rootDir, goal)) files[rel] = hashOrNull(rootDir, rel);
  }
  const proofRows = readProofs(rootDir).rows.map((row) => String(row.id || '')).filter(Boolean).sort();
  return { sealedAt: now.toISOString(), files, proofRows };
}

// What changed since the seal: [{ path, change: changed|created|deleted }]
// plus proof rows that disappeared without a `proofs retire` entry.
function contractChanges(rootDir, seal) {
  if (!seal || typeof seal !== 'object' || !seal.files) return { sealed: false, files: [], proofRows: [] };
  const files = [];
  for (const [rel, before] of Object.entries(seal.files)) {
    const now = hashOrNull(rootDir, rel);
    if (now === before) continue;
    files.push({ path: rel, change: before === null ? 'created' : now === null ? 'deleted' : 'changed' });
  }
  const ledger = readProofs(rootDir);
  const present = new Set(ledger.rows.map((row) => String(row.id || '')));
  const retired = new Set(ledger.retired.map((entry) => String(entry.id || '')));
  const proofRows = (seal.proofRows || []).filter((id) => !present.has(id) && !retired.has(id));
  return { sealed: true, files, proofRows };
}

function changeLines(changes) {
  return [
    ...changes.files.map((item) => `${item.path}: ${item.change} since the Goal was frozen`),
    ...changes.proofRows.map((id) => `${PROOFS_FILE}: row ${id} was removed without \`proofs retire\``)
  ];
}

// Throws a gate error (CONTRACT_CHANGED) when the sealed contract changed.
// Runs sealed before this check existed carry no seal and pass.
function assertContractSealed(rootDir, run, stage, gateError) {
  const changes = contractChanges(rootDir, run?.contractSeal);
  if (!changes.sealed || (!changes.files.length && !changes.proofRows.length)) return;
  const runId = run.runId;
  throw gateError(`${stage} refused: the Run contract changed after the Goal was frozen (CONTRACT_CHANGED)`, changeLines(changes), {
    why: 'verification.md, rules.json, workflow.md, runtime-policy.json, the proof ledger and the property files of the Goal\'s formal models decide how this change is judged. They are outside the Run diff, so an edit made during the Run would rewrite the rules the change is checked against.',
    fix: `Restore the listed file(s) to their state at freeze (e.g. \`git checkout -- <file>\` or undo the edit). If a person meant to change them, that person runs \`contract reseal --run ${runId} --by "<their name>" --reason "<why>"\`.`
  });
}

// A person accepts the current contract files. The previous seal is
// returned so the caller can keep it in the Run history.
function reseal(rootDir, runId, { actor, reason, now = new Date(), studioSession = false, interactiveConfirmed = false, env = process.env } = {}) {
  const { loadRun, withFileLock, runStateLockPath, runStatePath, atomicWriteJson } = require('./run-state.js');
  const why = String(reason || '').trim();
  if (!why || why.length > 500) {
    throw Object.assign(new Error('contract reseal needs --reason (1-500 characters)'), {
      code: 'INVALID_USAGE',
      why: 'A resealed contract changes the rules this Run is judged by; the reason is the only record of why that was safe.',
      fix: `contract reseal --run ${runId} --by "<your name>" --reason "<why the contract changed>"`
    });
  }
  const { assertFreezeChannel, freezeMode } = require('./goal-freeze-approval.js');
  const approval = assertFreezeChannel({ runId, studioSession, interactiveConfirmed, env, mode: freezeMode(rootDir) });
  const human = require('./goal-runtime.js').humanFreezeActor(actor, runId, env);
  return withFileLock(runStateLockPath(rootDir, runId), () => {
    const run = loadRun(rootDir, runId);
    if (!run.contractSeal) {
      throw Object.assign(new Error(`Run ${runId} has no contract seal`), {
        code: 'CONTRACT_UNSEALED',
        why: 'The seal is written when the Goal is frozen; this Run was frozen before seals existed or is not frozen yet.',
        fix: 'Nothing to reseal. Freeze the Goal first (`goal freeze`), which writes the seal.'
      });
    }
    const changes = contractChanges(rootDir, run.contractSeal);
    const timestamp = now.toISOString();
    let goal = null;
    try {
      goal = require('./claimed-vs-reality.js').loadFrozenGoal(rootDir, run);
    } catch {
      goal = null;
    }
    const updated = {
      ...run,
      contractSeal: { ...captureSeal(rootDir, { now, goal }), resealedBy: human, approval },
      updatedAt: timestamp,
      history: [
        ...(run.history || []),
        { from: run.state, to: run.state, gate: 'contract-reseal', at: timestamp, actor: human, approval, reason: why, changed: changeLines(changes), previousSeal: run.contractSeal }
      ]
    };
    atomicWriteJson(runStatePath(rootDir, runId), updated);
    return { run: updated, changes, previous: run.contractSeal };
  });
}

module.exports = {
  CONTRACT_FILES,
  PROOFS_FILE,
  captureSeal,
  contractChanges,
  changeLines,
  assertContractSealed,
  reseal
};
