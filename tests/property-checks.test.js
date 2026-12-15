'use strict';

// #224: property checks bind through `verify.key: "property"`; a failing
// property run carries its shrunk counterexample; `property_checks` in
// verification.md (default off) makes one required at its tier.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const props = require('../lib/property-checks.js');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');

test('counterexample: lifted from common runners, redacted, null when absent', () => {
  assert.equal(props.counterexample('ok 1\nProperty failed after 3 tests\n{ seed: 42 }\nCounterexample: ["a b"]\n'), 'Property failed after 3 tests\n{ seed: 42 }\nCounterexample: ["a b"]');
  assert.match(props.counterexample('', 'E   Falsifying example: test_round_trip(\nE       s="\\x00",\nE   )'), /^E\s+Falsifying example/);
  assert.match(props.counterexample('thread panicked\nminimal failing input: input = "é"\n'), /minimal failing input: input = "é"/);
  assert.match(props.counterexample('--- FAIL: FuzzParse\n    Failing input written to testdata/fuzz/FuzzParse/abc123\n'), /Failing input written to testdata/);
  assert.equal(props.counterexample('all 12 tests passed'), null);
  const home = os.homedir();
  assert.ok(!props.counterexample(`Counterexample: ${home}/secret/path`).includes(home));
});

test('propertySuggestions: pure functions and parsers without a property binding', () => {
  const goal = { acceptanceCriteria: [
    { id: 'AC-1', statement: 'parseDuration accepts "1h30m"', evidenceRequired: 'unit test' },
    { id: 'AC-2', statement: 'the export button is blue', evidenceRequired: 'screenshot' },
    { id: 'AC-3', statement: 'slugify round-trips any input', evidenceRequired: 'test', verify: { key: 'property' } },
    { id: 'AC-4', statement: 'totals', evidenceRequired: 'test', failureCases: ['sorting by date breaks ties'] }
  ] };
  assert.deepEqual(props.propertySuggestions(goal), ['AC-1', 'AC-4']);
});

function project() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-property-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-property-home-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_GOAL_FREEZE_OK: '1', AEL_NO_UPDATE_NOTICE: '1' };
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe', encoding: 'utf8' });
  const commit = (message) => {
    git('add', '-A');
    git('-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', message, '--allow-empty');
  };
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  };
  git('init', '-q');
  write('package.json', '{ "name": "p", "private": true, "scripts": { "test": "node --test" } }\n');
  write('src/slug.js', 'module.exports = (text) => text.toLowerCase().replace(/ /g, "-");\n');
  // A property test with no dependency: 200 seeded random strings.
  write('prop.js', [
    "const slug = require('./src/slug.js');",
    'let seed = 7;',
    'const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;',
    'for (let i = 0; i < 200; i += 1) {',
    '  const input = Array.from({ length: Math.floor(rand() * 8) }, () => String.fromCharCode(32 + Math.floor(rand() * 90))).join("");',
    '  if (!/^[a-z0-9-]*$/.test(slug(input))) {',
    "    console.log(`Property failed after ${i + 1} tests`);",
    "    console.log(`Counterexample: ${JSON.stringify(input)}`);",
    '    process.exit(1);',
    '  }',
    '}',
    "console.log('200 runs passed');",
    ''
  ].join('\n'));
  commit('init');
  assert.equal(cli('init').status, 0);
  const verification = path.join(repo, '.ai-engineering-loop', 'verification.md');
  fs.appendFileSync(verification, '\n## Property checks\n- **property**: `node prop.js`\n');
  commit('ael');
  return { repo, cli, write, commit, verification };
}

