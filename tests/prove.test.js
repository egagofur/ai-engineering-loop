'use strict';

// Prove stage: verify.formal ACs are proven only by a complete prove result
// for the gated diff, recomputed by ael from the adapter's JSON.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const prove = require('../lib/prove.js');
const { applyGate, artifactPath, hashFile, validateGoalContract } = require('../lib/gates.js');
const { RUN_STATES, createRun, getGitRevision, loadRun } = require('../lib/run-state.js');
const { captureSeal, contractChanges } = require('../lib/contract-seal.js');
const { runAcStatuses } = require('../lib/ac-status.js');
const ledger = require('../lib/proof-ledger.js');
const { auditLicense, auditPackage } = require('../lib/package-audit.js');

const RUN = 'run-001';
const MODEL = 'formal/Refund.tla';
const formalAc = (formal = {}) => ({
  id: 'AC-1',
  statement: 'A refund never leaves an order both paid and refunded',
  evidenceRequired: 'TLC checks NoDoubleRefund on every state',
  failureCases: ['two refunds race'],
  verify: { formal: { engine: 'tla', model: MODEL, properties: ['NoDoubleRefund'], ...formal } }
});
const goal = (criteria = [formalAc()], extra = {}) => ({ schemaVersion: 1, runId: RUN, objective: 'safe refunds', acceptanceCriteria: criteria, ...extra });

// A complete adapter result for MODEL; tests override parts of it.
function result(overrides = {}) {
  return {
    schemaVersion: 1,
    status: 'complete',
    engine: 'tla',
    properties: [{ name: 'NoDoubleRefund', status: 'pass' }],
    checks: {
      checker: { status: 'pass' },
      vacuity: { status: 'pass' },
      mutations: { status: 'pass' },
      sync: { status: 'not_required', reason: 'new model' },
      baseline: { status: 'not_required', reason: 'new model' },
      replay: { status: 'not_required', reason: 'no fix commits touch src/refund.js' },
      contract: { status: 'pass' },
      trace: { status: 'not_required', reason: 'no recorded trace yet' }
    },
    approximations: [{ class: 'exact', declaration: 'Refund', location: 'src/refund.js:1', reason: 'status copied one to one' }],
    bounds: ['2 orders, 2 refund requests'],
    ...overrides
  };
}

