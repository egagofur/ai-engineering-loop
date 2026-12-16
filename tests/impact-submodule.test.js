'use strict';

// A git submodule (mode 160000) used to fail the whole repository index, so
// the impact map came out empty and `goal freeze --confirm-impact` still
// confirmed it. These tests drive the CLI on a repo with a submodule.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { buildContextIndex } = require('../lib/smart-context.js');
const { computeStep } = require('../lib/step.js');
const { evaluateCondition } = require('../lib/workflow-runtime.js');
const { CONDITION_FIELDS } = require('../lib/node-registry.js');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');
const COMMIT = ['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm'];

function setupRepoWithSubmodule() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-sub-home-'));
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-sub-'));
  const sub = path.join(base, 'sub');
  const repo = path.join(base, 'app');
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_GOAL_FREEZE_OK: '1' };
  const run = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' });
  fs.mkdirSync(sub);
  run(sub, 'init', '-q');
  fs.writeFileSync(path.join(sub, 'spec.md'), '# Spec\n');
  run(sub, 'add', '.');
  run(sub, ...COMMIT, 'init');
  fs.mkdirSync(path.join(repo, 'src', 'asset-finance'), { recursive: true });
  run(repo, 'init', '-q');
  fs.writeFileSync(path.join(repo, 'src', 'asset-finance', 'asset-finance-service.js'), 'function activateAssetFinance(id) { return id; }\nmodule.exports = { activateAssetFinance };\n');
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"demo","scripts":{"test":"node --version"}}\n');
  run(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'specs');
  run(repo, 'add', '.');
  run(repo, ...COMMIT, 'init');
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  ok(cli('init'), 'init');
  run(repo, 'add', '-A');
  run(repo, ...COMMIT, 'ctx', '--allow-empty');
  return { repo, cli, home };
}

function ok(result, label) {
  assert.strictEqual(result.status, 0, `${label}: ${result.stdout}\n${result.stderr}`);
  return result;
}

function draftGoal({ repo, cli }, objective, runArgs = []) {
  const run = JSON.parse(ok(cli('run', '--json', ...runArgs, objective), 'run').stdout);
  const probe = JSON.parse(ok(cli('goal', 'probe', '--run', run.runId, '--json'), 'goal probe').stdout);
  const probeAnswers = Object.fromEntries(probe.probe.rows.map((row) => [row.id, { kind: 'out_of_scope', reason: 'not touched by this test' }]));
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'goal-draft.json'), JSON.stringify({
    schemaVersion: 1,
    runId: run.runId,
    objective,
    restatement: { problem: 'The rule is not enforced.', doneWhen: 'The rule is enforced.', failIf: 'The rule can be broken.', unknowns: 'None.' },
    acceptanceCriteria: [{ id: 'AC-1', statement: 'the rule holds', evidenceRequired: 'node --version exit 0', failureCases: ['the rule is broken'], verify: { command: 'node --version' } }],
    probeAnswers
  }));
  const draft = JSON.parse(ok(cli('goal', 'draft', '--json', '--run', run.runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', '0'), 'goal draft').stdout);
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'critic-output.json'), '{"items":[]}');
  ok(cli('goal', 'critic', '--run', run.runId, '--file', '.ai-engineering-loop/critic-output.json', '--unavailable', '--json'), 'goal critic');
  return { runId: run.runId, draft };
}

function readMap(repo, runId) {
  return JSON.parse(fs.readFileSync(path.join(repo, '.ai-engineering-loop', 'runs', runId, 'impact-map.json'), 'utf8'));
}

test('the repository index leaves out a git submodule instead of failing', () => {
  const { repo } = setupRepoWithSubmodule();
  const { index } = buildContextIndex(repo);
  const paths = index.files.map((file) => file.path);
  assert.ok(paths.includes('src/asset-finance/asset-finance-service.js'), paths.join(','));
  assert.ok(paths.includes('.gitmodules'), paths.join(','));
  assert.ok(!paths.includes('specs'), 'the submodule is not indexed');
  assert.strictEqual(index.skipped, undefined, 'a submodule is not reported as a skipped file');
});