function draft(ctx, runId, goal) {
  ctx.write('.ai-engineering-loop/goal-draft.json', JSON.stringify({
    schemaVersion: 1,
    runId,
    objective: 'Slugs hold only a-z, 0-9 and dashes',
    restatement: { problem: 'Slugs keep punctuation.', doneWhen: 'Every slug matches ^[a-z0-9-]*$.', failIf: 'Any input yields another character.', unknowns: 'None.' },
    ...goal
  }));
  return ctx.cli('goal', 'draft', '--run', runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', '0', '--json');
}

const SLUG_AC = { id: 'AC-1', statement: 'slugify normalizes any input to a-z, 0-9 and dashes', evidenceRequired: 'node prop.js exit 0', failureCases: ['"a.b" keeps the dot'] };

test('a failing property command fails the AC with its counterexample; the fix proves it', () => {
  const ctx = project();
  const runId = JSON.parse(ctx.cli('run', '--json', 'Make slugs URL-safe').stdout).runId;
  assert.equal(draft(ctx, runId, { acceptanceCriteria: [{ ...SLUG_AC, verify: { key: 'property' } }] }).status, 0);
  assert.equal(ctx.cli('goal', 'freeze', '--latest', '--run', runId, '--by', 'human').status, 0);
  ctx.write('src/slug.js', 'module.exports = (text) => text.toLowerCase().trim().replace(/ +/g, "-");\n');
  assert.equal(ctx.cli('gate', 'maker', '--from-git', '--run', runId).status, 0);
  const failed = ctx.cli('verify', '--run', runId, '--cmd', 'node prop.js', '--json');
  assert.equal(failed.status, 1);
  const body = JSON.parse(failed.stdout);
  assert.equal(body.code, 'VERIFICATION_FAILED');
  assert.match(body.commands[0].counterexample, /Property failed after \d+ tests\nCounterexample: ".*"/);
  const text = ctx.cli('verify', '--run', runId, '--cmd', 'node prop.js');
  assert.match(text.stdout, /- counterexample:\nProperty failed/);
  const recorded = JSON.parse(fs.readFileSync(path.join(ctx.repo, '.ai-engineering-loop', 'runs', runId, 'verification.json'), 'utf8'));
  assert.match(recorded.commands[0].stdout, /Counterexample:/);
  const status = require('../lib/ac-status.js').runAcStatuses(ctx.repo, { runId }, { acceptanceCriteria: [{ ...SLUG_AC, verify: { key: 'property' } }] });
  assert.deepEqual(status.map((item) => [item.id, item.command, item.status]), [['AC-1', 'key:property', 'failed']]);

  ctx.write('src/slug.js', 'module.exports = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");\n');
  assert.equal(ctx.cli('run', '--reopen', '--run', runId, '--reason', 'strip every other character').status, 0);
  const remake = ctx.cli('gate', 'maker', '--from-git', '--run', runId);
  assert.equal(remake.status, 0, remake.stdout + remake.stderr);
  const passed = ctx.cli('verify', '--run', runId, '--cmd', 'node prop.js', '--json');
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  const after = require('../lib/ac-status.js').runAcStatuses(ctx.repo, { runId }, { acceptanceCriteria: [{ ...SLUG_AC, verify: { key: 'property' } }] });
  assert.equal(after[0].status, 'proven');
});

test('property_checks: off by default (hint only at T2); set to T2 it refuses a Goal with no property binding', () => {
  const ctx = project();
  const t2 = () => JSON.parse(ctx.cli('run', '--json', '--new', '--tier', 'T2', '--tier-reason', 'test', 'Make slugs URL-safe').stdout).runId;
  const unbound = { acceptanceCriteria: [{ ...SLUG_AC, verify: { command: 'node prop.js' } }] };

  // Default: no requirement, an advisory hint.
  const first = t2();
  const hinted = draft(ctx, first, unbound);
  assert.equal(hinted.status, 0, hinted.stdout);
  assert.deepEqual(JSON.parse(hinted.stdout).propertyHint.acs, ['AC-1']);
  assert.equal(props.propertyChecksTier(ctx.repo), null);

  fs.writeFileSync(ctx.verification, fs.readFileSync(ctx.verification, 'utf8').replace('- **property_checks**: off', '- **property_checks**: T2'));
  assert.equal(props.propertyChecksTier(ctx.repo), 'T2');
  ctx.commit('property checks on');
  const second = t2();
  const refused = draft(ctx, second, unbound);
  assert.equal(refused.status, 1);
  const error = JSON.parse(refused.stdout);
  assert.equal(error.code, 'GOAL_PROPERTY_MISSING');
  assert.ok(error.why && error.fix);
  assert.equal(draft(ctx, second, { acceptanceCriteria: [{ ...SLUG_AC, verify: { key: 'property' } }] }).status, 0);

  const third = t2();
  assert.equal(draft(ctx, third, { ...unbound, propertyWaiver: 'pure glue code; no invariant over inputs' }).status, 0);

  // A T1 Run is below the configured tier.
  const t1 = JSON.parse(ctx.cli('run', '--json', '--new', '--tier', 'T1', '--tier-reason', 'test', 'Make slugs URL-safe').stdout).runId;
  const lower = draft(ctx, t1, unbound);
  assert.equal(lower.status, 0, lower.stdout);
  assert.equal(JSON.parse(lower.stdout).propertyHint, undefined);
});
