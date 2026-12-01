'use strict';

// A-03: outcomes the agent can see without a human typing them. A bugfix Run
// whose gated diff touches files a Run delivered in the last 14 days records a
// `bug` outcome on that delivered Run (by `ael-auto`, with the evidence), once
// per pair. Reverts are already counted from git by calibrate (C-24).

const fs = require('fs');
const path = require('path');
const { runsDir } = require('./run-state.js');
const { changedFilesFromDiff } = require('./impact-map.js');
const { OUTCOMES_FILE, recordOutcome } = require('./calibration.js');

const WINDOW_DAYS = 14;
const BUGFIX_TASK = /\b(fix|fixes|bug|bugfix|regression|broke|broken|crash|error|rusak|salah|gagal)\b/i;
const AUTO_BY = 'ael-auto';

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function diffFiles(rootDir, runId) {
  try {
    return changedFilesFromDiff(fs.readFileSync(path.join(runsDir(rootDir), runId, 'diff.patch'), 'utf8'));
  } catch {
    return [];
  }
}

function deliveredAt(state) {
  const entry = (state.history || []).filter((item) => item.to === 'DELIVERED').at(-1);
  return Date.parse(entry?.at || state.updatedAt || '') || null;
}

function alreadyRecorded(rootDir, deliveredRunId, newRunId) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(runsDir(rootDir), deliveredRunId, OUTCOMES_FILE), 'utf8');
  } catch {
    return false;
  }
  return text.split('\n').some((line) => line.includes(`"followUpRun":"${newRunId}"`));
}

function recordFollowUpFixes(rootDir, run, { now = new Date() } = {}) {
  if (!BUGFIX_TASK.test(String(run.task || ''))) return [];
  const touched = new Set(diffFiles(rootDir, run.runId));
  if (!touched.size) return [];
  let ids = [];
  try {
    ids = fs.readdirSync(runsDir(rootDir)).filter((id) => id !== run.runId);
  } catch {
    return [];
  }
  const recorded = [];
  for (const id of ids) {
    const state = readJson(path.join(runsDir(rootDir), id, 'state.json'));
    if (state?.state !== 'DELIVERED') continue;
    const at = deliveredAt(state);
    if (!at || now.getTime() - at > WINDOW_DAYS * 86400000 || at > now.getTime()) continue;
    const overlap = diffFiles(rootDir, id).filter((file) => touched.has(file));
    if (!overlap.length || alreadyRecorded(rootDir, id, run.runId)) continue;
    recorded.push(recordOutcome(rootDir, {
      runId: id,
      source: 'bug',
      location: overlap[0],
      summary: `follow-up bugfix Run ${run.runId} changed ${overlap.length} file(s) this Run delivered`,
      evidence: { kind: 'follow-up-fix', followUpRun: run.runId, files: overlap.slice(0, 5) },
      by: AUTO_BY,
      now
    }));
  }
  return recorded;
}

module.exports = { WINDOW_DAYS, BUGFIX_TASK, AUTO_BY, recordFollowUpFixes };