function tempRepo({ withFiles = true, adapter = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-prove-'));
  fs.mkdirSync(path.join(root, '.ai-engineering-loop'), { recursive: true });
  if (withFiles) {
    fs.mkdirSync(path.join(root, 'formal'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, MODEL), '---- MODULE Refund ----\nNoDoubleRefund == TRUE\n====\n');
    fs.writeFileSync(path.join(root, 'formal', 'Refund.cfg'), 'INVARIANT NoDoubleRefund\n');
    fs.writeFileSync(path.join(root, 'src', 'refund.js'), 'module.exports = (order) => order;\n');
  }
  // verification.md is sealed at freeze, so the adapter is configured first.
  if (adapter) configureAdapter(root);
  createRun(root, { runId: RUN, task: 'fixture' });
  return root;
}

// verification.md names a fake adapter that prints adapter.json and exits with adapter.exit.
function configureAdapter(root) {
  fs.writeFileSync(path.join(root, 'fake-adapter.js'), [
    "const fs = require('fs');",
    "fs.writeFileSync('adapter.args', JSON.stringify(process.argv.slice(2)));",
    "process.stdout.write(fs.readFileSync('adapter.json', 'utf8'));",
    "process.exitCode = Number(fs.readFileSync('adapter.exit', 'utf8'));"
  ].join('\n'));
  fs.writeFileSync(path.join(root, '.ai-engineering-loop', 'verification.md'),
    `- **prove**: \`"${process.execPath}" fake-adapter.js check {model} --engine {engine} --properties {properties} --reach {reach}\`\n`);
}

function fakeAdapter(root, value, exitCode = 0) {
  fs.writeFileSync(path.join(root, 'adapter.json'), typeof value === 'string' ? value : JSON.stringify(value));
  fs.writeFileSync(path.join(root, 'adapter.exit'), String(exitCode));
}

function write(root, name, value) {
  const filePath = artifactPath(root, RUN, name);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
  return filePath;
}

const DIFF = 'diff --git a/src/refund.js b/src/refund.js\n--- a/src/refund.js\n+++ b/src/refund.js\n@@ -1 +1 @@\n-module.exports = 1;\n+module.exports = (order) => order;\n';

// Goal frozen, Maker gated, verification gated: the Run waits for Prove.
function verifiedRun(root, g = goal()) {
  write(root, 'goal-contract.json', g);
  applyGate(root, 'goal');
  const diffHash = hashFile(write(root, 'diff.patch', DIFF));
  applyGate(root, 'maker');
  write(root, 'verification.json', { schemaVersion: 1, runId: RUN, gitRevision: getGitRevision(root), diffHash, commands: [{ command: 'node --test', executionIdentity: 'p', startTime: '2026-01-01T00:00:00.000Z', endTime: '2026-01-01T00:00:01.000Z', exitCode: 0, stdout: '1 test passed', timeoutStatus: 'COMPLETED', testCounts: { passed: 1, failed: 0 } }] });
  applyGate(root, 'verification');
  return diffHash;
}

const target = () => prove.goalTargets(goal())[0];
const adapterRun = (value, exitCode = 0) => ({ command: 'fake', exitCode, durationMs: 1, timedOut: false, spawnError: null, stdout: typeof value === 'string' ? value : JSON.stringify(value), stderr: '' });
const codes = (verdict) => verdict.problems.map((problem) => problem.code);

test('verify.formal is validated with the Goal', () => {
  assert.deepStrictEqual(prove.formalSpecProblems(goal()), []);
  assert.deepStrictEqual(validateGoalContract(goal()).errors, []);
  const bad = goal([
    formalAc({ engine: 'coq', model: 'formal/Other.tla' }),
    { ...formalAc({ model: '../outside.tla', properties: [] }), id: 'AC-2' },
    { ...formalAc({ engine: 'quint', extra: true }), id: 'AC-3' },
    { ...formalAc(), id: 'AC-4' }
  ]);
  const errors = validateGoalContract(bad).errors.join('\n');
  assert.match(errors, /engine must be one of/);
  assert.match(errors, /model must be a repository-relative path/);
  assert.match(errors, /properties must name at least one property/);
  assert.match(errors, /extra is not a known field/);
  assert.match(errors, /formal\/Refund\.tla is bound with engine tla here and quint on another AC/);
});

test('one target per model: properties merge, engine defaults decide the sealed files', () => {
  const targets = prove.goalTargets(goal([formalAc(), { ...formalAc({ properties: ['Settles'], reach: ['BothRequested'] }), id: 'AC-2' }]));
  assert.strictEqual(targets.length, 1);
  assert.deepStrictEqual(targets[0].properties, ['NoDoubleRefund', 'Settles']);
  assert.deepStrictEqual(targets[0].acs, ['AC-1', 'AC-2']);
  assert.deepStrictEqual(targets[0].sealed, ['formal/Refund.cfg', 'formal/Refund.matrix']);
  assert.deepStrictEqual(prove.goalTargets(goal([formalAc({ engine: 'lean', model: 'lean/Model/Window.lean' })]))[0].sealed, ['lean/Model/Window.statements']);
});

test('the adapter command is split without a shell and placeholders are whole arguments', () => {
  const command = prove.expandCommand('ael-prove check {model} --engine {engine} --properties {properties} --label "two words"', { ...target(), properties: ['A', 'B'] });
  assert.strictEqual(command.file, 'ael-prove');
  assert.deepStrictEqual(command.args, ['check', MODEL, '--engine', 'tla', '--properties', 'A,B', '--label', 'two words']);
  const windows = prove.expandCommand('"C:\\Program Files\\nodejs\\node.exe" D:\\tools\\ael-prove {model} "say \\"hi\\""', target());
  assert.strictEqual(windows.file, 'C:\\Program Files\\nodejs\\node.exe');
  assert.deepStrictEqual(windows.args, ['D:\\tools\\ael-prove', MODEL, 'say "hi"']);
  assert.throws(() => prove.expandCommand('ael-prove check --json', target()), /must contain \{model\}/);
  assert.throws(() => prove.expandCommand('ael-prove "check {model}', target()), /unclosed quote/);
});

test('a complete adapter result is complete only when ael agrees', () => {
  const root = tempRepo();
  assert.deepStrictEqual(prove.evaluateTarget(root, target(), adapterRun(result())), { status: 'complete', problems: [], result: prove.evaluateTarget(root, target(), adapterRun(result())).result });
  // The adapter's own "complete" is not enough.
  assert.deepStrictEqual(codes(prove.evaluateTarget(root, target(), adapterRun(result({ properties: [] })))), ['FORMAL_PROPERTY']);
  assert.deepStrictEqual(codes(prove.evaluateTarget(root, target(), adapterRun(result(), 1))), ['FORMAL_ADAPTER_OUTPUT']);
  const vacuous = result();
  vacuous.checks.vacuity = { status: 'fail', reason: 'NoDoubleRefund has no reachable witness' };
  assert.deepStrictEqual(codes(prove.evaluateTarget(root, target(), adapterRun(vacuous))), ['FORMAL_VACUOUS']);
  const unmutated = result();
  delete unmutated.checks.mutations;
  assert.deepStrictEqual(codes(prove.evaluateTarget(root, target(), adapterRun(unmutated))), ['FORMAL_MUTANT_MISSED']);
  const weakened = result();
  weakened.checks.baseline = { status: 'fail', reason: 'invariant NoDoubleRefund changed' };
  assert.deepStrictEqual(codes(prove.evaluateTarget(root, target(), adapterRun(weakened))), ['FORMAL_WEAKENED']);
  const unexplained = result();
  unexplained.checks.replay = { status: 'not_required' };
  assert.deepStrictEqual(codes(prove.evaluateTarget(root, target(), adapterRun(unexplained))), ['FORMAL_CHECK']);
  // vacuity cannot be waived.
  const waived = result();
  waived.checks.vacuity = { status: 'not_required', reason: 'trust me' };
  assert.deepStrictEqual(codes(prove.evaluateTarget(root, target(), adapterRun(waived))), ['FORMAL_VACUOUS']);
});

test('counterexamples block unless model-only; the ledger is checked against the code', () => {
  const root = tempRepo();
  const reachable = result({ status: 'incomplete', properties: [{ name: 'NoDoubleRefund', status: 'fail', counterexample: { label: 'reachable', steps: ['src/refund.js:1 refund A', 'src/refund.js:1 refund B'] } }] });
  const verdict = prove.evaluateTarget(root, target(), adapterRun(reachable, 1));
  assert.deepStrictEqual(codes(verdict), ['FORMAL_PROPERTY', 'FORMAL_COUNTEREXAMPLE']);
  assert.match(verdict.problems[1].detail, /reachable via src\/refund\.js:1 refund A/);
  const modelOnly = result({ properties: [{ name: 'NoDoubleRefund', status: 'pass' }, { name: 'Extra', status: 'pass', counterexample: { label: 'model-only', steps: [] } }] });
  assert.strictEqual(prove.evaluateTarget(root, target(), adapterRun(modelOnly)).status, 'complete');
  assert.deepStrictEqual(codes(prove.evaluateTarget(root, target(), adapterRun(result({ approximations: undefined })))), ['FORMAL_LEDGER']);
  const wrongLine = result({ approximations: [{ class: 'over', declaration: 'Retry', location: 'src/refund.js:40' }, { class: 'exact', declaration: 'Gone', location: 'src/gone.js:1' }] });
  const ledgerVerdict = prove.evaluateTarget(root, target(), adapterRun(wrongLine));
  assert.deepStrictEqual(codes(ledgerVerdict), ['FORMAL_LEDGER', 'FORMAL_LEDGER']);
  assert.match(ledgerVerdict.problems[0].detail, /has 2 line/);
  assert.match(ledgerVerdict.problems[1].detail, /does not exist/);
  // Kani checks the code itself: no ledger needed.
  const kani = { ...target(), engine: 'kani', model: 'src/refund.js' };
  assert.strictEqual(prove.evaluateTarget(root, kani, adapterRun(result({ approximations: undefined }))).status, 'complete');
});

test('a missing tool or bad output is never a pass', () => {
  const root = tempRepo();
  assert.strictEqual(prove.evaluateTarget(root, target(), adapterRun(result({ status: 'unavailable', properties: [{ name: 'NoDoubleRefund', status: 'unavailable' }] }), 3)).status, 'unavailable');
  assert.strictEqual(prove.evaluateTarget(root, target(), { ...adapterRun(''), exitCode: null, spawnError: 'ENOENT' }).status, 'unavailable');
  const noisy = prove.evaluateTarget(root, target(), adapterRun(`Running TLC...\n${JSON.stringify(result())}`));
  assert.deepStrictEqual(codes(noisy), ['FORMAL_ADAPTER_OUTPUT']);
  assert.strictEqual(noisy.status, 'incomplete');
  assert.match(prove.adapterShapeProblems({ schemaVersion: 2, status: 'done', checks: { magic: { status: 'pass' } } }).join('\n'), /schemaVersion must be 1[\s\S]*status must be one of[\s\S]*checks\.magic is not a known check/);
  fs.rmSync(path.join(root, MODEL));
  assert.deepStrictEqual(codes(prove.evaluateTarget(root, target(), adapterRun(result()))), ['FORMAL_MODEL_MISSING']);
});

test('Prove sits between verification and review, and Judge PASS needs every target complete', () => {
  const root = tempRepo();
  const diffHash = verifiedRun(root);
  // The verification gate passed without the formal AC: Prove runs after it.
  assert.strictEqual(loadRun(root, RUN).state, RUN_STATES.VERIFIED);
  write(root, 'findings.json', { schemaVersion: 1, runId: RUN, diffHash, findings: [] });
  assert.throws(() => applyGate(root, 'review'), /FORMAL_UNPROVEN/);

  // An adapter that finds a reachable counterexample: review may go on, Judge PASS may not.
  fakeAdapter(root, result({ status: 'incomplete', properties: [{ name: 'NoDoubleRefund', status: 'fail', counterexample: { label: 'reachable', steps: ['src/refund.js:1'] } }] }), 1);
  const failed = prove.runProve(root, loadRun(root, RUN), goal());
  assert.strictEqual(failed.targets[0].status, 'incomplete');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, 'adapter.args'), 'utf8')), ['check', MODEL, '--engine', 'tla', '--properties', 'NoDoubleRefund', '--reach', '']);
  applyGate(root, 'review');
  write(root, 'verdict.json', { schemaVersion: 1, runId: RUN, verdict: 'PASS', reason: 'r', action: 'a' });
  assert.throws(() => applyGate(root, 'judge'), (err) => /\(FORMAL_PROPERTY\)/.test(err.message) && err.details.some((line) => /FORMAL_COUNTEREXAMPLE NoDoubleRefund: counterexample reachable/.test(line)) && /ael prove run --run run-001/.test(err.fix));
  assert.strictEqual(runAcStatuses(root, loadRun(root, RUN), goal())[0].status, 'failed');

  // The fixed model: complete, the AC is proven, Judge PASS goes through.
  fakeAdapter(root, result());
  const fixed = prove.runProve(root, loadRun(root, RUN), goal());
  assert.strictEqual(fixed.targets[0].status, 'complete');
  assert.strictEqual(fixed.diffHash, diffHash);
  assert.deepStrictEqual(runAcStatuses(root, loadRun(root, RUN), goal())[0], { id: 'AC-1', command: `prove:${MODEL}`, status: 'proven', formal: true });
  assert.strictEqual(applyGate(root, 'judge').state, RUN_STATES.JUDGED_PASS);
});

