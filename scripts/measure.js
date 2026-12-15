#!/usr/bin/env node
'use strict';

// Usage: node scripts/measure.js [--json]
// Drives three fixture scenarios (T0 docs, T1 small feature, T2 auth) through
// the real CLI in temporary repositories with a sandboxed HOME, the way the
// skill tells an agent to: follow each output's `next`, call `step --json`
// only when there is none, read only the docs a step names. Reports, per
// scenario: parent context characters loaded (skill + references + specs),
// host-specific reads (loop-hosts sections, outside the budget), CLI output
// characters the parent reads, parent tool calls (one model turn
// each), `step` calls, human stops, subagents and child context. Subagent
// outputs are simulated (no model is called); everything else is the real
// gated flow. Issue #35.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { readDoc } = require('../lib/docs.js');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'ai-engineering-loop.js');
const SKILL_DIR = '.claude/skills/ael';
const HUMAN = 'human';
const HOST_SECTIONS = Object.freeze(['Claude Code (and Kiro-backed strict proxies)', 'Asking the human']);

// Pre-#25 baseline (v1.13.0, Claude Code, ASSISTED, one iteration) from the
// Pareto analysis: SKILL.md + command (12,960) + mandatory reads runtime-safety,
// grill-policy, tdd-policy, goal-contract (22,759); ~56 parent orchestration
// calls; every task ran DA and Judge.
const BASELINE = Object.freeze({ parentContextChars: 35719, parentCalls: 56, subagents: 2 });

const SCENARIOS = Object.freeze([
  { id: 'T0-docs', task: 'Fix typo in README', file: 'README.md', before: '# Demo\n\nTeh list helper.\n', after: '# Demo\n\nThe list helper.\n' },
  {
    id: 'T1-feature',
    task: 'Add pagination to the list helper',
    file: 'src/list.js',
    before: 'module.exports = (items) => items.slice(0, 10);\n',
    after: 'module.exports = (items, page = 1) => items.slice((page - 1) * 10, page * 10);\n'
  },
  {
    id: 'T2-auth',
    task: 'Fix auth session token refresh',
    file: 'src/auth/session.js',
    before: 'module.exports = (s) => s.token;\n',
    after: 'module.exports = (s) => (s.expiresAt > Date.now() ? s.token : null);\n'
  }
]);

const CLAIMED = '.ai-engineering-loop/tasks/claimed-vs-reality.md';

function size(file) {
  try {
    return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').length;
  } catch {
    return 0;
  }
}

function docSize(name, section = null) {
  try {
    return readDoc(name, { section }).text.replace(/\r\n/g, '\n').length;
  } catch {
    return 0;
  }
}

