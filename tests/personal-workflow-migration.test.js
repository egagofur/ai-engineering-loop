'use strict';

// Before 4.4.1 `workflow suggest` and `conditionalSkip` wrote
// `when: run.iteration > 0`, which is always true. An installed personal
// recipe carrying it is migrated to `run.tier matchesAny [T2, T3]` on read.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { readPersonalRecipe, recipeFromAnswers } = require('../lib/personal-workflow.js');
const { personalRecipePath, personalHistoryDir, writeUserConfig } = require('../lib/user-state.js');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'ai-engineering-loop.js');
const LEGACY = { field: 'run.iteration', operator: 'greaterThan', value: 0 };
const TIER = { field: 'run.tier', operator: 'matchesAny', value: ['T2', 'T3'] };

// A personal recipe as 4.4.0 installed it after `workflow accept` of the
// impact-confirm-t2 proposal.
function installLegacyRecipe(home) {
  const recipe = recipeFromAnswers({}, { rootDir: ROOT });
  recipe.version = 2;
  recipe.nodes.push({ id: 'impact-confirm-t2', type: 'approval', when: { ...LEGACY }, message: 'Confirm the impact map; T1 runs in history were unchanged, so prompt mainly at T2.' });
  recipe.edges = recipe.edges.filter((edge) => !(edge.from === 'goal' && edge.to === 'maker'));
  recipe.edges.push({ id: 'goal-impact', from: 'goal', to: 'impact-confirm-t2' }, { id: 'impact-maker', from: 'impact-confirm-t2', to: 'maker' });
  const file = personalRecipePath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(recipe, null, 2)}\n`);
  writeUserConfig({ defaultRecipe: 'personal', defaultRecipeAcceptedBy: 'tester', defaultRecipeAcceptedAt: new Date().toISOString() }, home);
  return recipe;
}

test('an installed recipe with the always-true iteration condition is migrated once, with the old version kept', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-migrate-home-'));
  const env = { AEL_HOME: home };
  const legacy = installLegacyRecipe(home);

  const migrated = readPersonalRecipe(home, env);
  const node = migrated.nodes.find((item) => item.id === 'impact-confirm-t2');
  assert.deepStrictEqual(node.when, TIER);
  assert.match(node.message, /only at T2 and T3/);
  assert.strictEqual(migrated.version, 3);

  const onDisk = JSON.parse(fs.readFileSync(personalRecipePath(home), 'utf8'));
  assert.deepStrictEqual(onDisk.nodes.find((item) => item.id === 'impact-confirm-t2').when, TIER);
  const backup = JSON.parse(fs.readFileSync(path.join(personalHistoryDir(home), '2.json'), 'utf8'));
  assert.deepStrictEqual(backup, legacy, 'the version before the migration is kept unchanged');

  const again = readPersonalRecipe(home, env);
  assert.strictEqual(again.version, 3, 'a migrated recipe is not migrated again');
  assert.deepStrictEqual(fs.readdirSync(personalHistoryDir(home)), ['2.json']);
});

test('a recipe without the legacy condition is read unchanged and nothing is written', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-migrate-home-'));
  const recipe = recipeFromAnswers({ extraApproval: 'yes', conditionalSkip: ['plan-approval'] }, { rootDir: ROOT });
  recipe.version = 4;
  const file = personalRecipePath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(recipe));
  const before = fs.readFileSync(file, 'utf8');
  assert.deepStrictEqual(readPersonalRecipe(home, { AEL_HOME: home }), recipe);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  assert.strictEqual(fs.existsSync(personalHistoryDir(home)), false);
});

test('E2E: with a 4.4.0 personal recipe, a T1 Run skips impact-confirm-t2 instead of asking it', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-migrate-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-migrate-'));
  installLegacyRecipe(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_GOAL_FREEZE_OK: '1' };
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe', encoding: 'utf8' });
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  const ok = (result, label) => {
    assert.strictEqual(result.status, 0, `${label}: ${result.stdout}\n${result.stderr}`);
    return JSON.parse(result.stdout.slice(result.stdout.indexOf('{')));
  };
  git('init', '-q');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'articles.js'), 'function listArticles() {}\nmodule.exports = { listArticles };\n');
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"demo","scripts":{"test":"node --version"}}\n');
  git('add', '.');
  git('-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'init');
  assert.strictEqual(cli('init').status, 0);
  git('add', '-A');
  git('-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'ctx', '--allow-empty');

  const run = ok(cli('run', '--json', 'Show the article count on the article list'), 'run');
  assert.strictEqual(run.recipe, 'personal');
  assert.strictEqual(run.tier, 'T1', JSON.stringify(run.tierReasons));
  const probe = ok(cli('goal', 'probe', '--run', run.runId, '--json'), 'probe');
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'goal-draft.json'), JSON.stringify({
    schemaVersion: 1,
    runId: run.runId,
    objective: 'Show the article count on the article list',
    restatement: { problem: 'p', doneWhen: 'd', failIf: 'f', unknowns: 'None.' },
    acceptanceCriteria: [{ id: 'AC-1', statement: 'the article list shows the article count', evidenceRequired: 'node --version exit 0', failureCases: ['the count is missing'], verify: { command: 'node --version' } }],
    probeAnswers: Object.fromEntries(probe.probe.rows.map((row) => [row.id, { kind: 'out_of_scope', reason: 'test' }]))
  }));
  ok(cli('goal', 'draft', '--json', '--run', run.runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', '0'), 'draft');
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'critic.json'), '{"items":[]}');
  ok(cli('goal', 'critic', '--run', run.runId, '--file', '.ai-engineering-loop/critic.json', '--unavailable', '--json'), 'critic');
  const freeze = ok(cli('goal', 'freeze', '--json', '--latest', '--run', run.runId, '--by', 'Jane Doe'), 'freeze');
  const status = ok(cli('node', 'status', '--run', run.runId, '--json'), 'node status');
  const nodes = status.state?.nodes || status.nodes;
  const node = Array.isArray(nodes) ? nodes.find((item) => item.id === 'impact-confirm-t2') : nodes['impact-confirm-t2'];
  assert.strictEqual(node.status, 'SKIPPED');
  assert.notStrictEqual(freeze.next.stage, 'approval');
});