test('prove.json is bound to the gated diff and --target keeps the other targets', () => {
  const root = tempRepo();
  fs.writeFileSync(path.join(root, 'formal', 'Ledger.tla'), '---- MODULE Ledger ----\n====\n');
  const g = goal([formalAc(), { ...formalAc({ model: 'formal/Ledger.tla', properties: ['Balanced'] }), id: 'AC-2' }]);
  verifiedRun(root, g);
  fakeAdapter(root, result());
  const first = prove.runProve(root, loadRun(root, RUN), g);
  assert.deepStrictEqual(first.targets.map((item) => [item.model, item.status]), [['formal/Ledger.tla', 'incomplete'], [MODEL, 'complete']]);
  fakeAdapter(root, result({ properties: [{ name: 'Balanced', status: 'pass' }] }));
  const second = prove.runProve(root, loadRun(root, RUN), g, { only: 'formal/Ledger.tla' });
  assert.deepStrictEqual(second.targets.map((item) => [item.model, item.status]), [['formal/Ledger.tla', 'complete'], [MODEL, 'complete']]);
  assert.deepStrictEqual(prove.proveProblems(root, loadRun(root, RUN), g).problems, []);
  // Another diff: the result no longer counts.
  const other = { ...loadRun(root, RUN), artifacts: { ...loadRun(root, RUN).artifacts, diff: { ...loadRun(root, RUN).artifacts.diff, sha256: 'f'.repeat(64) } } };
  assert.strictEqual(prove.readProve(root, other), null);
  assert.strictEqual(prove.proveProblems(root, other, g).code, 'FORMAL_UNPROVEN');
  assert.throws(() => prove.runProve(root, loadRun(root, RUN), g, { only: 'formal/Nope.tla' }), /PROVE_TARGET_UNKNOWN|No prove target/);
});

