'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ACTOR_ID, renameWithRetry, sleepSync, writePrivateFile, writePrivateJson } = require('./fsutil.js');

const RUN_STATES = Object.freeze({
  STARTED: 'STARTED',
  GOAL_FROZEN: 'GOAL_FROZEN',
  REPORTED: 'REPORTED',
  MAKER_COMPLETE: 'MAKER_COMPLETE',
  VERIFIED: 'VERIFIED',
  REVIEWED: 'REVIEWED',
  JUDGED_PASS: 'JUDGED_PASS',
  DELIVERED: 'DELIVERED',
  ESCALATED: 'ESCALATED',
  CANCELLED: 'CANCELLED'
});

const RUN_MODES = Object.freeze({
  REPORT_ONLY: 'REPORT_ONLY',
  ASSISTED: 'ASSISTED',
  UNATTENDED: 'UNATTENDED'
});

const ALLOWED_TRANSITIONS = Object.freeze({
  STARTED: ['GOAL_FROZEN', 'CANCELLED'],
  GOAL_FROZEN: ['STARTED', 'REPORTED', 'MAKER_COMPLETE', 'CANCELLED'],
  REPORTED: [],
  MAKER_COMPLETE: ['VERIFIED', 'CANCELLED'],
  VERIFIED: ['REVIEWED', 'CANCELLED'],
  REVIEWED: ['GOAL_FROZEN', 'JUDGED_PASS', 'ESCALATED', 'CANCELLED'],
  JUDGED_PASS: ['DELIVERED', 'CANCELLED'],
  DELIVERED: [],
  ESCALATED: [],
  CANCELLED: []
});

// `run --reopen`: a Run between the Maker gate and delivery may go back to
// GOAL_FROZEN for a new iteration when its change must be reworked (e.g. test
// fixes after the Judge passed). Only the reopen command passes `reopen: true`.
const REOPENABLE_STATES = new Set(['MAKER_COMPLETE', 'VERIFIED', 'REVIEWED', 'JUDGED_PASS']);

const TERMINAL_STATES = new Set([
  RUN_STATES.REPORTED,
  RUN_STATES.DELIVERED,
  RUN_STATES.ESCALATED,
  RUN_STATES.CANCELLED
]);

function runsDir(rootDir) {
  return path.join(rootDir, '.ai-engineering-loop', 'runs');
}

function assertRunId(runId) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(String(runId || ''))) {
    const err = new Error(`Invalid run id: ${runId || '(empty)'}`);
    err.code = 'INVALID_RUN_ID';
    throw err;
  }
  return runId;
}

const LOCK_STALE_MS = 60_000;
const LOCK_WAIT_MS = 10_000;

// Exclusive lock for read-modify-write updates. Waits for a live holder and
// steals a lock older than LOCK_STALE_MS (a crashed writer). Never creates
// the lock's directory, so a lookup of an unknown Run leaves no trace.
function withFileLock(lockPath, operation, { waitMs = LOCK_WAIT_MS, staleMs = LOCK_STALE_MS } = {}) {
  const deadline = Date.now() + waitMs;
  let descriptor;
  for (;;) {
    try {
      descriptor = fs.openSync(lockPath, 'wx', 0o600);
      fs.writeSync(descriptor, `${process.pid}\n`);
      break;
    } catch (error) {
      // No directory means nothing to protect yet; the operation reports it.
      if (error.code === 'ENOENT') return operation();
      if (error.code !== 'EEXIST') throw error;
      let stale = false;
      try {
        const stat = fs.lstatSync(lockPath);
        if (stat.isSymbolicLink() || !stat.isFile()) {
          const err = new Error(`${path.basename(lockPath)} must be a regular file`);
          err.code = 'UNSAFE_LOCK';
          throw err;
        }
        stale = Date.now() - stat.mtimeMs > staleMs;
      } catch (statError) {
        if (statError.code === 'UNSAFE_LOCK') throw statError;
        continue;
      }
      if (stale) {
        try { fs.unlinkSync(lockPath); } catch {}
        continue;
      }
      if (Date.now() >= deadline) {
        const err = new Error(`Another update holds ${path.basename(lockPath)}; try again`);
        err.code = 'RUN_STATE_BUSY';
        throw err;
      }
      sleepSync(25);
    }
  }
  try {
    return operation();
  } finally {
    fs.closeSync(descriptor);
    try { fs.unlinkSync(lockPath); } catch {}
  }
}

