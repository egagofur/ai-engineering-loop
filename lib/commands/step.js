'use strict';

// R-02: `ael step [--run <id>] [--json]` prints the one next action.

const { argValue, stageJsonError } = require('../cli/io.js');

function run({ cwd = process.cwd(), argv = process.argv } = {}) {
  const json = argv.includes('--json');
  try {
    const { getCurrentRun, loadRun } = require('../run-state.js');
    const runId = argValue('--run', argv);
    const target = runId ? loadRun(cwd, runId) : getCurrentRun(cwd);
    if (!target) {
      throw Object.assign(new Error('No current Run.'), {
        code: 'NO_RUN',
        why: 'step reads the next action from a Run.',
        fix: 'npx ai-engineering-loop run --json "<task>"'
      });
    }
    const result = require('../step.js').nextStep(cwd, loadRun(cwd, target.runId));
    if (json) {
      console.log(JSON.stringify({ ok: true, ...result }));
      return;
    }
    const { step } = result;
    const visible = result.visible?.state ? result.visible.state.replace(/_/g, ' ') : null;
    console.log(`Run ${result.runId} (${result.state}${result.tier ? `, ${result.tier}` : ''}${visible ? `; ${visible}` : ''}): ${step.kind} - ${step.text}`);
    if (step.fix) console.log(`Fix: ${step.fix}`);
    if (step.artifact) console.log(`Artifact: ${step.artifact}`);
    if (step.command) console.log(`Run: ${step.command}`);
    if (step.then) console.log(`Then: ${step.then}`);
    if (step.question) console.log(`Ask: ${step.question} [${step.buttons.join(' / ')}] -> on yes: ${step.onYes}`);
    if (step.docs) console.log(`Docs: npx ai-engineering-loop docs ${step.docs}`);
    for (const skill of result.skills || []) console.log(`Skill: ${skill.show} (${skill.reasons.join('; ')})`);
  } catch (err) {
    stageJsonError(err, json, err.code || 'STEP_FAILED');
  }
}

module.exports = { run };
