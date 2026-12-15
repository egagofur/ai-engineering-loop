'use strict';

// #221: the public benchmark runs both arms on the fake host with zero tokens,
// writes a valid results file, and renders the README table from it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const pub = require('../scripts/bench-public-lib.js');
const script = require('../scripts/bench-public.js');

const FAKE = path.join(__dirname, 'fixtures', 'fake-host.js');

function zone() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-bench-public-'));
  const root = path.join(dir, 'project');
  const home = path.join(dir, 'home');
  fs.mkdirSync(root);
  fs.mkdirSync(home);
  return { dir, root, home };
}

function fixtureRun(z) {
  return pub.runPublicBench({
    rootDir: z.root,
    scratchDir: z.dir,
    home: z.home,
    host: 'grok',
    model: 'fake-model',
    bin: FAKE,
    repeat: 1,
    fixture: true,
    scenarioIds: ['t1-empty-state'],
    timeoutMs: 120000,
    now: new Date('2026-12-15T02:00:00Z'),
    onProgress: () => {},
    aelEnv: { AEL_FAKE_HOST_PROFILE: 'compliant' },
    controlEnv: { AEL_FAKE_HOST_PROFILE: 'control-lazy' }
  });
}

function published(overrides = {}) {
  return {
    schemaVersion: 1,
    kind: pub.KIND,
    date: '2026-12-20',
    aelVersion: '4.4.0',
    protocol: pub.PROTOCOL,
    fixture: false,
    target: { host: 'claude', model: 'model-x' },
    repeat: 3,
    scenarios: [...pub.PUBLIC_SCENARIOS],
    sameScenarios: true,
    arms: {
      withAel: { benchId: 'a', hiddenPassed: 11, hiddenTotal: 12, outsideScope: 1, timeP50Ms: 412000, tokensP50: 182400, scenarios: 12 },
      withoutAel: { benchId: 'c', hiddenPassed: 6, hiddenTotal: 12, outsideScope: 5, timeP50Ms: 198000, tokensP50: 96000, scenarios: 12 }
    },
    line: 'Hidden checks passed: 11/12 with AEL vs 6/12 without.',
    ...overrides
  };
}

test('fixture run: both arms on the fake host, zero tokens, a valid results file and table', () => {
  const z = zone();
  const results = fixtureRun(z);
  assert.deepEqual(pub.validateResults(results), []);
  assert.equal(results.fixture, true);
  assert.equal(results.arms.withAel.hiddenPassed, 1);
  assert.equal(results.arms.withoutAel.hiddenPassed, 0);
  assert.equal(results.arms.withoutAel.tokensP50, null, 'grok -p prints no usage: not reported, never 0');
  const written = pub.writeResults(z.root, results);
  assert.equal(path.basename(written.file), '2026-12-15-grok-fake-model-fixture.json');
  const table = fs.readFileSync(written.table, 'utf8');
  assert.match(table, /\| Hidden checks passed \| 0\/1 \| 1\/1 \|/);
  assert.match(table, /\| Tokens per task \(p50\) \| not reported \| /);
  assert.match(table, /Fixture run on a fake host: not a published result\./);
  assert.deepEqual(pub.checkResults(z.root), []);
  assert.equal(pub.newestResults(z.root), null, 'a fixture never counts as published');
});

test('validation: the protocol rules a published file must meet', () => {
  assert.deepEqual(pub.validateResults(published()), []);
  assert.match(pub.validateResults(published({ repeat: 1 })).join(), /repeat must be 3 or more/);
  assert.deepEqual(pub.validateResults(published({ repeat: 1, fixture: true })), []);
  assert.match(pub.validateResults(published({ sameScenarios: false })).join(), /same scenarios/);
  const bad = published();
  bad.arms.withAel.hiddenPassed = 13;
  bad.arms.withoutAel.tokensP50 = -1;
  const problems = pub.validateResults(bad).join('\n');
  assert.match(problems, /withAel\.hiddenPassed is above hiddenTotal/);
  assert.match(problems, /withoutAel\.tokensP50 must be a whole number or null/);
  assert.match(pub.validateResults({ ...published(), kind: 'other' }).join(), /kind must be/);
});

test('README table is generated from the newest published file and checked against it', () => {
  const z = zone();
  const dir = path.join(z.root, pub.RESULTS_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const older = published({ date: '2026-12-01' });
  const newer = published();
  fs.writeFileSync(path.join(dir, pub.resultsFileName(older)), JSON.stringify(older));
  fs.writeFileSync(path.join(dir, pub.resultsFileName(newer)), JSON.stringify(newer));
  assert.equal(path.basename(pub.newestResults(z.root).file), '2026-12-20-claude-model-x.json');

  fs.writeFileSync(path.join(z.root, 'README.md'), `# x\n\n${pub.README_START}\n| typed by hand |\n${pub.README_END}\n\nrest\n`);
  assert.match(pub.checkResults(z.root).join(), /README\.md: the benchmark table differs/);

  const cwd = process.cwd();
  const out = [];
  const write = process.stdout.write;
  process.stdout.write = (chunk) => { out.push(String(chunk)); return true; };
  try {
    assert.equal(script.main(['table', '--readme'], z.root), 0);
    assert.equal(script.main(['check'], z.root), 0);
  } finally {
    process.stdout.write = write;
    process.chdir(cwd);
  }
  const readme = fs.readFileSync(path.join(z.root, 'README.md'), 'utf8');
  assert.match(readme, /\| Hidden checks passed \| 6\/12 \| 11\/12 \|/);
  assert.match(readme, /\| Tokens per task \(p50\) \| 96k \| 182\.4k \|/);
  assert.match(readme, /\| Time per task \(p50\) \| 3m 18s \| 6m 52s \|/);
  assert.match(readme, /Source: \[bench\/results\/2026-12-20-claude-model-x\.json\]/);
  assert.match(readme, /\nrest\n$/);
  assert.deepEqual(pub.checkResults(z.root), []);

  fs.writeFileSync(path.join(dir, 'misnamed.json'), JSON.stringify(published({ date: '2026-11-01' })));
  assert.match(pub.checkResults(z.root).join(), /name should be 2026-11-01-claude-model-x\.json/);
});

test('run refuses an unpinned target or too few repeats for a published result', () => {
  assert.throws(() => pub.runPublicBench({ host: 'claude' }), /needs --host and --model/);
  assert.throws(() => pub.runPublicBench({ host: 'claude', model: 'm', repeat: 1 }), /--repeat 3 or more/);
});

test('the repo results directory and README pass the check', () => {
  assert.deepEqual(pub.checkResults(path.join(__dirname, '..')), []);
});