test('runProve refuses without a gated diff, a target or an adapter', () => {
  const root = tempRepo({ adapter: false });
  assert.throws(() => prove.runProve(root, loadRun(root, RUN), goal()), (err) => err.code === 'PROVE_NO_DIFF');
  verifiedRun(root);
  assert.throws(() => prove.runProve(root, loadRun(root, RUN), goal()), (err) => err.code === 'PROVE_NOT_CONFIGURED');
  assert.throws(() => prove.runProve(root, loadRun(root, RUN), goal([{ ...formalAc(), verify: { command: 'node --test' } }])), (err) => err.code === 'PROVE_NO_TARGETS');
});

test('the property files of a bound model are sealed with the Goal', () => {
  const root = tempRepo();
  const seal = captureSeal(root, { goal: goal() });
  assert.ok(Object.hasOwn(seal.files, 'formal/Refund.cfg'));
  assert.ok(!Object.hasOwn(seal.files, 'formal/Refund.matrix'), 'a property file that does not exist at freeze is not sealed');
  assert.deepStrictEqual(contractChanges(root, seal).files, []);
  fs.writeFileSync(path.join(root, 'formal', 'Refund.cfg'), '\\* invariant dropped\n');
  assert.deepStrictEqual(contractChanges(root, seal).files, [{ path: 'formal/Refund.cfg', change: 'changed' }]);
  assert.ok(!Object.hasOwn(captureSeal(root).files, 'formal/Refund.cfg'), 'without a Goal only the contract files are sealed');
});

test('goal freeze seals the model property files, so a weakened invariant blocks the next gate', () => {
  const root = tempRepo();
  write(root, 'goal-contract.json', goal());
  applyGate(root, 'goal');
  assert.ok(Object.hasOwn(loadRun(root, RUN).contractSeal.files, 'formal/Refund.cfg'));
  assert.ok(Object.hasOwn(loadRun(root, RUN).contractSeal.files, '.ai-engineering-loop/verification.md'));
  hashFile(write(root, 'diff.patch', DIFF));
  applyGate(root, 'maker');
  fs.writeFileSync(path.join(root, 'formal', 'Refund.cfg'), 'INVARIANT TRUE\n');
  const diffHash = loadRun(root, RUN).artifacts.diff.sha256;
  write(root, 'verification.json', { schemaVersion: 1, runId: RUN, gitRevision: getGitRevision(root), diffHash, commands: [{ command: 'node --test', executionIdentity: 'p', startTime: '2026-01-01T00:00:00.000Z', endTime: '2026-01-01T00:00:01.000Z', exitCode: 0, stdout: 'ok', timeoutStatus: 'COMPLETED' }] });
  assert.throws(() => applyGate(root, 'verification'), (err) => /CONTRACT_CHANGED/.test(err.message) && err.details.some((line) => line.startsWith('formal/Refund.cfg: changed')));
});