// `npx ai-engineering-loop goal freeze --run X --by "<their name>"` -> argv.
function argvOf(command) {
  const text = String(command).replace(/^npx ai-engineering-loop\s+/, '').replace(/<their name>/g, HUMAN);
  return (text.match(/"[^"]*"|\S+/g) || []).map((part) => part.replace(/^"|"$/g, ''));
}

function lastJson(stdout) {
  const text = String(stdout || '').trim();
  try {
    return JSON.parse(text);
  } catch {
    const start = text.search(/^\{/m);
    return start >= 0 ? JSON.parse(text.slice(start)) : {};
  }
}

function measureScenario(scenario) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-measure-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-measure-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_NO_AUTO_UPDATE: '1', AEL_NO_SETUP_HINT: '1' };
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe', encoding: 'utf8' });
  const commitWork = () => {
    git('add', '-A');
    git('-c', 'user.email=m@e.t', '-c', 'user.name=m', 'commit', '-qm', 'work', '--allow-empty');
  };
  const calls = [];
  const read = new Set();
  let parentChars = 0;
  let hostChars = 0;
  let projectChars = 0;
  let cliOutputChars = 0;
  let childChars = 0;
  let subagents = 0;

  const cli = (label, args) => {
    calls.push(`cli:${label}`);
    const result = spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
    cliOutputChars += String(result.stdout || '').length + String(result.stderr || '').length;
    if (result.status !== 0) throw new Error(`${scenario.id} ${label} failed: ${result.stdout}\n${result.stderr}`);
    return lastJson(result.stdout);
  };
  const write = (label, rel, content) => {
    calls.push(`write:${label}`);
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), content);
  };
  // Each doc is read once per Run, as the skill asks ("read the docs a step names").
  const readOnce = (key, chars, host = false) => {
    if (!key || read.has(key)) return;
    read.add(key);
    calls.push(`read:${key}`);
    if (host) hostChars += chars;
    else parentChars += chars;
  };
  const readDocOnce = (name) => readOnce(name, docSize(name));
  // Host-specific reads (spawn mechanics, the ask tool) are reported apart
  // from the skill+spec budget, like the project's own context.
  const readHost = () => {
    for (const section of HOST_SECTIONS) readOnce(`loop-hosts#${section}`, docSize('loop-hosts', section), true);
  };
  const readProject = (rel) => {
    calls.push(`read:${rel}`);
    projectChars += size(path.join(repo, rel));
  };
  const spawn = (agent, extraChars) => {
    readHost();
    calls.push(`spawn:${agent}`);
    subagents += 1;
    childChars += size(path.join(ROOT, `agents/shared/${agent}.body.md`)) + extraChars;
  };

  // Fixture repository (setup is not counted).
  fs.mkdirSync(path.join(repo, path.dirname(scenario.file)), { recursive: true });
  fs.writeFileSync(path.join(repo, scenario.file), scenario.before);
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"demo","scripts":{"test":"node --version"}}\n');
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.email=m@e.t', '-c', 'user.name=m', 'commit', '-qm', 'init');
  spawnSync(process.execPath, [CLI, 'init'], { cwd: repo, env, encoding: 'utf8' });
  // Measure counts context and calls; fail_once (mutation proof) is out of
  // scope here and its fixture commands cannot fail on a revert.
  const vmd = path.join(repo, '.ai-engineering-loop', 'verification.md');
  fs.writeFileSync(vmd, fs.readFileSync(vmd, 'utf8').replace(/- \*\*fail_once\*\*: \S+/, '- **fail_once**: off'));
  git('add', '-A');
  git('-c', 'user.email=m@e.t', '-c', 'user.name=m', 'commit', '-qm', 'ctx', '--allow-empty');

  // The host loads SKILL.md itself (no tool call).
  parentChars += size(path.join(ROOT, SKILL_DIR, 'SKILL.md'));

  // `quick start` is the entry for every task: T0 gets a derived Goal; other
  // tiers get a plain Run and its first step as `next`.
  const start = cli('quick start', ['quick', 'start', scenario.task, '--json']);
  const runId = start.runId;
  const runDir = path.join('.ai-engineering-loop/runs', runId);
  readProject('.ai-engineering-loop/glossary.md');
  readProject('.ai-engineering-loop/workflow.md');
  const state = () => JSON.parse(fs.readFileSync(path.join(repo, runDir, 'state.json'), 'utf8'));
  const tier = () => (state().tier || {}).current;
  const result = () => ({
    id: scenario.id,
    tier: tier(),
    finalState: state().state,
    // Skill + references + specs; comparable to the baseline, which also
    // excluded the project's own living context.
    parentContextChars: parentChars,
    parentTokens: Math.round(parentChars / 4),
    // loop-hosts sections for this host (Claude Code); not in the 50% budget.
    hostContextChars: hostChars,
    projectContextChars: projectChars,
    // What the CLI printed back to the parent; every later turn re-sends it.
    cliOutputChars,
    parentCalls: calls.filter((c) => !c.startsWith('human:')).length,
    stepCalls: calls.filter((c) => c === 'cli:step').length,
    humanStops: calls.filter((c) => c.startsWith('human:')).length,
    subagents,
    childContextChars: childChars,
    calls
  });

  let next = null;
  if (start.quick) {
    // The code edit itself is task work, not orchestration.
    fs.writeFileSync(path.join(repo, scenario.file), scenario.after);
    cli('quick finish', ['quick', 'finish', '--run', runId, '--cmd', 'node --version', '--json']);
    readDocOnce('loop-deliver');
    calls.push('human:approve delivery');
    commitWork();
    next = cli('deliver', ['deliver', '--no-follow-ups', 'none in this test', '--run', runId, '--destination', 'pr', '--summary', scenario.task, '--approve', '--by', HUMAN, '--json']).next;
  } else {
    next = start.next;
    if (tier() === 'T2') {
      readDocOnce('loop-risky');
      readDocOnce('grill-policy');
    }
  }

  const goalDraft = () => {
    const probe = JSON.parse(fs.readFileSync(path.join(repo, runDir, 'probe.json'), 'utf8'));
    return {
      schemaVersion: 1,
      runId,
      objective: scenario.task,
      restatement: { problem: scenario.task, doneWhen: scenario.task, failIf: 'The existing behaviour regresses.', unknowns: 'None.' },
      acceptanceCriteria: [{ id: 'AC-1', statement: scenario.task, evidenceRequired: 'node --version exit 0', failureCases: ['regression in existing behavior'], verify: { command: 'node --version' } }],
      probeAnswers: Object.fromEntries((probe.rows || []).map((row) => [row.id, { kind: 'out_of_scope', reason: 'not touched by this change' }]))
    };
  };

  for (let guard = 0; guard < 40; guard += 1) {
    if (!next) next = cli('step', ['step', '--run', runId, '--json']).step;
    const current = next;
    next = null;
    if (current.kind === 'done') break;
    readDocOnce(current.docs);
    if (current.stage === 'maker' && tier() !== 'T0') readDocOnce('tdd-policy');
    if (current.kind === 'ask_human') {
      readHost();
      calls.push(`human:${current.stage}`);
      const args = argvOf(current.onYes);
      if (current.stage === 'deliver') args.push('--json');
      next = cli(`${args[0]} ${args[1]}`, args).next;
    } else if (current.stage === 'deliver' && current.kind === 'do') {
      // Approval already recorded: commit, then finish delivery.
      commitWork();
      const args = argvOf(current.command).map((part) => ({ '<pr|mr|local>': 'pr', '<one line>': scenario.task, '<reason>': 'none in this test' }[part] || part));
      next = cli('deliver (finish)', args).next;
    } else if (current.stage === 'goal' && current.kind === 'artifact') {
      write('goal draft file', '.ai-engineering-loop/drafts/goal.json', JSON.stringify(goalDraft()));
      next = cli('goal draft', argvOf(current.command)).next;
    } else if (current.stage === 'goal' && current.kind === 'do') {
      spawn('goal-critic', size(path.join(repo, '.ai-engineering-loop/drafts/goal.json')) + size(path.join(repo, runDir, 'probe.json')));
      write('critic output', '.ai-engineering-loop/critic-output.md', '```json\n{"items":[]}\n```\n');
      next = cli('goal critic', argvOf(current.command.replace('<output>', '.ai-engineering-loop/critic-output.md'))).next;
    } else if (current.stage === 'maker') {
      // The code edit itself is task work, not orchestration.
      fs.writeFileSync(path.join(repo, scenario.file), scenario.after);
      next = cli('gate maker --from-git', argvOf(current.command)).next;
    } else if (current.stage === 'review' && (current.kind === 'artifact' || current.kind === 'do')) {
      // An unready claimed-vs-reality step leads straight to the pack.
      if (current.kind === 'artifact') write('claimed-vs-reality.md', CLAIMED, `| AC | Claimed | Reality from command log | Layer |\n|---|---|---|---|\n| AC-1 | done | \`node --version\` exit 0 | L2${tier() === 'T2' ? '; L3 waived: fixture has no runtime' : ''} |\n`);
      if (current.kind === 'artifact') readDocOnce('loop-review');
      const pack = cli('review-pack', argvOf(current.command));
      spawn('devil-advocate', size(path.join(repo, pack.packPath)) + size(path.join(repo, CLAIMED)));
      write('da-output.md', '.ai-engineering-loop/da-output.md', '```json\n{"findings":[]}\n```\n');
      next = cli('review ingest', argvOf(current.then.replace('<id>', 'da-measure').replace('<output>', '.ai-engineering-loop/da-output.md'))).next;
    } else if (current.stage === 'judge' && current.kind === 'do') {
      cli('escalation', ['escalation', '--run', runId, '--json']);
      spawn('judge', ['run-summary.md', 'verification-summary.json', 'findings.json'].reduce((n, f) => n + size(path.join(repo, runDir, f)), 0));
      cli('budget record', ['budget', 'record', '--unavailable', '--run', runId]);
      write('verdict.json', current.artifact, JSON.stringify({ schemaVersion: 1, runId, verdict: 'PASS', reason: 'no open findings', action: 'deliver', modelTier: 'STRONG_MODEL' }));
      if (tier() === 'T2') cli('safety record', ['safety', 'record', '--run', runId, '--fact', 'the change only adds a guarded code path', '--cmd', 'node --version']);
      next = cli('gate judge', argvOf(current.command)).next;
    } else if (current.stage === 'follow-ups') {
      write('follow-ups.json', current.artifact, JSON.stringify({ items: [], reason: 'none in this test' }));
    } else if (current.command) {
      const args = argvOf(current.command);
      if (args[0] === 'verify') args.push('--cmd', 'node --version');
      next = cli(`${args[0]} ${args[1]}`, args).next;
    } else {
      throw new Error(`${scenario.id}: measure has no driver for step ${JSON.stringify(current)}`);
    }
  }
  return result();
}

