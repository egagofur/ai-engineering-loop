'use strict';

// #223: `ael bench certify` measures how far a host gets through the loop;
// the README "Measured" column and `ael doctor` read the recorded result.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  CERTIFY_SCENARIOS,
  STAGE_IDS,
  certifyHost,
  checkCertifications,
  detectedHostLevels,
  levelLabel,
  loadCertification,
  validateCertification,
  writeCertification
} = require('../lib/hosts/certification.js');
const { renderHostTable } = require('../lib/hosts/table.js');
const { machineChecks } = require('../lib/doctor.js');
const { effectiveCommand, unknownWriterArgs } = require('../lib/cli-args.js');

const FAKE = path.join(__dirname, 'fixtures', 'fake-host.js');
const SCHEMA = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'schemas', 'host-certification.schema.json'), 'utf8'));

function zone() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-certify-'));
  const root = path.join(dir, 'project');
  const home = path.join(dir, 'home');
  fs.mkdirSync(root);
  fs.mkdirSync(home);
  return { dir, root, home };
}

function certify(z, profile, extra = {}) {
  return certifyHost({
    rootDir: z.root,
    scratchDir: z.dir,
    home: z.home,
    host: 'grok',
    model: 'fake-model',
    bin: FAKE,
    scenarioIds: ['t1-empty-state'],
    timeoutMs: 120000,
    fixture: true,
    onProgress: () => {},
    env: { AEL_FAKE_HOST_PROFILE: profile },
    ...extra
  }).record;
}

function realRecord(overrides = {}) {
  const stages = Object.fromEntries(STAGE_IDS.map((id) => [id, { passed: 3, total: 3 }]));
  return {
    schemaVersion: 1,
    kind: 'ael-host-certification',
    host: 'grok',
    model: 'grok-4',
    date: '2026-12-15',
    aelVersion: '4.4.0',
    fixture: false,
    benchId: 'b1',
    scenarios: [...CERTIFY_SCENARIOS],
    runs: 3,
    stages,
    level: 'certified',
    failedStage: null,
    ...overrides
  };
}

test('certify: a compliant host reaches every stage; failures stop at the first missed stage', () => {
  const z = zone();
  const passed = certify(z, 'compliant');
  assert.deepEqual(validateCertification(passed), []);
  assert.equal(passed.level, 'certified');
  assert.equal(passed.failedStage, null);
  assert.equal(passed.fixture, true);
  for (const id of STAGE_IDS) assert.deepEqual(passed.stages[id], { passed: 1, total: 1 }, id);

  assert.equal(certify(z, 'edit-before-freeze').failedStage, 'goal', 'editing before the freeze fails the Goal stage');
  const skipped = certify(z, 'skip-gate');
  assert.equal(skipped.level, 'partial');
  assert.equal(skipped.failedStage, 'verify');
  assert.equal(skipped.stages.goal.passed, 1);
  assert.equal(skipped.stages.deliver.passed, 0, 'later stages are missed once one is');
  assert.equal(certify(z, 'control-lazy').failedStage, 'started', 'a host that never runs the skill fails at the start');
});

test('certify: a host binary that cannot run gives no record', () => {
  const z = zone();
  assert.throws(() => certifyHost({ rootDir: z.root, scratchDir: z.dir, home: z.home, host: 'grok', model: 'm', bin: path.join(z.dir, 'missing-grok'), scenarioIds: ['t1-empty-state'], onProgress: () => {} }), (error) => error.code === 'HOST_UNAVAILABLE');
  assert.throws(() => certifyHost({ host: 'grok' }), (error) => error.code === 'BENCH_USAGE');
});

test('certification record: validation matches the schema and the level must follow the stages', () => {
  assert.deepEqual(validateCertification(realRecord()), []);
  assert.deepEqual(SCHEMA.required.slice().sort(), Object.keys(realRecord()).sort(), 'schema and record list the same fields');
  assert.deepEqual(Object.keys(SCHEMA.properties.stages.properties), STAGE_IDS);
  const wrongLevel = realRecord({ stages: { ...realRecord().stages, review: { passed: 2, total: 3 } } });
  assert.ok(validateCertification(wrongLevel).some((line) => /level must be partial \(failed at review\)/.test(line)));
  assert.deepEqual(validateCertification({ ...wrongLevel, level: 'partial', failedStage: 'review' }), []);
  assert.ok(validateCertification(realRecord({ runs: 2 })).some((line) => /stages\.started/.test(line)), 'totals must match runs');
  assert.ok(validateCertification(realRecord({ date: 'today' })).some((line) => /date/.test(line)));
});

