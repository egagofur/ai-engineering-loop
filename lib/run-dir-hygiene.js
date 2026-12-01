'use strict';

// R-04: agents (cheap ones especially) invent artifact names next to the
// real ones (`da-iter2.json`, `goal.md` copies, leftover templates). The gate
// reads only the real names, so a stray file is evidence nobody checks.
// Stage gates warn with the real name; delivery removes leftover templates.

const fs = require('fs');
const path = require('path');
const { runsDir } = require('./run-state.js');

const KNOWN = new Set([
  'state.json', 'plan.json', 'workflow-state.json', 'events.jsonl', 'lifecycle.jsonl', 'interactions.jsonl', 'escalation.json',
  'goal-contract.json', 'goal-contract.md', 'goal-draft.json', 'goal.json', 'goal.md', 'goal-critic.json', 'probe.json', 'repro-goal.json',
  'diff.patch', 'diff.sha256', 'verification.json', 'verification-summary.json', 'final-verification.json', 'baseline.json',
  'findings.json', 'open-findings.json', 'review-inputs.json', 'review-raw.txt', 'verdict.json', 'iterations.jsonl', 'fix-pass.json',
  'delivery.json', 'receipt.json', 'receipt.md', 'report.json', 'run-summary.json', 'run-summary.md', 'follow-ups.json',
  'impact-map.json', 'impact-drift.json', 'guard-events.json', 'gate-failures.jsonl', 'outcomes.jsonl', 'merge.json',
  'proofs.json', 'provenance.json', 'risk.json', 'safety-fact.json', 'sandbox-evidence.json', 'spike.json', 'decisions.json',
  'simplification-log.json', 'root-cause-analysis.md', 'CANCELLED'
]);
const STAGE_LIKE = /^(da|devil|judge|verdict|findings?|goal|review|verification|delivery)([-_.]|$)/i;
const REAL_NAME = Object.freeze({ da: 'findings.json (via `review ingest`)', devil: 'findings.json (via `review ingest`)', judge: 'verdict.json', verdict: 'verdict.json', finding: 'findings.json', findings: 'findings.json', goal: 'goal-contract.json (via `goal draft`/`goal freeze`)', review: 'findings.json', verification: 'verification.json (via `verify`)', delivery: 'delivery.json (via `deliver`)' });

function runFiles(rootDir, runId) {
  try {
    return fs.readdirSync(path.join(runsDir(rootDir), runId), { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

function strayArtifacts(rootDir, runId) {
  return runFiles(rootDir, runId)
    .filter((name) => !KNOWN.has(name) && !/\.v\d+\.json$/.test(name) && STAGE_LIKE.test(name))
    .map((name) => {
      const key = name.toLowerCase().match(STAGE_LIKE)[1];
      const real = REAL_NAME[key] || 'the stage artifact the gate reads';
      return { file: name, template: /\.template\.json$/.test(name), warning: `${name} is not read by any gate; the real artifact is ${real}.` };
    });
}

function removeLeftoverTemplates(rootDir, runId) {
  const removed = [];
  for (const name of runFiles(rootDir, runId).filter((file) => /\.template\.json$/.test(file))) {
    try {
      fs.rmSync(path.join(runsDir(rootDir), runId, name));
      removed.push(name);
    } catch {
      // A file that cannot be removed stays; it was never evidence.
    }
  }
  return removed;
}

module.exports = { KNOWN, strayArtifacts, removeLeftoverTemplates };