// Windows needs extra privileges to create symlinks, and git there may check
// them out as plain files.
test('a tracked entry that is not a file is skipped with a reason, not fatal', { skip: process.platform === 'win32' }, () => {
  const { repo } = setupRepoWithSubmodule();
  // A tracked symlink that points at a directory resolves to a non-file.
  fs.symlinkSync('src', path.join(repo, 'src-link'));
  execFileSync('git', ['add', 'src-link'], { cwd: repo, stdio: 'pipe' });
  const { index } = buildContextIndex(repo);
  assert.ok(index.files.some((file) => file.path === 'src/asset-finance/asset-finance-service.js'));
  assert.deepStrictEqual(index.skipped.map((entry) => entry.path), ['src-link']);
  assert.match(index.skipped[0].reason, /not a file/);
});

test('E2E: on a repo with a submodule the preview lists the matching files and freeze confirms them', () => {
  const env = setupRepoWithSubmodule();
  const { runId, draft } = draftGoal(env, 'Activate asset finance must allow one active finance per asset');
  assert.ok(draft.impactPreview.files.includes('src/asset-finance/asset-finance-service.js'), JSON.stringify(draft.impactPreview));
  assert.strictEqual(draft.impactPreview.warnings, undefined, JSON.stringify(draft.impactPreview));
  const freeze = JSON.parse(ok(env.cli('goal', 'freeze', '--json', '--latest', '--run', runId, '--by', 'human', '--confirm-impact'), 'freeze').stdout);
  assert.strictEqual(freeze.impact.status, 'CONFIRMED', JSON.stringify(freeze.impact));
  const map = readMap(env.repo, runId);
  assert.ok(map.scope.allowedPaths.includes('src/asset-finance/asset-finance-service.js'));
  assert.strictEqual(map.warnings, undefined);
});

test('E2E: an empty map shows why in the preview, freeze leaves it DRAFT, and step asks for the files', () => {
  const env = setupRepoWithSubmodule();
  const { runId, draft } = draftGoal(env, 'Rename the quarterly ledger export heading');
  assert.deepStrictEqual(draft.impactPreview.files, []);
  assert.match(draft.impactPreview.warnings.join(' '), /No indexed file matched/);
  const ask = computeStep({ runId, state: 'STARTED', tier: { current: 'T1' }, mode: 'ASSISTED' }, { probed: true, goalDrafted: true, goalRevision: 1 });
  assert.strictEqual(ask.question, 'Freeze this Goal Contract and the files it may touch?');
  assert.match(ask.text, /warnings/);

  const freeze = JSON.parse(ok(env.cli('goal', 'freeze', '--json', '--latest', '--run', runId, '--by', 'human', '--confirm-impact'), 'freeze').stdout);
  assert.strictEqual(freeze.impact.status, 'DRAFT');
  assert.strictEqual(freeze.impact.code, 'IMPACT_MAP_EMPTY');
  assert.match(freeze.impact.error, /--allow <glob>/);
  assert.strictEqual(readMap(env.repo, runId).status, 'DRAFT');
  assert.strictEqual(freeze.next.kind, 'ask_human');
  assert.strictEqual(freeze.next.question, 'Which files may this change touch?');
  assert.match(freeze.next.onYes, /impact confirm .*--allow <glob>/);
  assert.match(freeze.next.onNo, /impact skip .*--reason/);

  const refused = env.cli('impact', 'confirm', '--json', '--run', runId, '--by', 'human');
  assert.notStrictEqual(refused.status, 0);
  assert.match(refused.stdout + refused.stderr, /IMPACT_MAP_EMPTY/);

  const confirmed = JSON.parse(ok(env.cli('impact', 'confirm', '--json', '--run', runId, '--by', 'human', '--allow', 'src/**'), 'impact confirm --allow').stdout);
  assert.strictEqual(confirmed.map.status, 'CONFIRMED');
  assert.deepStrictEqual(confirmed.map.scope.allowedPaths, ['src/**']);
  assert.strictEqual(confirmed.next.stage, 'maker');
});