const atomicWritePrivateFile = writePrivateFile;
const atomicWriteJson = writePrivateJson;

function readJson(filePath, label) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (cause) {
    const err = new Error(`Unable to read ${label}: ${cause.message}`);
    err.code = 'INVALID_RUN_STATE';
    err.cause = cause;
    throw err;
  }
}

function getGitRevision(rootDir) {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch {
    return 'untracked';
  }
}

function newRunId(now = new Date()) {
  const timestamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `${timestamp}-${crypto.randomUUID().slice(0, 8)}`;
}

function runDisplayMetadata(task, displayName) {
  const normalizedTask = String(task || '').trim().replace(/\s+/g, ' ');
  const safeProposal = String(displayName || '').trim().replace(/\s+/g, ' ');
  const usableProposal = safeProposal &&
    safeProposal.length <= 100 &&
    !/[\u0000-\u001f/\\]/.test(safeProposal);
  const fallbackWords = normalizedTask
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 7);
  const fallback = fallbackWords.join(' ') || 'Untitled run';
  const name = usableProposal ? safeProposal : fallback;
  const slug = name.toLocaleLowerCase('en-US')
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'untitled-run';
  const keywords = [...new Set(
    normalizedTask.toLocaleLowerCase('en-US')
      .match(/[\p{L}\p{N}]{2,}/gu) || []
  )].slice(0, 20);
  return { displayName: name, slug, keywords };
}

function runStatePath(rootDir, runId) {
  return path.join(runsDir(rootDir), assertRunId(runId), 'state.json');
}

function currentRunPath(rootDir) {
  return path.join(runsDir(rootDir), 'current.json');
}

function writeWorkflowBundle(rootDir, runId, workflow) {
  if (!workflow) return null;
  const directory = path.join(runsDir(rootDir), runId);
  const { plan, state, events } = workflow;
  if (
    !plan?.graphHash ||
    state?.graphHash !== plan.graphHash ||
    !Array.isArray(events) ||
    events.length === 0
  ) {
    const err = new Error('Workflow bundle is invalid');
    err.code = 'INVALID_WORKFLOW_BUNDLE';
    throw err;
  }
  atomicWriteJson(path.join(directory, 'plan.json'), plan);
  atomicWriteJson(path.join(directory, 'workflow-state.json'), state);
  atomicWritePrivateFile(
    path.join(directory, 'events.jsonl'),
    `${events.map((event) => JSON.stringify(event)).join('\n')}\n`
  );
  return {
    recipeId: plan.recipe.id,
    recipeVersion: plan.recipe.version,
    sourceHash: plan.recipe.sourceHash,
    graphHash: plan.graphHash,
    ...(workflow.workflowSource ? { workflowSource: workflow.workflowSource } : {}),
    ...(workflow.workflowReason ? { workflowReason: workflow.workflowReason } : {})
  };
}

function loadRun(rootDir, runId) {
  const state = readJson(runStatePath(rootDir, runId), `run ${runId}`);
  if (
    state.runId !== runId ||
    !RUN_STATES[state.state] ||
    (state.mode != null && !Object.values(RUN_MODES).includes(state.mode))
  ) {
    const err = new Error(`Run ${runId} has an invalid state document`);
    err.code = 'INVALID_RUN_STATE';
    throw err;
  }
  return state;
}

function getCurrentRun(rootDir) {
  const pointer = currentRunPath(rootDir);
  if (!fs.existsSync(pointer)) return null;
  const { runId } = readJson(pointer, 'current run pointer');
  return loadRun(rootDir, assertRunId(runId));
}

function normalizeRunMode(mode) {
  const normalized = String(mode || RUN_MODES.ASSISTED).trim().replace(/-/g, '_').toUpperCase();
  if (!Object.hasOwn(RUN_MODES, normalized)) {
    const err = new Error(`Invalid run mode: ${mode}`);
    err.code = 'INVALID_RUN_MODE';
    throw err;
  }
  return RUN_MODES[normalized];
}