function pct(after, before) {
  return `${Math.round(((after - before) / before) * 100)}%`;
}

function measureAll() {
  return { baseline: BASELINE, results: SCENARIOS.map(measureScenario) };
}

function main() {
  const report = measureAll();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log('| Scenario | Tier | Final state | Skill+spec chars (~tokens) | Host chars | CLI output chars | Project ctx chars | Parent calls | step calls | Human stops | Subagents | Child chars |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of report.results) {
    console.log(`| ${r.id} | ${r.tier} | ${r.finalState} | ${r.parentContextChars} (~${r.parentTokens}) | ${r.hostContextChars} | ${r.cliOutputChars} | ${r.projectContextChars} | ${r.parentCalls} | ${r.stepCalls} | ${r.humanStops} | ${r.subagents} | ${r.childContextChars} |`);
  }
  const t1 = report.results.find((r) => r.id === 'T1-feature');
  console.log(`\nT1 vs pre-#25 baseline: skill+spec context ${BASELINE.parentContextChars} -> ${t1.parentContextChars} chars (${pct(t1.parentContextChars, BASELINE.parentContextChars)}), parent calls ${BASELINE.parentCalls} -> ${t1.parentCalls} (${pct(t1.parentCalls, BASELINE.parentCalls)}), subagents ${BASELINE.subagents} -> ${t1.subagents}.`);
}

if (require.main === module) main();

module.exports = { BASELINE, SCENARIOS, measureScenario, measureAll };
