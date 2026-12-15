'use strict';

// G-04 goal critic and G-05 model profile.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { computeStep } = require('../lib/step.js');
const { parseModelProfile, parseEffortHints } = require('../lib/model-profile.js');
const { workflowMarkdown, parseWorkflowMarkdown } = require('../lib/generate-workflow.js');
const { applyHostSync } = require('../lib/sync-hosts.js');

const ROOT = path.join(__dirname, '..');
const run = (tier) => ({ runId: 'R1', state: 'STARTED', mode: 'ASSISTED', tier: { current: tier } });

test('goal critic runs before the freeze question when needed, then the freeze lists its items', () => {
  const drafted = { probed: true, goalDrafted: true, goalRevision: 2, criticNeeded: true, criticDone: false };
  const spawn = computeStep(run('T2'), drafted);
  assert.strictEqual(spawn.kind, 'do');
  assert.match(spawn.text, /goal-critic/);
  // `goal critic` binds the revision and records usage in one call.
  assert.match(spawn.command, /goal critic --run R1 --file <output> --unavailable --json/);
  const ask = computeStep(run('T2'), { ...drafted, criticDone: true, criticItems: 3 });
  assert.strictEqual(ask.kind, 'ask_human');
  assert.match(ask.text, /goal-critic's 3 item/);
  assert.strictEqual(computeStep(run('T1'), { ...drafted, criticNeeded: false }).kind, 'ask_human');
});

test('model_profile parses with guided as default; effort hints accept known values only', () => {
  assert.strictEqual(parseModelProfile(''), 'guided');
  assert.strictEqual(parseModelProfile('- **model_profile**: lean'), 'lean');
  assert.strictEqual(parseModelProfile('- **model_profile**: turbo'), 'guided');
  assert.deepStrictEqual(parseEffortHints('- **effort_goal**: high\n- **effort_review**: none\n- **effort_maker**: wild'), { effort_goal: 'high' });
  const md = workflowMarkdown();
  assert.match(md, /\*\*model_profile\*\*: guided/);
  assert.match(md, /\*\*effort_goal\*\*: none/);
  const parsed = parseWorkflowMarkdown(md.replace('**model_profile**: guided', '**model_profile**: lean').replace('**effort_goal**: none', '**effort_goal**: high'));
  assert.strictEqual(parsed.modelProfile, 'lean');
  assert.deepStrictEqual(parsed.effortHints, { effort_goal: 'high' });
});

test('lean halves the probe rows; step carries the effort hint for its stage', () => {
  const { nextStep } = require('../lib/step.js');
  const { createRun, newRunId } = require('../lib/run-state.js');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-profile-'));
  fs.mkdirSync(path.join(repo, '.ai-engineering-loop'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'workflow.md'), '- **model_profile**: lean\n- **effort_goal**: high\n');
  const created = createRun(repo, { runId: newRunId(), task: 'Add export', mode: 'ASSISTED' });
  const result = nextStep(repo, { ...created, tier: { current: 'T1' } });
  assert.strictEqual(result.step.stage, 'goal');
  assert.strictEqual(result.step.effort, 'high');
  const { buildProbe, ROW_CAPS } = require('../lib/goal-probe.js');
  assert.ok(buildProbe(repo, { ...created, tier: { current: 'T2' } }).rows.length <= Math.ceil(ROW_CAPS.T2 / 2));
});

test('goal-critic body is identical on Claude Code and Grok, and sync installs it with the reviewers', () => {
  // Windows checkouts may turn LF into CRLF; compare normalized text.
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n');
  const body = read('agents/shared/goal-critic.body.md').trim();
  for (const rel of ['.claude/agents/goal-critic.md', '.grok/agents/goal-critic.md']) {
    const text = read(rel);
    assert.match(text, /^---\nname: goal-critic\n/);
    assert.strictEqual(text.split(/\n---\n/).slice(1).join('\n---\n').trim(), body, rel);
  }
  assert.match(body, /at most 6 tool calls/);
  assert.match(body, /at most 5 items/);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-critic-'));
  fs.mkdirSync(path.join(home, '.claude'));
  applyHostSync({ packageRoot: ROOT, home });
  assert.ok(fs.existsSync(path.join(home, '.claude/agents/goal-critic.md')));
});