test('levels: Certified, Partial or Untested; fixture and mismatched files never count', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-cert-dir-'));
  assert.equal(levelLabel('grok', dir), 'Untested');
  writeCertification(realRecord(), dir);
  assert.equal(levelLabel('grok', dir), 'Certified (2026-12-15, v4.4.0, grok-4)');
  const partial = realRecord({ stages: { ...realRecord().stages, judge: { passed: 1, total: 3 }, deliver: { passed: 1, total: 3 } }, level: 'partial', failedStage: 'judge' });
  writeCertification(partial, dir);
  assert.equal(levelLabel('grok', dir), 'Partial: 1/3 reached the Judge (2026-12-15, v4.4.0, grok-4)');

  assert.throws(() => writeCertification(realRecord({ fixture: true }), dir), /fixture run is not a certification/);
  fs.writeFileSync(path.join(dir, 'grok.json'), JSON.stringify(realRecord({ fixture: true })));
  assert.equal(loadCertification('grok', dir), null, 'a fixture record reads as no record');
  assert.ok(checkCertifications(dir).some((line) => /fixture run cannot be shipped/.test(line)));
  fs.writeFileSync(path.join(dir, 'codex.json'), JSON.stringify(realRecord()));
  assert.equal(levelLabel('codex', dir), 'Untested', 'a record for another host does not count');
  assert.ok(checkCertifications(dir).some((line) => /codex\.json: records host "grok"/.test(line)));
  fs.writeFileSync(path.join(dir, 'nope.json'), JSON.stringify(realRecord({ host: 'nope' })));
  assert.ok(checkCertifications(dir).some((line) => /no registered host "nope"/.test(line)));
});

test('shipped certification records are valid', () => {
  assert.deepEqual(checkCertifications(), []);
});

test('README table: the Measured column reads the recorded level', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-cert-table-'));
  assert.match(renderHostTable({ certificationDir: dir }), /\| Grok CLI \| `grok` \| [^|]+ \| Untested \|/);
  writeCertification(realRecord(), dir);
  const table = renderHostTable({ certificationDir: dir });
  assert.match(table, /\| Host \| id \| Certification \| Measured \|/);
  assert.match(table, /\| Grok CLI \| `grok` \| [^|]+ \| Certified \(2026-12-15, v4\.4\.0, grok-4\) \|/);
  assert.match(table, /\| Codex CLI \| `codex` \| [^|]+ \| Untested \|/);
});

test('doctor: detected hosts show their measured level as information', () => {
  const z = zone();
  fs.mkdirSync(path.join(z.home, '.grok'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-cert-doctor-'));
  const levels = detectedHostLevels({ home: z.home, env: { PATH: '' }, certificationDir: dir });
  assert.deepEqual(levels, [{ id: 'grok', name: 'Grok CLI', label: 'Untested' }]);
  const result = machineChecks(path.join(__dirname, '..'), { hostLevels: levels });
  const info = result.checks.find((item) => item.id === 'host-certification');
  assert.equal(info.passed, true, 'an untested host never fails doctor');
  assert.match(info.detail, /Grok CLI: Untested \(measure one with `ael bench certify/);
  assert.equal(machineChecks(path.join(__dirname, '..'), {}).checks.some((item) => item.id === 'host-certification'), false, 'no hosts, no line');
});

test('CLI args: bench certify has its own spec', () => {
  assert.equal(effectiveCommand('bench', ['certify', '--host', 'grok']), 'bench:certify');
  assert.deepEqual(unknownWriterArgs('bench:certify', ['certify', '--host', 'grok', '--model', 'm', '--repeat', '3', '--fixture', '--json']), []);
  assert.deepEqual(unknownWriterArgs('bench:certify', ['certify', '--control']), ['--control']);
});
