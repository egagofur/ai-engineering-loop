'use strict';

// A-01: one ranked feed of improvement proposals, so an agent can be
// proactive without the human ever typing `ael`. Every item comes from
// recorded data (never a model's opinion), names the exact command the agent
// runs after a human yes, and carries a fingerprint of its evidence. A
// declined item comes back only when its evidence changes; a muted kind never
// comes back. Nothing here applies a proposal: the agent runs `apply` after
// the human says yes, then records the answer with `proposals accept`.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { userStatePath } = require('./user-state.js');

const STATE_FILE = 'proposals-state.json';
const KIND_PRIORITY = Object.freeze(['missing-init', 'host-skills-stale', 'review-profile', 'gate-failure-hotspot', 'transcript-lesson', 'correction', 'workflow-suggest', 'skill-install']);
const ANSWERS = Object.freeze({ accept: 'accepted', decline: 'declined', mute: 'muted' });
const HOTSPOT_MIN = 3;
const SKILL_INSTALL_MIN_RUNS = 3;

function fingerprintOf(kind, evidence) {
  return crypto.createHash('sha256').update(`${kind}\n${JSON.stringify(evidence)}`).digest('hex').slice(0, 16);
}

function item(kind, { title, why, apply, undo = null, evidence }) {
  const fingerprint = fingerprintOf(kind, evidence);
  return { id: `${kind}:${fingerprint.slice(0, 8)}`, kind, title, why, apply, undo, fingerprint };
}

function readState(home) {
  try {
    return JSON.parse(fs.readFileSync(userStatePath(STATE_FILE, home), 'utf8'));
  } catch {
    return { schemaVersion: 1, items: {}, mutedKinds: [] };
  }
}