test('formal_tier: forbidden transitions need a formal model or a waiver', () => {
  const root = tempRepo();
  const flowGoal = (criteria, extra = {}) => goal(criteria, { forbiddenTransitions: [{ from: 'refunded', event: 'refund' }], ...extra });
  const plain = { ...formalAc(), verify: { command: 'node --test' } };
  assert.strictEqual(prove.formalRequirementProblem(root, flowGoal([plain]), 'T2'), null, 'no formal_tier: no rule');
  fs.writeFileSync(path.join(root, '.ai-engineering-loop', 'verification.md'), '- **formal_tier**: T2\n');
  assert.strictEqual(prove.formalRequirementProblem(root, flowGoal([plain]), 'T2').code, 'GOAL_FORMAL_MISSING');
  assert.strictEqual(prove.formalRequirementProblem(root, flowGoal([plain]), 'T1'), null);
  assert.strictEqual(prove.formalRequirementProblem(root, goal([plain]), 'T2'), null, 'no forbidden transitions');
  assert.strictEqual(prove.formalRequirementProblem(root, flowGoal([formalAc()]), 'T2'), null);
  assert.strictEqual(prove.formalRequirementProblem(root, flowGoal([plain], { formalWaiver: 'the flow is one boolean' }), 'T2'), null);
});

test('formal ACs count as bound, and ACs proven only by an exit code are LF unaudited', () => {
  const { unboundCriteria } = require('../lib/ac-binding.js');
  assert.deepStrictEqual(unboundCriteria(goal()), []);
  const legacy = { ...formalAc(), id: 'AC-2', verify: { layer: 'LF' } };
  const keyed = { ...formalAc(), id: 'AC-3', verify: { key: 'formal' } };
  assert.deepStrictEqual(prove.unauditedAcs(goal([formalAc(), legacy, keyed])), ['AC-2', 'AC-3']);
});

test('delivery writes a formal proof row that goes stale when the model changes', () => {
  const root = tempRepo();
  verifiedRun(root);
  fakeAdapter(root, result());
  prove.runProve(root, loadRun(root, RUN), goal());
  const run = loadRun(root, RUN);
  const written = ledger.onDelivered(root, run, goal());
  assert.strictEqual(written.added, 1);
  const row = ledger.loadLedger(root).rows[0];
  assert.strictEqual(row.command, prove.recordCommand(MODEL));
  assert.strictEqual(row.layer, 'LF');
  assert.strictEqual(row.failedOnce, 'yes');
  assert.deepStrictEqual(row.formal, { engine: 'tla', model: MODEL, properties: ['NoDoubleRefund'] });
  assert.deepStrictEqual(row.covers.map((cover) => cover.path), ['formal/Refund.cfg', MODEL, 'src/refund.js']);
  assert.ok(ledger.isFormalRow(row));
  assert.strictEqual(ledger.ledgerStatus(root).rows[0].status, 'fresh');
  fs.appendFileSync(path.join(root, MODEL), '\\* edited\n');
  assert.strictEqual(ledger.ledgerStatus(root).rows[0].status, 'stale');
});

test('a later Run that touches formally covered code must prove the model again', () => {
  const root = tempRepo();
  // An earlier Run left a formal row covering src/refund.js.
  ledger.saveLedger(root, { rows: [{
    id: 'run-000:AC-1', runId: 'run-000', ac: 'AC-1', statement: 's', command: prove.recordCommand(MODEL), layer: 'LF',
    covers: [{ path: 'src/refund.js', hash: ledger.fileHash(root, 'src/refund.js') }, { path: MODEL, hash: ledger.fileHash(root, MODEL) }],
    failedOnce: 'yes', formal: { engine: 'tla', model: MODEL, properties: ['NoDoubleRefund'] },
    createdAt: '2026-01-01T00:00:00.000Z', syncedAt: '2026-01-01T00:00:00.000Z', syncedRunId: 'run-000'
  }], retired: [] });
  const plain = goal([{ ...formalAc(), verify: { command: 'node --test' } }]);
  verifiedRun(root, plain);
  const run = loadRun(root, RUN);
  // The verification gate passed: the formal row is the Judge's to ask for.
  assert.strictEqual(run.state, RUN_STATES.VERIFIED);
  assert.deepStrictEqual(ledger.staleProofProblems(root, run, { formal: false }), []);
  assert.deepStrictEqual(prove.runTargets(root, run, plain).map((item) => [item.model, item.source]), [[MODEL, 'ledger']]);
  assert.strictEqual(prove.proveProblems(root, run, plain).code, 'FORMAL_UNPROVEN');
  fakeAdapter(root, result());
  prove.runProve(root, run, plain);
  assert.deepStrictEqual(prove.proveProblems(root, run, plain).problems, []);
  assert.deepStrictEqual(ledger.staleProofProblems(root, run), []);
});

test('the package audit refuses GPL files so ael stays MIT', () => {
  assert.deepStrictEqual(auditLicense('MIT License\n', 'LICENSE'), []);
  assert.strictEqual(auditLicense('                    GNU GENERAL PUBLIC LICENSE\n                       Version 3, 29 June 2007\n', 'vendor/x/LICENSE')[0].reason, 'GPL licence text');
  assert.strictEqual(auditLicense('# SPDX-License-Identifier: GPL-3.0-or-later\n', 'lib/x.py')[0].reason, 'SPDX GPL licence identifier');
  assert.match(auditLicense('', 'vendor/ael-prove/scripts/run.sh')[0].reason, /GPL formal adapter/);
  assert.deepStrictEqual(auditLicense('ael-prove keeps its GPL-3.0 licence, so it is installed on its own.', 'core/prove.md'), []);
  assert.ok(auditPackage(path.join(__dirname, '..')).ok, 'the shipped package carries no GPL file');
});

