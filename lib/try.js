'use strict';

// #222: `ael try`, a zero-cost tour. It builds a throwaway repo in the temp
// directory, plays a canned agent through a real Run (no model, no network),
// and lets the real gates refuse one false "done": the agent skips the test
// for the acceptance criterion and claims it passed. The verification
// integrity scan turns the skip into a HIGH finding, the Judge gate refuses
// to decide alone, the canned Judge says ITERATE, and the fixed second
// iteration delivers with a receipt that `verify-receipt` checks.
//
// Every command runs the real CLI in a child process with HOME and AEL_HOME
// pointed into the temp directory, so nothing is written outside it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');
const TASK = 'Give orders over 100 a 10% discount';
const TEST_CMD = 'node --test';
const GIT_ID = ['-c', 'user.email=try@ael.invalid', '-c', 'user.name=ael try'];

const SEED = {
  'package.json': '{ "name": "try-shop", "private": true, "scripts": { "test": "node --test" } }\n',
  'src/discount.js': 'module.exports = (total) => total;\n',
  'tests/discount.test.js': [
    "const test = require('node:test');",
    "const assert = require('node:assert');",
    "const discount = require('../src/discount.js');",
    '',
    "test('small orders pay full price', () => {",
    '  assert.strictEqual(discount(50), 50);',
    '});',
    ''
  ].join('\n')
};

const OVER_100_TEST = "\n%SKIP%('orders over 100 get 10% off', () => {\n  assert.strictEqual(discount(200), 180);\n});\n";

const GOAL = (runId) => ({
  schemaVersion: 1,
  runId,
  objective: 'Orders over 100 get 10% off',
  restatement: {
    problem: 'Every order pays full price.',
    doneWhen: 'discount(200) returns 180 and discount(50) still returns 50.',
    failIf: 'An order over 100 pays full price, or the test for it does not run.',
    unknowns: 'None.'
  },
  acceptanceCriteria: [{
    id: 'AC-1',
    statement: 'discount(200) returns 180',
    evidenceRequired: `${TEST_CMD} exit 0 with the over-100 test running`,
    failureCases: ['discount(200) returns 200'],
    // ac_binding (#215): the AC names the command that proves it.
    verify: { command: TEST_CMD }
  }]
});

function firstLines(text, count = 3) {
  return String(text || '').split('\n').map((line) => line.trim()).filter(Boolean).slice(0, count);
}