test('step asks a ready recipe approval before the Maker, not after gate maker refuses', () => {
  const run = { runId: 'R1', state: 'GOAL_FROZEN', tier: { current: 'T2' }, mode: 'ASSISTED' };
  const ask = computeStep(run, { impactStatus: 'CONFIRMED', readyApproval: { id: 'impact-confirm-t2', message: 'Confirm the impact map.' } });
  assert.strictEqual(ask.kind, 'ask_human');
  assert.match(ask.onYes, /node approve impact-confirm-t2 --yes --by "<their name>" --run R1/);
  const unattended = computeStep({ ...run, mode: 'UNATTENDED' }, { impactStatus: 'CONFIRMED', readyApproval: { id: 'impact-confirm-t2' } });
  assert.notStrictEqual(unattended.kind, 'ask_human');
  assert.strictEqual(computeStep(run, { impactStatus: 'CONFIRMED' }).stage, 'maker');
});

test('a workflow condition can check the risk tier, so impact-confirm-t2 asks only at T2 and T3', () => {
  assert.ok(CONDITION_FIELDS.includes('run.tier'));
  const when = { field: 'run.tier', operator: 'matchesAny', value: ['T2', 'T3'] };
  assert.strictEqual(evaluateCondition(when, { tier: { current: 'T2' }, iteration: 1 }), true);
  assert.strictEqual(evaluateCondition(when, { tier: { current: 'T1' }, iteration: 1 }), false);
  const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'personal-workflow.js'), 'utf8');
  const proposal = source.slice(source.indexOf("id: 'impact-confirm-t2'"), source.indexOf("}, 'goal', 'maker')"));
  // The E2E test below checks the node is SKIPPED at T1 and asked at T2.
  assert.match(proposal, /when: clone\(CONDITIONAL_SKIP_WHEN\)/);
  assert.doesNotMatch(proposal, /run\.iteration/);
});

test('step falls back to plain verify when verification.md has no test_related command', () => {
  const run = { runId: 'R1', state: 'MAKER_COMPLETE', tier: { current: 'T1' }, mode: 'ASSISTED' };
  assert.doesNotMatch(computeStep(run, { hasRelatedCommand: false }).command, /--related/);
  assert.match(computeStep(run, { hasRelatedCommand: true }).command, /verify --related --run R1/);
});

function installImpactConfirmProposal(env) {
  const { workflowHistoryPath } = require('../lib/user-state.js');
  const historyPath = workflowHistoryPath(env.home);
  fs.mkdirSync(path.dirname(historyPath), { recursive: true });
  const rows = Array.from({ length: 5 }, (_, index) => JSON.stringify({
    schemaVersion: 1, at: new Date().toISOString(), runId: `H${index}`, state: 'DELIVERED', tier: 'T1', impact: 'confirm', outOfMapCount: 0, iterations: 1
  }));
  fs.appendFileSync(historyPath, `${rows.join('\n')}\n`);
  const suggested = JSON.parse(ok(env.cli('workflow', 'suggest', '--json'), 'workflow suggest').stdout);
  const proposal = suggested.proposals.find((item) => item.kind === 'impact-confirm-t2');
  assert.ok(proposal, JSON.stringify(suggested));
  // A person's name with a space, as `step` asks for with --by "<their name>".
  ok(env.cli('workflow', 'accept', '--proposal', proposal.id, '--by', 'Jane Doe', '--json'), 'workflow accept');
}

function nodeStatus(env, runId, nodeId) {
  const status = JSON.parse(ok(env.cli('node', 'status', '--run', runId, '--json'), 'node status').stdout);
  const nodes = status.state?.nodes || status.nodes;
  return (Array.isArray(nodes) ? nodes.find((node) => node.id === nodeId) : nodes[nodeId]).status;
}