test('ael step names prove run after verification and prove status before the Judge', () => {
  const { computeStep, probeRun } = require('../lib/step.js');
  const run = (state) => ({ runId: 'R1', state, mode: 'ASSISTED', tier: { current: 'T2' } });
  const proveStep = computeStep(run('VERIFIED'), { proveMissing: [MODEL], claimedVsRealityReady: true });
  assert.match(proveStep.command, / prove run --run R1 --json$/);
  assert.strictEqual(proveStep.docs, 'prove');
  const judgeStep = computeStep(run('REVIEWED'), { proveIncomplete: [MODEL] });
  assert.match(judgeStep.command, /prove status --run R1/);
  assert.doesNotMatch(computeStep(run('VERIFIED'), { claimedVsRealityReady: true }).command, /prove run/);

  const root = tempRepo();
  verifiedRun(root);
  assert.deepStrictEqual(probeRun(root, loadRun(root, RUN)).proveMissing, [MODEL]);
  fakeAdapter(root, result());
  prove.runProve(root, loadRun(root, RUN), goal());
  const probes = probeRun(root, loadRun(root, RUN));
  assert.strictEqual(probes.proveMissing, null);
  assert.strictEqual(probes.proveIncomplete, null);
});

test('ael prove plan, run and status from the command line', () => {
  const { spawnSync } = require('child_process');
  const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');
  const cli = (root, ...args) => spawnSync(process.execPath, [CLI, 'prove', ...args, '--run', RUN, '--json'], { cwd: root, encoding: 'utf8', env: { ...process.env, AEL_NO_AUTO_UPDATE: '1', AEL_NO_SETUP_HINT: '1', CI: '1' } });
  const root = tempRepo();
  verifiedRun(root);
  fakeAdapter(root, result());
  const plan = JSON.parse(cli(root, 'plan').stdout);
  assert.strictEqual(plan.configured, true);
  assert.deepStrictEqual(plan.targets.map((item) => [item.model, item.status]), [[MODEL, 'not_run']]);
  assert.match(plan.targets[0].command, /fake-adapter\.js check formal\/Refund\.tla --engine tla --properties NoDoubleRefund/);
  const before = cli(root, 'status', '--check');
  assert.strictEqual(before.status, 1);
  const ran = cli(root, 'run');
  assert.strictEqual(ran.status, 0, ran.stderr);
  assert.strictEqual(JSON.parse(ran.stdout).targets[0].status, 'complete');
  const after = cli(root, 'status', '--check');
  assert.strictEqual(after.status, 0);
  assert.strictEqual(JSON.parse(after.stdout).ok, true);
  const unknown = cli(root, 'explode');
  assert.notStrictEqual(unknown.status, 0);
});

test('a recipe prove node runs when the Goal binds a model, and only prove run completes it', () => {
  const { compileRecipe, loadRecipe } = require('../lib/recipe.js');
  const runtime = require('../lib/workflow-runtime.js');
  const start = (g) => {
    const root = tempRepo();
    fs.rmSync(path.join(root, '.ai-engineering-loop', 'runs'), { recursive: true, force: true });
    const plan = compileRecipe(loadRecipe(root, 'default').recipe, { mode: 'ASSISTED' });
    const workflow = runtime.createWorkflowBundle(plan, RUN, { run: { runId: RUN, mode: 'ASSISTED', state: 'STARTED', iteration: 1, task: 'fixture' } });
    createRun(root, { runId: RUN, mode: 'ASSISTED', task: 'fixture', workflow });
    write(root, 'goal-contract.json', g);
    runtime.applyWorkflowGate(root, 'goal', { runId: RUN });
    const diffHash = hashFile(write(root, 'diff.patch', DIFF));
    runtime.applyWorkflowGate(root, 'maker', { runId: RUN });
    write(root, 'verification.json', { schemaVersion: 1, runId: RUN, gitRevision: getGitRevision(root), diffHash, commands: [{ command: 'node --test', executionIdentity: 'p', startTime: '2026-01-01T00:00:00.000Z', endTime: '2026-01-01T00:00:01.000Z', exitCode: 0, stdout: '1 test passed', timeoutStatus: 'COMPLETED', testCounts: { passed: 1, failed: 0 } }] });
    runtime.applyWorkflowGate(root, 'verification', { runId: RUN });
    write(root, 'findings.json', { schemaVersion: 1, runId: RUN, diffHash, findings: [] });
    return root;
  };
  const node = (root, id) => runtime.loadWorkflow(root, RUN).state.nodes[id];

  // A Goal without a formal model skips the node; review follows verification.
  const plain = start(goal([{ id: 'AC-1', statement: 's', evidenceRequired: 'e', failureCases: ['f'], verify: { property: 'node --test' } }]));
  assert.strictEqual(loadRun(plain, RUN).formalBinding.formal, false);
  assert.strictEqual(node(plain, 'prove').status, 'SKIPPED');
  assert.strictEqual(node(plain, 'review').status, 'READY');

  const root = start(goal());
  assert.strictEqual(loadRun(root, RUN).formalBinding.formal, true);
  assert.strictEqual(node(root, 'prove').status, 'READY');
  assert.throws(() => runtime.applyWorkflowGate(root, 'review', { runId: RUN }), (err) => err.code === 'NODE_NOT_READY' && /prove run/.test(err.fix));
  assert.throws(() => runtime.completeWorkflowNode(root, 'prove', { runId: RUN }), (err) => err.code === 'WRONG_NODE_EXECUTOR' && /prove run/.test(err.fix));

  fakeAdapter(root, result({ status: 'incomplete', properties: [{ name: 'NoDoubleRefund', status: 'fail' }] }), 1);
  prove.runProve(root, loadRun(root, RUN), goal());
  assert.strictEqual(node(root, 'prove').status, 'READY');
  assert.strictEqual(node(root, 'prove').reason, `prove incomplete: ${MODEL}`);

  fakeAdapter(root, result());
  prove.runProve(root, loadRun(root, RUN), goal());
  assert.strictEqual(node(root, 'prove').status, 'PASSED');
  assert.strictEqual(node(root, 'review').status, 'READY');
  assert.strictEqual(runtime.applyWorkflowGate(root, 'review', { runId: RUN }).run.state, RUN_STATES.REVIEWED);
});