function createRun(
  rootDir,
  {
    task = '',
    runId = newRunId(),
    mode = RUN_MODES.ASSISTED,
    now = new Date(),
    workflow = null,
    displayName = '',
    constraints = '',
    tier = null
  } = {}
) {
  assertRunId(runId);
  const statePath = runStatePath(rootDir, runId);
  if (fs.existsSync(statePath)) {
    const err = new Error(`Run already exists: ${runId}`);
    err.code = 'RUN_EXISTS';
    throw err;
  }

  const timestamp = now.toISOString();
  const normalizedTask = String(task || '').trim();
  const normalizedConstraints = String(constraints || '').trim();
  if (normalizedConstraints.length > 8000) {
    const err = new Error('Run constraints must not exceed 8000 characters');
    err.code = 'INVALID_RUN_CONSTRAINTS';
    throw err;
  }
  const presentation = runDisplayMetadata(normalizedTask, displayName);
  const workflowMetadata = writeWorkflowBundle(rootDir, runId, workflow);
  const state = {
    schemaVersion: 1,
    runId,
    state: RUN_STATES.STARTED,
    mode: normalizeRunMode(mode),
    iteration: 1,
    task: normalizedTask,
    constraints: normalizedConstraints,
    ...presentation,
    startedRevision: getGitRevision(rootDir),
    createdAt: timestamp,
    updatedAt: timestamp,
    artifacts: {},
    ...(tier ? { tier } : {}),
    ...(workflowMetadata ? { workflow: workflowMetadata } : {}),
    history: [
      {
        from: null,
        to: RUN_STATES.STARTED,
        gate: 'start',
        at: timestamp
      }
    ]
  };

  atomicWriteJson(statePath, state);
  atomicWriteJson(currentRunPath(rootDir), { schemaVersion: 1, runId });
  return state;
}

function createOrResumeRun(
  rootDir,
  { task = '', runId, mode = null, forceNew = false, now = new Date(), workflow = null, tier = null } = {}
) {
  const current = getCurrentRun(rootDir);
  const requestedTask = String(task || '').trim();
  if (current && !TERMINAL_STATES.has(current.state) && !forceNew) {
    const same = (a, b) => String(a).trim().replace(/\s+/g, ' ').toLowerCase() === String(b).trim().replace(/\s+/g, ' ').toLowerCase();
    if (requestedTask && current.task && !same(requestedTask, current.task)) {
      const err = new Error(
        `Run ${current.runId} is still ${current.state}. Resume it or pass --new to start another task.`
      );
      err.code = 'ACTIVE_RUN';
      throw err;
    }
    if (mode && normalizeRunMode(mode) !== (current.mode || RUN_MODES.ASSISTED)) {
      const err = new Error(`Run ${current.runId} is already ${(current.mode || RUN_MODES.ASSISTED)}; mode cannot change during a run.`);
      err.code = 'RUN_MODE_MISMATCH';
      throw err;
    }
    if (workflow && current.workflow?.graphHash !== workflow.plan.graphHash) {
      const err = new Error(`Run ${current.runId} is bound to a different workflow graph.`);
      err.code = 'RUN_WORKFLOW_MISMATCH';
      throw err;
    }
    return { run: current, resumed: true };
  }
  return {
    run: createRun(rootDir, {
      task: requestedTask,
      ...(runId ? { runId } : {}),
      mode: mode || RUN_MODES.ASSISTED,
      now,
      workflow,
      tier
    }),
    resumed: false
  };
}

function runStateLockPath(rootDir, runId) {
  return `${runStatePath(rootDir, runId)}.lock`;
}

function updateRunDisplayName(rootDir, runId, displayName, options = {}) {
  return withFileLock(runStateLockPath(rootDir, runId), () => updateRunDisplayNameLocked(rootDir, runId, displayName, options));
}