function writeState(home, state) {
  const file = userStatePath(STATE_FILE, home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

// --- sources -----------------------------------------------------------

function missingInit(rootDir) {
  if (fs.existsSync(path.join(rootDir, '.ai-engineering-loop'))) return [];
  if (!fs.existsSync(path.join(rootDir, '.git'))) return [];
  return [item('missing-init', {
    title: 'Set up AEL in this repository',
    why: ['no .ai-engineering-loop/ directory in this git repository'],
    apply: 'npx ai-engineering-loop init',
    undo: 'remove the .ai-engineering-loop/ directory',
    evidence: { root: path.basename(rootDir) }
  })];
}

function hostSkillsStale(home) {
  try {
    const status = require('./sync-hosts.js').hostSkillStatus({ home });
    if (!status.stale) return [];
    return [item('host-skills-stale', {
      title: 'Update the AEL skill in your coding agents',
      why: [`${status.staleFiles} host skill file(s) differ from this AEL version`],
      apply: 'npx ai-engineering-loop sync-hosts',
      undo: 'files you edited are backed up to <file>.ael-backup',
      evidence: { staleFiles: status.staleFiles, version: status.installedVersion || null }
    })];
  } catch {
    return [];
  }
}

function reviewProfile(rootDir) {
  try {
    const result = require('./calibration.js').calibrate(rootDir);
    if ((result.daMiss || 0) < 2) return [];
    const policy = require('./runtime-policy.js').loadPolicy(rootDir);
    if (policy.reviewProfile && policy.reviewProfile !== 'lean') return [];
    return [item('review-profile', {
      title: 'Use the standard review profile',
      why: [`${result.daMiss} problem(s) found after delivery were missed by the Devil's Advocate (calibrate)`],
      apply: 'npx ai-engineering-loop policy set --review-profile standard',
      undo: 'npx ai-engineering-loop policy set --review-profile lean',
      evidence: { daMiss: result.daMiss, outcomes: result.outcomes }
    })];
  } catch {
    return [];
  }
}

function gateFailureHotspots(rootDir) {
  const failures = require('./gate-failures.js');
  let runs = [];
  try {
    runs = fs.readdirSync(require('./run-state.js').runsDir(rootDir)).sort().slice(-20);
  } catch {
    return [];
  }
  const byRule = {};
  for (const runId of runs) {
    const rules = new Set(failures.readGateFailures(rootDir, runId).map((row) => row.rule));
    for (const rule of rules) (byRule[rule] || (byRule[rule] = [])).push(runId);
  }
  return Object.entries(byRule).filter(([, ids]) => ids.length >= HOTSPOT_MIN).map(([rule, ids]) => item('gate-failure-hotspot', {
    title: `Agents keep failing the same gate rule: ${rule}`,
    why: [`${ids.length} of the last ${runs.length} Runs failed ${rule}`, `Runs: ${ids.slice(-3).join(', ')}`],
    apply: `Add one line to .ai-engineering-loop/lessons.md that prevents "${rule}" (what to do before that gate), with today's date`,
    undo: 'delete that line',
    evidence: { rule, runs: ids }
  }));
}

// A-05: a rule over the usage ledger. Checking (reviewer + judge +
// verification) above 60% of role-labelled tokens across at least 5 Runs,
// while the review profile is heavier than lean, suggests going lean.
const CHECKING_SHARE = 0.6;
const MIN_USAGE_RUNS = 5;

function tokenShare(rootDir) {
  try {
    const entries = require('./budget.js').readAllUsage(rootDir).filter((entry) => entry.role);
    const runs = new Set(entries.map((entry) => entry.runId));
    if (runs.size < MIN_USAGE_RUNS) return [];
    const total = entries.reduce((sum, entry) => sum + entry.totalTokens, 0);
    const checking = entries.filter((entry) => ['reviewer', 'judge', 'verification'].includes(entry.role)).reduce((sum, entry) => sum + entry.totalTokens, 0);
    const share = total ? checking / total : 0;
    const policy = require('./runtime-policy.js').loadPolicy(rootDir);
    if (share <= CHECKING_SHARE || (policy.reviewProfile || 'lean') === 'lean') return [];
    return [item('review-profile', {
      title: 'Review is most of your token spend; try the lean review profile',
      why: [`reviewer + judge + verification took ${Math.round(share * 100)}% of role-labelled tokens over ${runs.size} Runs`],
      apply: 'npx ai-engineering-loop policy set --review-profile lean',
      undo: `npx ai-engineering-loop policy set --review-profile ${policy.reviewProfile}`,
      evidence: { share: Math.round(share * 100), runs: runs.size }
    })];
  } catch {
    return [];
  }
}

function transcriptLessons(rootDir) {
  const entries = require('./transcript-lessons.js').loadTranscriptLessons(rootDir);
  return entries.filter((entry) => entry.sessions >= 2 || entry.requested).slice(0, 3).map((entry) => item('transcript-lesson', {
    title: `You keep correcting this: ${String(entry.lesson).slice(0, 80)}`,
    why: [`${entry.sessions} session(s), ${entry.occurrences} correction(s)${entry.requested ? ', asked for a rule' : ''} (learn --transcripts)`],
    apply: entry.suggestedFix?.command || `Add the lesson to .ai-engineering-loop/lessons.md: ${String(entry.lesson).slice(0, 120)}`,
    undo: 'delete that lesson line',
    evidence: { id: entry.id, sessions: entry.sessions }
  }));
}

// C3 (#218): the same human correction in 2+ Runs. The proposal drafts an
// eval case; promoting a rule stays a separate, human step.
function repeatedCorrections(rootDir) {
  try {
    return require('./corrections.js').repeatedCorrections(rootDir).slice(0, 3).map((cluster) => item('correction', {
      title: `Same ${cluster.kind} correction in ${cluster.runIds.length} Runs: ${String(cluster.text).slice(0, 80)}`,
      why: [`${cluster.items.length} correction(s) of kind ${cluster.kind} across Runs ${cluster.runIds.join(', ')} (.ai-engineering-loop/corrections.jsonl)`, 'turn it into an eval case, or add a line to .ai-engineering-loop/lessons.md'],
      apply: `npx ai-engineering-loop corrections to-eval ${cluster.id}`,
      undo: `delete evals/cases/drafts/correction-${cluster.kind}-${cluster.id.slice(2).toLowerCase()}.json`,
      evidence: { id: cluster.id, runs: cluster.runIds.length }
    }));
  } catch {
    return [];
  }
}

function workflowSuggest(rootDir, home) {
  try {
    const workflow = require('./personal-workflow.js');
    workflow.suggestProposals({ home, rootDir });
    return workflow.listProposals(home).filter((record) => record.status === 'pending').slice(0, 2).map((record) => item('workflow-suggest', {
      title: `Adjust your workflow: ${record.kind}`,
      why: [`from ${record.evidence?.runIds?.length || 'recent'} Run(s) in your history`],
      apply: `npx ai-engineering-loop workflow accept --proposal ${record.id} --by "<their name>"`,
      undo: 'npx ai-engineering-loop workflow show, then reject or edit',
      evidence: { id: record.id }
    }));
  } catch {
    return [];
  }
}

function skillUsagePath(home) {
  return userStatePath('skill-usage.jsonl', home);
}

// R-09 follow-up: `skills show` records one line; a skill loaded in several
// Runs of a repo becomes a proposal to install it permanently.
function recordSkillUse(home, { rootDir, name, runId = null, now = new Date() }) {
  try {
    const repo = require('./personal-workflow.js').repoHash(rootDir);
    const file = skillUsagePath(home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ at: now.toISOString(), repo, name, runId })}\n`, { mode: 0o600 });
  } catch {
    // Usage tracking never blocks showing a skill.
  }
}

function skillInstall(rootDir, home) {
  let lines = [];
  try {
    lines = fs.readFileSync(skillUsagePath(home), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
  const repo = require('./personal-workflow.js').repoHash(rootDir);
  const runsBySkill = {};
  for (const row of lines.filter((entry) => entry.repo === repo)) {
    (runsBySkill[row.name] || (runsBySkill[row.name] = new Set())).add(row.runId || row.at.slice(0, 10));
  }
  const catalog = require('./skills-catalog.js').loadCatalog();
  return Object.entries(runsBySkill).filter(([, runs]) => runs.size >= SKILL_INSTALL_MIN_RUNS).flatMap(([name, runs]) => {
    const skill = catalog.find((entry) => entry.name === name);
    if (!skill) return [];
    return [item('skill-install', {
      title: `Install ${name} permanently (pack ${skill.pack})`,
      why: [`loaded on demand in ${runs.size} Runs of this repository`],
      apply: `npx ai-engineering-loop sync-hosts --pack ${skill.pack}`,
      undo: 'npx ai-engineering-loop sync-hosts --pack core --prune',
      evidence: { name, runs: runs.size >= 10 ? '10+' : runs.size }
    })];
  });
}

function collect(rootDir, home) {
  return [
    ...missingInit(rootDir),
    ...hostSkillsStale(home),
    ...reviewProfile(rootDir),
    ...tokenShare(rootDir),
    ...gateFailureHotspots(rootDir),
    ...transcriptLessons(rootDir),
    ...repeatedCorrections(rootDir),
    ...workflowSuggest(rootDir, home),
    ...skillInstall(rootDir, home)
  ];
}

function listProposals(rootDir, { home, all = false, limit = null } = {}) {
  const state = readState(home);
  const items = collect(rootDir, home)
    .map((entry) => ({ ...entry, state: state.items[entry.id]?.fingerprint === entry.fingerprint ? state.items[entry.id].state : 'pending' }))
    .filter((entry) => all || (entry.state === 'pending' && !state.mutedKinds.includes(entry.kind)))
    .sort((a, b) => KIND_PRIORITY.indexOf(a.kind) - KIND_PRIORITY.indexOf(b.kind) || a.id.localeCompare(b.id));
  return Number.isInteger(limit) && limit > 0 ? items.slice(0, limit) : items;
}

function answerProposal(rootDir, { home, id, answer, by, mode = 'ASSISTED', now = new Date() }) {
  if (!ANSWERS[answer]) throw Object.assign(new Error(`Unknown answer "${answer}"`), { code: 'INVALID_USAGE', why: 'A proposal is accepted, declined or muted.', fix: 'npx ai-engineering-loop proposals accept|decline|mute --id <id> --by <name>' });
  if (!String(by || '').trim() || /^(agent|ael|ael-agent|ael-auto|claude|codex|gpt|gemini|grok|assistant|bot|ai)$|-?bot$|^(claude|gpt|gemini|grok)-/i.test(String(by).trim())) {
    throw Object.assign(new Error('--by must be the human who answered'), { code: 'INVALID_USAGE', why: 'Proposals change persistent config only on a human yes.', fix: `npx ai-engineering-loop proposals ${answer} --id ${id} --by "<their name>"` });
  }
  if (mode === 'UNATTENDED' && answer === 'accept') {
    throw Object.assign(new Error('UNATTENDED Runs cannot accept proposals'), { code: 'UNATTENDED_REFUSED', why: 'Nobody is there to say yes; proposals wait for a human.', fix: 'Leave it pending; the human sees it at the next attended session.' });
  }
  const found = collect(rootDir, home).find((entry) => entry.id === id);
  if (!found) throw Object.assign(new Error(`No current proposal ${id}`), { code: 'UNKNOWN_PROPOSAL', why: 'Its evidence changed or it was never listed.', fix: 'npx ai-engineering-loop proposals --json' });
  const state = readState(home);
  state.items[id] = { state: ANSWERS[answer], fingerprint: found.fingerprint, kind: found.kind, by: String(by).trim(), at: now.toISOString() };
  if (answer === 'mute' && !state.mutedKinds.includes(found.kind)) state.mutedKinds.push(found.kind);
  writeState(home, state);
  return { id, kind: found.kind, state: ANSWERS[answer] };
}

module.exports = { STATE_FILE, KIND_PRIORITY, fingerprintOf, listProposals, answerProposal, recordSkillUse, collect };
