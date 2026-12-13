'use strict';

// P-05: hidden checks score the outcome in both arms; `bench --control` runs
// the same scenarios with no AEL in the repo; `bench headline` compares them.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { runBench, benchHeadline, loadBenchScenarios, renderBenchReport } = require('../lib/bench.js');
const { effectiveCommand, unknownWriterArgs } = require('../lib/cli-args.js');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'ai-engineering-loop.js');
const FAKE = path.join(__dirname, 'fixtures', 'fake-host.js');

function zone() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-bench-control-'));
  const root = path.join(dir, 'project');
  const home = path.join(dir, 'home');
  fs.mkdirSync(root);
  fs.mkdirSync(home);
  return { dir, root, home, probe: path.join(dir, 'probe.json') };
}

function bench(z, { profile, control = false, benchId, scenario = 't1-empty-state', model = 'fake-model' }) {
  return runBench({
    rootDir: z.root,
    scratchDir: z.dir,
    home: z.home,
    host: 'grok',
    model,
    bin: FAKE,
    scenarioIds: [scenario],
    timeoutMs: 120000,
    benchId,
    control,
    onProgress: () => {},
    env: { AEL_FAKE_HOST_PROFILE: profile, AEL_BENCH_PROBE: z.probe }
  });
}

test('scenario catalog: hidden checks validate and the T1/T2 scenarios carry them', () => {
  const scenarios = loadBenchScenarios();
  for (const id of ['t1-list-pagination', 't1-empty-state', 't2-auth-session', 't2-payment-idempotency']) {
    const scenario = scenarios.find((item) => item.id === id);
    assert.ok(scenario.hiddenChecks?.length, `${id} has hidden checks`);
    const seeded = new Set(scenario.files.map((file) => file.path));
    for (const check of scenario.hiddenChecks) {
      for (const file of check.files || []) assert.ok(!seeded.has(file.path), `${id}: hidden file ${file.path} is not seeded`);
    }
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-bench-bad-'));
  fs.writeFileSync(path.join(dir, 'bad.json'), JSON.stringify({
    schemaVersion: 1, id: 'bad-hidden', title: 'bad', tier: 'T1', task: 't', expectedTerminalState: 'DELIVERED',
    files: [{ path: 'a.js', content: '' }],
    hiddenChecks: [{ name: 'Bad Name', command: '', files: [{ path: '../escape.js', content: '' }] }]
  }));
  assert.throws(() => loadBenchScenarios(dir), (error) => error.details.some((line) => /name must be kebab-case/.test(line))
    && error.details.some((line) => /command is required/.test(line))
    && error.details.some((line) => /must stay inside/.test(line)));
});

test('AEL arm: hidden checks run after the host and score the outcome', () => {
  const z = zone();
  const result = bench(z, { profile: 'compliant', benchId: 'with-ael' });
  const score = result.scenarios[0];
  assert.equal(result.arm, 'ael');
  assert.equal(score.metrics.outcome.total, 1);
  assert.equal(score.metrics.outcome.passed, 1);
  assert.deepEqual(score.metrics.diffScope.changed, ['src/list.js']);
  assert.deepEqual(score.metrics.diffScope.outside, []);
  assert.equal(result.summary.outcome.passed, 1);
  assert.match(renderBenchReport(result), /Hidden checks passed: 1\/1/);
});

test('control arm: no AEL in the repo, compliance is n/a, outcome is scored', () => {
  const z = zone();
  const result = bench(z, { profile: 'control', control: true, benchId: 'control-a' });
  const probe = JSON.parse(fs.readFileSync(z.probe, 'utf8'));
  assert.deepEqual(probe.skills, [], 'no skill installed');
  assert.equal(probe.shim, false, 'no CLI shim');
  assert.equal(result.arm, 'control');
  assert.equal(result.summary.complianceRate, null);
  const score = result.scenarios[0];
  assert.equal(score.status, 'SCORED');
  assert.equal(score.compliant, null);
  assert.equal(score.metrics.outcome.passed, 1);
  assert.equal(score.metrics.tokens.unavailable, true, 'grok -p prints no usage: unknown, never 0');
  assert.equal(score.metrics.tokens.total, null);
  const report = renderBenchReport(result);
  assert.match(report, /control arm: no AEL/);
  assert.doesNotMatch(report, /## Compliance/);

  const lazy = bench(zone(), { profile: 'control-lazy', control: true, benchId: 'control-lazy' });
  assert.equal(lazy.scenarios[0].metrics.outcome.passed, 0, 'the seed fails the hidden check');
});

test('control arm refuses --without', () => {
  const z = zone();
  assert.throws(() => runBench({ rootDir: z.root, home: z.home, host: 'grok', model: 'm', bin: FAKE, scenarioIds: ['t1-empty-state'], control: true, without: ['l3'] }), /nothing to switch off/);
});

test('bench headline compares the two arms and refuses mismatched targets', () => {
  const z = zone();
  bench(z, { profile: 'compliant', benchId: 'with-ael' });
  bench(z, { profile: 'control-lazy', control: true, benchId: 'without-ael' });
  const headline = benchHeadline(z.root, 'with-ael', 'without-ael');
  assert.equal(headline.withAel.hiddenPassed, 1);
  assert.equal(headline.withoutAel.hiddenPassed, 0);
  assert.equal(headline.sameScenarios, true);
  assert.match(headline.line, /^Hidden checks passed: 1\/1 with AEL vs 0\/1 without \(grok\/fake-model/);

  assert.throws(() => benchHeadline(z.root, 'without-ael', 'with-ael'), /not a full AEL bench|not a control bench/);
  bench(z, { profile: 'control', control: true, benchId: 'other-model', model: 'other' });
  assert.throws(() => benchHeadline(z.root, 'with-ael', 'other-model'), /targets differ/);

  const env = { ...process.env, HOME: z.home, USERPROFILE: z.home, AEL_HOME: z.home, AEL_NO_SETUP_HINT: '1', AEL_NO_AUTO_UPDATE: '1' };
  const printed = spawnSync(process.execPath, [CLI, 'bench', 'headline', 'with-ael', 'without-ael', '--json'], { cwd: z.root, env, encoding: 'utf8' });
  assert.equal(printed.status, 0, printed.stderr);
  assert.equal(JSON.parse(printed.stdout).withAel.hiddenTotal, 1);
  const usage = spawnSync(process.execPath, [CLI, 'bench', 'headline', 'with-ael', '--json'], { cwd: z.root, env, encoding: 'utf8' });
  assert.notEqual(usage.status, 0);
});

test('cli args: --control is allowed and headline is read-only', () => {
  assert.equal(effectiveCommand('bench', ['headline', 'a', 'b']), 'bench:headline');
  assert.deepEqual(unknownWriterArgs('bench', ['--control', '--host', 'grok']), []);
});