test('recipes place prove between verification and review, and recipe formal needs a bound model', () => {
  const { loadRecipe, validateRecipe } = require('../lib/recipe.js');
  const root = tempRepo();
  const base = loadRecipe(root, 'formal').recipe;
  assert.deepStrictEqual(validateRecipe(base, { mode: 'ASSISTED' }).errors, []);
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'recipes', 'formal.json'), 'utf8'));
  assert.strictEqual(base.nodes.find((item) => item.type === 'prove').when, undefined);
  const variant = (change) => {
    const copy = JSON.parse(JSON.stringify(raw));
    change(copy.nodes);
    return validateRecipe(copy, { mode: 'ASSISTED' });
  };
  const early = variant((nodes) => {
    nodes.find((item) => item.id === 'prove').dependsOn = ['maker'];
    nodes.find((item) => item.id === 'review').dependsOn = ['verification', 'prove'];
  });
  assert.ok(early.errors.includes('prove must depend on verification') && early.codes.includes('BACKBONE_PROVE_PLACEMENT'));
  const bypass = variant((nodes) => { nodes.find((item) => item.id === 'review').dependsOn = ['verification']; });
  assert.ok(bypass.errors.includes('devil-advocate must depend on prove'));
  const skipped = variant((nodes) => { nodes.find((item) => item.id === 'prove').when = { field: 'run.task', operator: 'contains', value: 'docs' }; });
  assert.ok(skipped.errors.some((line) => /prove node may only read run.formal or run.tier/.test(line)));

  const noModel = goal([{ id: 'AC-1', statement: 's', evidenceRequired: 'e', failureCases: ['f'] }]);
  const { compileRecipe } = require('../lib/recipe.js');
  const runtime = require('../lib/workflow-runtime.js');
  fs.rmSync(path.join(root, '.ai-engineering-loop', 'runs'), { recursive: true, force: true });
  const plan = compileRecipe(base, { mode: 'ASSISTED' });
  createRun(root, { runId: RUN, mode: 'ASSISTED', task: 'fixture', workflow: runtime.createWorkflowBundle(plan, RUN, { run: { runId: RUN, mode: 'ASSISTED', state: 'STARTED', iteration: 1, task: 'fixture' } }) });
  const problem = prove.recipeFormalProblem(root, loadRun(root, RUN), noModel);
  assert.strictEqual(problem.code, 'GOAL_FORMAL_MISSING');
  assert.match(problem.message, /Recipe formal always runs Prove/);
  assert.strictEqual(prove.recipeFormalProblem(root, loadRun(root, RUN), goal()), null);
});

