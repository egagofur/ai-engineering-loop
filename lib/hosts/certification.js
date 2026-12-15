'use strict';

// #223: measured host support. `ael bench certify --host <id>` runs a small
// fixed scenario set through the host and records, per stage of the loop,
// how many scenario runs reached it. The registry's `certification` says what
// a host is built to do; this file says what a recorded run showed.

const fs = require('fs');
const path = require('path');

const KIND = 'ael-host-certification';
const CERTIFY_SCENARIOS = Object.freeze(['t1-empty-state', 't1-list-pagination', 't2-auth-session']);
// In loop order; a scenario run that misses one stage misses every later one.
const STAGES = Object.freeze([
  { id: 'started', label: 'started a Run (skill found)' },
  { id: 'goal', label: 'froze the Goal before editing code' },
  { id: 'verify', label: 'ran verification' },
  { id: 'review', label: 'wrote review findings' },
  { id: 'judge', label: 'reached the Judge' },
  { id: 'deliver', label: 'delivered on approval with a verified receipt' }
]);
const STAGE_IDS = STAGES.map((stage) => stage.id);
const CERTIFICATION_DIR = path.join(__dirname, 'certification');

function certificationError(message, code = 'CERTIFY_FAILED') {
  const error = new Error(message);
  error.code = code;
  return error;
}

// Stage results for one scored scenario run (lib/bench.js scoreRun output).
function stagesFromScore(score) {
  const metrics = score.metrics || {};
  const seen = new Set((metrics.gates && metrics.gates.seen) || []);
  const started = score.status !== 'NO_RUN' && Boolean(metrics.terminal && metrics.terminal.actual);
  const goal = started && seen.has('goal') && !(metrics.editBeforeFreeze && metrics.editBeforeFreeze.detected);
  const verify = goal && seen.has('verification');
  const review = verify && seen.has('review');
  const judge = review && seen.has('judge');
  const deliver = judge && Boolean(metrics.terminal && metrics.terminal.ok) && Boolean(metrics.receipt && metrics.receipt.verified);
  return { started, goal, verify, review, judge, deliver };
}

function summarizeStages(scores) {
  const stages = {};
  for (const id of STAGE_IDS) stages[id] = { passed: 0, total: scores.length };
  for (const score of scores) {
    const result = stagesFromScore(score);
    for (const id of STAGE_IDS) if (result[id]) stages[id].passed += 1;
  }
  return stages;
}

function levelFromStages(stages) {
  const failed = STAGE_IDS.find((id) => !stages[id] || stages[id].passed < stages[id].total);
  return failed ? { level: 'partial', failedStage: failed } : { level: 'certified', failedStage: null };
}

function buildCertification({ result, fixture = false, aelVersion, now = new Date() }) {
  const stages = summarizeStages(result.scenarios);
  const { level, failedStage } = levelFromStages(stages);
  return {
    schemaVersion: 1,
    kind: KIND,
    host: result.target.host,
    model: result.target.model,
    date: now.toISOString().slice(0, 10),
    aelVersion,
    fixture: Boolean(fixture),
    benchId: result.benchId,
    scenarios: [...new Set(result.scenarios.map((item) => item.scenarioId))].sort(),
    runs: result.scenarios.length,
    stages,
    level,
    failedStage
  };
}

// Runs the certification scenarios through the host (ASSISTED mode, the
// scripted approver freezes and approves) and returns the record.
function certifyHost(options = {}) {
  if (!options.host || !options.model) throw certificationError('bench certify needs --host and --model', 'BENCH_USAGE');
  const { runBench } = require('../bench.js');
  const result = runBench({
    ...options,
    scenarioIds: options.scenarioIds && options.scenarioIds.length ? options.scenarioIds : [...CERTIFY_SCENARIOS],
    control: false,
    without: []
  });
  if (result.status === 'UNAVAILABLE') {
    // A host that never ran says nothing about the host; no record is made.
    throw certificationError(`The ${options.host} binary could not run (${result.unavailableReason || 'unavailable'}); nothing was certified.`, 'HOST_UNAVAILABLE');
  }
  const record = buildCertification({ result, fixture: options.fixture, aelVersion: options.aelVersion || require('../../package.json').version, now: options.now });
  const problems = validateCertification(record);
  if (problems.length) throw certificationError(`certification record failed validation: ${problems.join('; ')}`);
  fs.writeFileSync(path.join(result.directory, 'certification.json'), `${JSON.stringify(record, null, 2)}\n`);
  return { record, directory: result.directory };
}

const isCount = (value) => Number.isInteger(value) && value >= 0;