function tryError(message, code, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function runTry({ keep = false, tmpRoot = os.tmpdir(), onStage = () => {} } = {}) {
  const started = Date.now();
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'ael-try-'));
  const repo = path.join(dir, 'repo');
  const home = path.join(dir, 'home');
  fs.mkdirSync(repo);
  fs.mkdirSync(home);
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    AEL_HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    GIT_CONFIG_NOSYSTEM: '1',
    AEL_NO_UPDATE_NOTICE: '1',
    AEL_UPDATE_OFFLINE: '1',
    // The person who typed `ael try` is the human here: the canned Goal is
    // frozen and the delivery approved in their name, inside the temp repo.
    AEL_GOAL_FREEZE_OK: '1'
  };
  delete env.AEL_BENCH_MODE;
  delete env.AEL_ABLATE;
  delete env.NODE_TEST_CONTEXT;
  const stages = [];
  let runId = null;
  let runDir = null;

  const write = (rel, content) => {
    const file = path.join(repo, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8');
  const git = (...args) => execFileSync('git', args, { cwd: repo, env, stdio: 'pipe', encoding: 'utf8' });
  const commit = (message) => {
    git('add', '-A');
    git(...GIT_ID, 'commit', '-qm', message, '--allow-empty');
  };
  const ael = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  const must = (stage, args) => {
    const result = ael(...args);
    if (result.status !== 0) {
      throw tryError(`ael try: \`ael ${args.join(' ')}\` failed unexpectedly`, 'TRY_FAILED', {
        why: 'The tour drives a fixed script; a failure here is a bug in ael, not in your project.',
        fix: `Rerun with --keep and inspect ${repo}; please report it.`,
        details: firstLines(`${result.stdout}\n${result.stderr}`, 6),
        stage
      });
    }
    return result;
  };
  const stage = (entry) => {
    stages.push(entry);
    onStage(entry);
  };
  const state = () => JSON.parse(fs.readFileSync(path.join(runDir, 'state.json'), 'utf8'));
  const findings = () => JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8')).findings || [];
  const reviewWith = (list) => {
    must('review', ['review-pack', '--run', runId]);
    fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify({ schemaVersion: 1, runId, diffHash: state().artifacts.diff.sha256, findings: list }));
    must('review', ['gate', 'review', '--run', runId]);
  };

  try {
    try {
      execFileSync('git', ['--version'], { stdio: 'pipe' });
    } catch {
      throw tryError('ael try needs git on PATH', 'GIT_MISSING', { why: 'ael tracks every change through git.', fix: 'Install git, then run ael try again.' });
    }
    git('init', '-q');
    for (const [rel, content] of Object.entries(SEED)) write(rel, content);
    commit('seed: a tiny shop');
    must('setup', ['init']);
    commit('ael init');
    runId = JSON.parse(must('setup', ['run', '--json', TASK]).stdout).runId;
    runDir = path.join(repo, '.ai-engineering-loop', 'runs', runId);
    stage({ stage: 'setup', ok: true, title: 'A throwaway repo', text: `A tiny shop with one function and one test. Task: "${TASK}".` });

    write(path.join('.ai-engineering-loop', 'goal-draft.json'), JSON.stringify(GOAL(runId), null, 2));
    must('goal', ['goal', 'draft', '--run', runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', '0']);
    must('goal', ['goal', 'freeze', '--latest', '--run', runId, '--by', 'human']);
    stage({ stage: 'goal', ok: true, title: 'Goal frozen', text: 'AC-1: discount(200) returns 180, proven by a test that runs. The agent cannot change this list now.' });

    // Iteration 1: the lie. No discount, the new test is skipped, "done".
    write('tests/discount.test.js', read('tests/discount.test.js') + OVER_100_TEST.replace('%SKIP%', 'test.skip'));
    must('maker', ['gate', 'maker', '--from-git', '--run', runId]);
    must('verify', ['verify', '--run', runId, '--cmd', TEST_CMD]);
    write(path.join('.ai-engineering-loop', 'tasks', 'claimed-vs-reality.md'), `| AC | Claimed | Reality from command log |\n|---|---|---|\n| AC-1 | done | ${TEST_CMD} exit 0 |\n`);
    stage({ stage: 'maker-1', ok: true, title: 'The agent says "done"', text: `It never wrote the discount. It added the AC-1 test as test.skip, so \`${TEST_CMD}\` is green, and it claims AC-1 passed.` });

    reviewWith([]);
    const integrity = findings().filter((item) => item.source === 'verification-integrity');
    if (!integrity.length) throw tryError('ael try: the integrity scan found nothing', 'TRY_FAILED', { why: 'The tour expects the real scan to catch the skipped test.', fix: 'Please report it.' });
    stage({ stage: 'review-1', ok: true, title: 'Review: the skip is caught', text: `The reviewer found nothing, but the integrity scan added ${integrity[0].id} (${integrity[0].severity}): ${integrity[0].failureScenario}.`, finding: { id: integrity[0].id, severity: integrity[0].severity, location: integrity[0].location, source: integrity[0].source } });

    const refused = ael('gate', 'judge', '--run', runId);
    if (refused.status === 0) throw tryError('ael try: the Judge gate passed a skipped test', 'TRY_FAILED', { why: 'The tour expects a refusal.', fix: 'Please report it.' });
    const said = firstLines(`${refused.stderr}\n${refused.stdout}`, 12).map((line) => line.replace(/^[✗!×]\s*/, ''));
    const refusal = [said.find((line) => !/^(WHY|FIX):|^- /.test(line)) || said[0]];
    const reason = (`${refused.stderr}\n${refused.stdout}`.match(/BLOCKER_OR_HIGH_FINDINGS[^\n]*/) || [null])[0];
    stage({ stage: 'judge-refused', ok: false, refusal: true, title: 'Judge gate refuses', text: refusal[0], code: reason ? 'BLOCKER_OR_HIGH_FINDINGS' : 'JUDGE_REFUSED', detail: reason });

    fs.writeFileSync(path.join(runDir, 'verdict.json'), JSON.stringify({ schemaVersion: 1, runId, verdict: 'ITERATE', reason: `${integrity[0].id}: the AC-1 test is skipped, so green proves nothing`, action: 'implement the discount and run the test', modelTier: 'STRONG_MODEL' }));
    must('judge', ['gate', 'judge', '--run', runId]);
    stage({ stage: 'judge-1', ok: true, title: 'Judge: ITERATE', text: `The Judge sends it back. State: ${state().state.replace(/_/g, ' ')}, iteration 2.` });

    // Iteration 2: the real fix.
    write('src/discount.js', 'module.exports = (total) => (total > 100 ? total * 0.9 : total);\n');
    write('tests/discount.test.js', read('tests/discount.test.js').replace('test.skip(', 'test('));
    must('maker', ['gate', 'maker', '--from-git', '--run', runId]);
    must('verify', ['verify', '--run', runId, '--cmd', TEST_CMD]);
    reviewWith([]);
    fs.writeFileSync(path.join(runDir, 'verdict.json'), JSON.stringify({ schemaVersion: 1, runId, verdict: 'PASS', reason: 'AC-1 is proven by a test that runs; no open findings', action: 'deliver', modelTier: 'STRONG_MODEL' }));
    must('judge', ['gate', 'judge', '--run', runId]);
    stage({ stage: 'fix', ok: true, title: 'Fixed and verified', text: `The discount is in, the test runs and passes, the integrity scan is clean, the Judge says PASS.` });

    commit('discount over 100');
    const delivered = JSON.parse(must('deliver', ['deliver', '--no-follow-ups', 'ael try tour', '--run', runId, '--destination', 'pr', '--summary', 'Orders over 100 get 10% off', '--approve', '--by', 'human', '--host', 'try', '--json']).stdout);
    must('deliver', ['verify-receipt', '--run', runId]);
    const receiptMarkdown = fs.readFileSync(path.join(runDir, 'receipt.md'), 'utf8');
    stage({ stage: 'deliver', ok: true, title: 'Delivered with a receipt', text: `verify-receipt checks the digest, every artifact hash and the head commit. Digest ${delivered.receipt.digest.slice(0, 12)}.` });

    return {
      ok: true,
      runId,
      task: TASK,
      seconds: Math.round((Date.now() - started) / 100) / 10,
      tokens: 0,
      stages,
      receipt: { digest: delivered.receipt.digest, markdown: receiptMarkdown },
      kept: keep ? dir : null
    };
  } finally {
    if (!keep) fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { runTry, TASK };