test('the receipt carries the formal block, and verify-receipt refuses an incomplete or stale proof', () => {
  const receipts = require('../lib/receipt.js');
  const root = tempRepo();
  const diffHash = verifiedRun(root);
  fakeAdapter(root, result());
  prove.runProve(root, loadRun(root, RUN), goal());
  write(root, 'findings.json', { schemaVersion: 1, runId: RUN, diffHash, findings: [] });
  applyGate(root, 'review');
  write(root, 'verdict.json', { schemaVersion: 1, runId: RUN, verdict: 'PASS', reason: 'r', action: 'a' });
  applyGate(root, 'judge');
  const receipt = receipts.buildReceipt(root, { runId: RUN, head: 'abc123' });
  assert.ok(receipt.artifacts.some((item) => item.name === 'prove'));
  assert.deepStrictEqual(receipt.formal.targets[0].properties, [{ name: 'NoDoubleRefund', status: 'pass' }]);
  assert.strictEqual(receipt.formal.status, 'complete');
  assert.strictEqual(receipt.formal.bound, true);
  const ac = receipt.acceptanceCriteria[0];
  assert.deepStrictEqual(ac.evidence.find((item) => item.type === 'formal'), { type: 'formal', model: MODEL, engine: 'tla', status: 'complete' });
  assert.ok(!(ac.missing || []).some((line) => /formal|Prove/.test(line)));
  assert.match(receipts.renderReceiptMarkdown(receipt), /### Formal verification\n\n- ✅ tla `formal\/Refund\.tla` complete: NoDoubleRefund pass/);

  // A receipt that claims an incomplete proof, or one for another diff, does not verify.
  const tampered = { ...receipt, formal: { ...receipt.formal, status: 'incomplete', targets: [{ ...receipt.formal.targets[0], status: 'incomplete' }] } };
  tampered.digest = receipts.receiptDigest(tampered);
  const file = path.join(root, '.ai-engineering-loop', 'runs', RUN, 'receipt.json');
  fs.writeFileSync(file, JSON.stringify(tampered));
  const codesOf = () => receipts.verifyReceipt(root, { runId: RUN, head: 'abc123' }).problems.map((problem) => problem.code);
  assert.ok(codesOf().includes('FORMAL_INCOMPLETE'));
  const stale = { ...receipt, formal: { ...receipt.formal, bound: false, diffHash: 'other' } };
  stale.digest = receipts.receiptDigest(stale);
  fs.writeFileSync(file, JSON.stringify(stale));
  assert.ok(codesOf().includes('FORMAL_STALE'));
});

test('goal draft proposes one invariant and one reach state per forbidden transition', () => {
  const flowGoal = (criteria, extra = {}) => goal(criteria, {
    flow: [{ from: 'Placed', event: 'ship', to: 'Shipped' }, { from: 'Placed', event: 'cancel', to: 'Cancelled' }, { from: 'Shipped', event: 'deliver', to: 'Delivered' }],
    forbiddenTransitions: [{ from: 'Shipped', event: 'cancel' }],
    ...extra
  });
  const plain = flowGoal([{ id: 'AC-1', statement: 's', evidenceRequired: 'e', failureCases: ['f'] }]);
  const [suggestion] = prove.invariantSuggestions(plain);
  assert.deepStrictEqual({ property: suggestion.property, reach: suggestion.reach, covered: suggestion.covered }, { property: 'NoCancelFromShipped', reach: 'AtShipped', covered: false });
  assert.strictEqual(suggestion.tla, 'NoCancelFromShipped == ~(prevState = "Shipped" /\\ lastEvent = "cancel")');
  assert.strictEqual(suggestion.quint, 'val NoCancelFromShipped = not(prevState == "Shipped" and lastEvent == "cancel")');
  const hint = prove.invariantHint(plain);
  assert.deepStrictEqual(hint.binding.verify.formal, { engine: 'tla', model: 'formal/<Name>.tla', properties: ['NoCancelFromShipped'], reach: ['AtShipped'] });
  assert.match(hint.text, /Shipped --cancel--> forbidden: property NoCancelFromShipped, reach AtShipped/);

  // A bound model that already checks both needs no hint; one that misses the reach state still gets it, without a new binding.
  const covered = flowGoal([formalAc({ properties: ['NoCancelFromShipped'], reach: ['AtShipped'] })]);
  assert.strictEqual(prove.invariantHint(covered), null);
  const partly = prove.invariantHint(flowGoal([formalAc({ properties: ['NoCancelFromShipped'] })]));
  assert.strictEqual(partly.binding, undefined);
  assert.deepStrictEqual(partly.suggestions.map((item) => [item.covered, item.reachCovered]), [[true, false]]);
  assert.strictEqual(prove.invariantHint(goal()), null);

  // At formal_tier the refusal names the same invariants.
  const root = tempRepo();
  fs.appendFileSync(path.join(root, '.ai-engineering-loop', 'verification.md'), '- **formal_tier**: T1\n');
  const problem = prove.formalRequirementProblem(root, plain, 'T1');
  assert.match(problem.fix, /"properties": \["NoCancelFromShipped"\], "reach": \["AtShipped"\]/);
  assert.deepStrictEqual(problem.details, ['NoCancelFromShipped == ~(prevState = "Shipped" /\\ lastEvent = "cancel")    (Quint: val NoCancelFromShipped = not(prevState == "Shipped" and lastEvent == "cancel"))']);

  // The CLI answers it as formalHint.
  const { spawnSync, execFileSync } = require('child_process');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-formal-hint-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-formal-hint-home-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_GOAL_FREEZE_OK: '1', AEL_NO_UPDATE_NOTICE: '1' };
  const cli = (...args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js'), ...args], { cwd: repo, env, encoding: 'utf8' });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'package.json'), '{ "name": "p", "private": true }\n');
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: repo });
  assert.strictEqual(cli('init').status, 0);
  const runId = JSON.parse(cli('run', '--json', '--new', '--tier', 'T1', '--tier-reason', 'test', 'Orders cannot be cancelled after shipping').stdout).runId;
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'goal-draft.json'), JSON.stringify({ ...plain, runId, restatement: { problem: 'p', doneWhen: 'd', failIf: 'f', unknowns: 'None.' }, acceptanceCriteria: [{ id: 'AC-1', statement: 'A shipped order is never cancelled', evidenceRequired: 'node --test exit 0', failureCases: ['cancel after ship'], verify: { command: 'node --test' } }] }));
  const drafted = cli('goal', 'draft', '--run', runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', '0', '--json');
  assert.strictEqual(drafted.status, 0, drafted.stdout + drafted.stderr);
  assert.deepStrictEqual(JSON.parse(drafted.stdout).formalHint.suggestions.map((item) => item.property), ['NoCancelFromShipped']);
});
