'use strict';

// G-04 goal-critic output, and the C5 (#217) freeze check that a T2 Goal was
// read by the critic at the revision being frozen.

const fs = require('fs');
const path = require('path');

const KINDS = Object.freeze(['missing-edge-case', 'weak-answer', 'unchecked-assumption', 'sunny-path', 'untestable', 'ambiguous', 'conflict']);

const text = (value) => String(value ?? '').trim();

// Keep at most 5 items. An unknown kind becomes "other" so the human still
// sees the item. `ambiguous` keeps its readings; `conflict` keeps its ACs.
function normalizeCriticItems(items) {
  return (Array.isArray(items) ? items : []).slice(0, 5).map((item) => {
    const kind = KINDS.includes(item?.kind) ? item.kind : 'other';
    const out = { kind, where: text(item?.where), issue: text(item?.issue), suggest: text(item?.suggest) };
    if (kind === 'ambiguous') out.readings = (Array.isArray(item?.readings) ? item.readings : []).map(text).filter(Boolean).slice(0, 3);
    if (kind === 'conflict') {
      const named = Array.isArray(item?.acs) ? item.acs.map(text) : (out.where.match(/AC-\d+/g) || []);
      out.acs = [...new Set(named.filter(Boolean))].slice(0, 4);
    }
    if (kind === 'other' && item?.kind) out.reportedKind = text(item.kind).slice(0, 40);
    return out;
  });
}

function criticPath(rootDir, runId) {
  return path.join(rootDir, '.ai-engineering-loop', 'runs', runId, 'goal-critic.json');
}

function readCritic(rootDir, runId) {
  try {
    return JSON.parse(fs.readFileSync(criticPath(rootDir, runId), 'utf8'));
  } catch {
    return null;
  }
}

// null when the freeze may go on; otherwise { code, message, why, fix }.
function criticFreezeProblem(rootDir, run, revision) {
  if (run?.tier?.current !== 'T2') return null;
  if (require('./ablation.js').ablated(rootDir, 'critic', run.runId)) return null;
  const critic = readCritic(rootDir, run.runId);
  if (critic && Number(critic.revision) === Number(revision)) return null;
  return {
    code: 'GOAL_CRITIC_MISSING',
    message: critic
      ? `The goal-critic read revision ${critic.revision}, but revision ${revision} is being frozen`
      : `No goal-critic output for Goal revision ${revision}`,
    why: 'A T2 Goal is frozen for a risky change; the goal-critic reads the draft for missing edge cases, ambiguous wording and conflicting ACs before the human locks it.',
    fix: `Spawn a fresh goal-critic with the draft Goal and RUN_DIR/probe.json, save its JSON, then run \`goal critic --run ${run.runId} --file <output> --json\` and freeze again.`
  };
}

module.exports = { KINDS, normalizeCriticItems, readCritic, criticFreezeProblem };