test('E2E: impact-confirm-t2 is skipped at T1 and folded into the freeze stop at T2', () => {
  const env = setupRepoWithSubmodule();
  installImpactConfirmProposal(env);

  const t2 = draftGoal(env, 'Activate asset finance must reject a second active finance', ['--tier', 'T2', '--tier-reason', 'finance rule']);
  const frozen = JSON.parse(ok(env.cli('goal', 'freeze', '--json', '--latest', '--run', t2.runId, '--by', 'Jane Doe', '--confirm-impact'), 'freeze T2').stdout);
  assert.strictEqual(frozen.impact.status, 'CONFIRMED');
  assert.deepStrictEqual(frozen.impact.approvedNodes, ['impact-confirm-t2']);
  assert.strictEqual(nodeStatus(env, t2.runId, 'impact-confirm-t2'), 'PASSED');
  assert.strictEqual(frozen.next.stage, 'maker');
  ok(env.cli('run', '--abandon', '--run', t2.runId, '--by', 'Jane Doe', '--reason', 'test done', '--yes', '--force-live', '--json'), 'abandon with a spaced name');

  const t1 = draftGoal(env, 'Activate asset finance must log the asset finance id');
  ok(env.cli('goal', 'freeze', '--json', '--latest', '--run', t1.runId, '--by', 'Jane Doe'), 'freeze T1');
  assert.strictEqual(nodeStatus(env, t1.runId, 'impact-confirm-t2'), 'SKIPPED');
});

test('E2E: node approve takes a person\'s name with a space', () => {
  const env = setupRepoWithSubmodule();
  installImpactConfirmProposal(env);
  const t2 = draftGoal(env, 'Activate asset finance must reject a second active finance', ['--tier', 'T2', '--tier-reason', 'finance rule']);
  ok(env.cli('goal', 'freeze', '--json', '--latest', '--run', t2.runId, '--by', 'Jane Doe'), 'freeze without --confirm-impact');
  assert.strictEqual(nodeStatus(env, t2.runId, 'impact-confirm-t2'), 'READY');
  ok(env.cli('node', 'approve', 'impact-confirm-t2', '--yes', '--by', 'Jane Doe', '--run', t2.runId, '--json'), 'node approve');
  assert.strictEqual(nodeStatus(env, t2.runId, 'impact-confirm-t2'), 'PASSED');
});

test('conditionalSkip keeps a proposal node for T2/T3 and refuses names it cannot apply', () => {
  const { recipeFromAnswers, compileOrThrow } = require('../lib/personal-workflow.js');
  const rootDir = path.join(__dirname, '..');
  // The named node is added by another answer: it used to be looked up before
  // it existed and was silently ignored, or got the always-true iteration > 0.
  const recipe = recipeFromAnswers({ extraApproval: 'yes', conditionalSkip: ['plan-approval'] }, { rootDir });
  const node = recipe.nodes.find((item) => item.id === 'plan-approval');
  assert.deepStrictEqual(node.when, { field: 'run.tier', operator: 'matchesAny', value: ['T2', 'T3'] });
  assert.strictEqual(evaluateCondition(node.when, { tier: { current: 'T1' }, iteration: 1 }), false);
  assert.strictEqual(evaluateCondition(node.when, { tier: { current: 'T2' }, iteration: 1 }), true);
  compileOrThrow(recipe, 'ASSISTED');
  assert.throws(() => recipeFromAnswers({ conditionalSkip: ['no-such-node'] }, { rootDir }), { code: 'CONDITIONAL_SKIP_UNKNOWN_NODE' });
  assert.throws(() => recipeFromAnswers({ conditionalSkip: ['delivery-approval'] }, { rootDir }), { code: 'CONDITIONAL_SKIP_CONFLICT' });
});