function updateRunDisplayNameLocked(rootDir, runId, displayName, { actor = 'human', now = new Date() } = {}) {
  const run = loadRun(rootDir, runId);
  const proposed = String(displayName || '').trim().replace(/\s+/g, ' ');
  if (!proposed || proposed.length > 100 || /[\u0000-\u001f/\\]/.test(proposed)) {
    const err = new Error('Display Name must be 1-100 characters without control characters or path separators');
    err.code = 'INVALID_RUN_DISPLAY_NAME';
    throw err;
  }
  if (!ACTOR_ID.test(String(actor))) {
    const err = new Error('Display Name actor must be a short account identifier');
    err.code = 'INVALID_RUN_ACTOR';
    throw err;
  }
  const timestamp = now.toISOString();
  const presentation = runDisplayMetadata(run.task, proposed);
  const next = {
    ...run,
    ...presentation,
    runId: run.runId,
    updatedAt: timestamp,
    history: [
      ...(run.history || []),
      {
        from: run.state,
        to: run.state,
        gate: 'run-metadata',
        at: timestamp,
        actor: String(actor),
        displayName: presentation.displayName
      }
    ]
  };
  atomicWriteJson(runStatePath(rootDir, runId), next);
  return next;
}

// Locked so concurrent gates, Studio actions, and display-name edits re-read
// the latest state instead of overwriting each other's history.
function transitionRun(rootDir, runId, to, options = {}) {
  return withFileLock(runStateLockPath(rootDir, runId), () => transitionRunLocked(rootDir, runId, to, options));
}

function transitionRunLocked(
  rootDir,
  runId,
  to,
  {
    gate,
    artifacts = {},
    reason = null,
    incrementIteration = false,
    statePatch = {},
    historyMetadata = {},
    dropArtifacts = [],
    reopen = false,
    recapture = false,
    now = new Date()
  } = {}
) {
  const run = loadRun(rootDir, runId);
  if (!RUN_STATES[to]) {
    const err = new Error(`Unknown run state: ${to}`);
    err.code = 'UNKNOWN_RUN_STATE';
    throw err;
  }
  const reopening = reopen === true && to === RUN_STATES.GOAL_FROZEN && REOPENABLE_STATES.has(run.state);
  // `gate maker` again before the verification gate: nothing is bound to the
  // old diff yet, so it is replaced in the same iteration.
  const recapturing = recapture === true && run.state === RUN_STATES.MAKER_COMPLETE
    && to === RUN_STATES.MAKER_COMPLETE && !run.artifacts?.verification;
  if (!reopening && !recapturing && !ALLOWED_TRANSITIONS[run.state].includes(to)) {
    const err = new Error(`Invalid transition: ${run.state} -> ${to}`);
    err.code = 'INVALID_TRANSITION';
    throw err;
  }

  const timestamp = now.toISOString();
  const next = {
    ...run,
    ...statePatch,
    runId: run.runId,
    state: to,
    iteration: incrementIteration ? run.iteration + 1 : run.iteration,
    updatedAt: timestamp,
    artifacts: Object.fromEntries(Object.entries({ ...run.artifacts, ...artifacts }).filter(([key]) => !dropArtifacts.includes(key))),
    history: [
      ...run.history,
      {
        from: run.state,
        to,
        gate: gate || 'unspecified',
        at: timestamp,
        ...(reason ? { reason } : {}),
        ...historyMetadata
      }
    ]
  };
  atomicWriteJson(runStatePath(rootDir, runId), next);
  atomicWriteJson(currentRunPath(rootDir), { schemaVersion: 1, runId });
  if (TERMINAL_STATES.has(to)) {
    try {
      require('./personal-workflow.js').appendRunSummary(rootDir, next, { now });
    } catch {
      // The run summary is advisory history; it must never undo a terminal transition.
    }
  }
  return next;
}

module.exports = {
  RUN_STATES,
  RUN_MODES,
  ALLOWED_TRANSITIONS,
  TERMINAL_STATES,
  REOPENABLE_STATES,
  runsDir,
  assertRunId,
  runStatePath,
  runStateLockPath,
  currentRunPath,
  atomicWritePrivateFile,
  atomicWriteJson,
  renameWithRetry,
  withFileLock,
  getGitRevision,
  newRunId,
  runDisplayMetadata,
  normalizeRunMode,
  loadRun,
  getCurrentRun,
  createRun,
  createOrResumeRun,
  updateRunDisplayName,
  transitionRun
};