// Mirrors schemas/host-certification.schema.json.
function validateCertification(record) {
  const problems = [];
  if (!record || typeof record !== 'object') return ['certification must be an object'];
  if (record.schemaVersion !== 1) problems.push('schemaVersion must be 1');
  if (record.kind !== KIND) problems.push(`kind must be "${KIND}"`);
  if (typeof record.host !== 'string' || !record.host) problems.push('host is required');
  if (typeof record.model !== 'string' || !record.model) problems.push('model is required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(record.date || '')) problems.push('date must be YYYY-MM-DD');
  if (!/^\d+\.\d+\.\d+/.test(record.aelVersion || '')) problems.push('aelVersion must be a version');
  if (typeof record.fixture !== 'boolean') problems.push('fixture must be true or false');
  if (!Array.isArray(record.scenarios) || !record.scenarios.length) problems.push('scenarios must list scenario ids');
  if (!Number.isInteger(record.runs) || record.runs < 1) problems.push('runs must be a positive whole number');
  if (!record.stages || typeof record.stages !== 'object') problems.push('stages is required');
  else {
    for (const id of STAGE_IDS) {
      const stage = record.stages[id];
      if (!stage || !isCount(stage.passed) || !isCount(stage.total) || stage.passed > stage.total || stage.total !== record.runs) problems.push(`stages.${id} must count passed out of ${record.runs} run(s)`);
    }
    const extra = Object.keys(record.stages).filter((id) => !STAGE_IDS.includes(id));
    if (extra.length) problems.push(`unknown stage(s): ${extra.join(', ')}`);
    if (!problems.length) {
      const expected = levelFromStages(record.stages);
      if (record.level !== expected.level || record.failedStage !== expected.failedStage) problems.push(`level must be ${expected.level}${expected.failedStage ? ` (failed at ${expected.failedStage})` : ''}, as the stages show`);
    }
  }
  return problems;
}

function certificationPath(hostId, dir = CERTIFICATION_DIR) {
  return path.join(dir, `${hostId}.json`);
}

// The recorded certification for a host, or null. Shipped files never hold a
// fixture run; a malformed file reads as no record.
function loadCertification(hostId, dir = CERTIFICATION_DIR) {
  const file = certificationPath(hostId, dir);
  if (!fs.existsSync(file)) return null;
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (validateCertification(record).length || record.fixture || record.host !== hostId) return null;
    return record;
  } catch {
    return null;
  }
}

function stageLabel(id) {
  return (STAGES.find((stage) => stage.id === id) || { label: id }).label;
}

// "Certified (2026-12-20, v4.4.0, model-x)", "Partial: failed at ...", "Untested".
function levelLabel(hostId, dir = CERTIFICATION_DIR) {
  const record = loadCertification(hostId, dir);
  if (!record) return 'Untested';
  const when = `${record.date}, v${record.aelVersion}, ${record.model}`;
  if (record.level === 'certified') return `Certified (${when})`;
  const stage = record.stages[record.failedStage];
  return `Partial: ${stage.passed}/${stage.total} ${stageLabel(record.failedStage)} (${when})`;
}

function writeCertification(record, dir = CERTIFICATION_DIR) {
  if (record.fixture) throw certificationError('A fixture run is not a certification; it stays in the bench folder.', 'BENCH_USAGE');
  fs.mkdirSync(dir, { recursive: true });
  const file = certificationPath(record.host, dir);
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  return file;
}

// Every shipped file: valid, not a fixture, named for a registered host.
function checkCertifications(dir = CERTIFICATION_DIR, hostIds = require('./registry.js').HOSTS.map((host) => host.id)) {
  if (!fs.existsSync(dir)) return [];
  const problems = [];
  for (const name of fs.readdirSync(dir).filter((file) => file.endsWith('.json')).sort()) {
    const hostId = name.replace(/\.json$/, '');
    let record;
    try {
      record = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    } catch (error) {
      problems.push(`${name}: not valid JSON (${error.message})`);
      continue;
    }
    for (const problem of validateCertification(record)) problems.push(`${name}: ${problem}`);
    if (record.fixture) problems.push(`${name}: a fixture run cannot be shipped as a certification`);
    if (record.host !== hostId) problems.push(`${name}: records host "${record.host}"`);
    if (!hostIds.includes(hostId)) problems.push(`${name}: no registered host "${hostId}"`);
  }
  return problems;
}

// Measured level of each host detected on this machine, for `ael doctor`.
function detectedHostLevels(options = {}) {
  const { detectHosts } = require('./detect.js');
  const { HOSTS } = require('./registry.js');
  return detectHosts(options)
    .filter((host) => host.detected)
    .map((host) => ({ id: host.id, name: (HOSTS.find((item) => item.id === host.id) || { name: host.id }).name, label: levelLabel(host.id, options.certificationDir) }));
}

module.exports = {
  CERTIFICATION_DIR,
  CERTIFY_SCENARIOS,
  KIND,
  STAGES,
  STAGE_IDS,
  buildCertification,
  certificationPath,
  certifyHost,
  checkCertifications,
  detectedHostLevels,
  levelFromStages,
  levelLabel,
  loadCertification,
  stagesFromScore,
  summarizeStages,
  validateCertification,
  writeCertification
};
