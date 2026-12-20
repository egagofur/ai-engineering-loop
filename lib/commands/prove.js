'use strict';

// Prove stage: `ael prove plan|run|status [--run <id>] [--target <model>]
// [--timeout-ms <n>] [--check] [--json]`. Only `run` writes, and only
// RUN_DIR/prove.json, from the adapter's JSON plus ael's own checks.

const { argValue, log, parsePositiveIntegerArg, stageJsonError } = require('../cli/io.js');

function resolve(cwd, argv) {
  const { getCurrentRun, loadRun } = require('../run-state.js');
  const runId = argValue('--run', argv) || getCurrentRun(cwd)?.runId;
  if (!runId) {
    throw Object.assign(new Error('No Run given.'), { code: 'NO_RUN', why: 'Prove results are bound to one Run\'s gated diff.', fix: 'ael prove status --run <id>' });
  }
  const run = loadRun(cwd, runId);
  let goal = null;
  try {
    goal = require('../claimed-vs-reality.js').loadFrozenGoal(cwd, run);
  } catch {
    goal = null;
  }
  if (!goal) {
    throw Object.assign(new Error(`Run ${runId} has no frozen Goal`), { code: 'GOAL_NOT_FROZEN', why: 'The properties to prove are frozen with the Goal.', fix: `Freeze the Goal first: \`ael goal freeze --run ${runId} --by "<name>"\`.` });
  }
  return { run, goal };
}

function printSummary(summary, { verbose }) {
  if (!summary.targets.length) {
    log.info('No formal targets: no AC binds verify.formal and no touched proof row is formal.');
  }
  if (!summary.configured) log.warn('No `prove` command in .ai-engineering-loop/verification.md; ael ships no formal tool.');
  for (const target of summary.targets) {
    const say = target.status === 'complete' ? log.success : target.status === 'not_run' ? log.info : log.warn;
    say(`${target.status.padEnd(11)} ${target.model} (${target.engine}) ${target.properties.join(', ')}${target.acs.length ? `  [${target.acs.join(', ')}]` : '  [earlier proof]'}`);
    if (verbose && target.command) console.log(`            ${target.command}`);
    for (const problem of target.problems) console.log(`            ${problem.code} ${problem.detail}`);
    for (const example of target.counterexamples) console.log(`            counterexample (${example.label}) ${example.property}: ${example.steps.join(' -> ')}`);
    for (const entry of target.approximations) console.log(`            approximation ${entry.class} ${entry.declaration} at ${entry.location}${entry.reason ? `: ${entry.reason}` : ''}`);
    for (const bound of target.bounds) console.log(`            bound: ${bound}`);
  }
  if (summary.unaudited.length) {
    log.warn(`LF unaudited: ${summary.unaudited.join(', ')} rel${summary.unaudited.length === 1 ? 'ies' : 'y'} on the formal key or layer LF, so only a checker exit code proves ${summary.unaudited.length === 1 ? 'it' : 'them'}. Bind verify.formal to audit the model.`);
  }
}

// `ael prove adapter <engine> <model> ...`: stdout carries only the result
// object, so ael (or anything else) can read it as a prove adapter.
function runBuiltInAdapter(cwd, argv) {
  const { runAdapter } = require('../prove-adapters/index.js');
  const { EXIT_USAGE } = require('../prove-adapters/common.js');
  try {
    const { value, exitCode } = runAdapter(argv.slice(4), { cwd });
    process.stdout.write(`${JSON.stringify(value)}\n`);
    process.exitCode = exitCode;
  } catch (error) {
    if (error.code !== 'ADAPTER_USAGE') throw error;
    console.error(`ael prove adapter: ${error.message}`);
    console.error('Usage: ael prove adapter <quint|dafny|lemmascript> <model> --properties <a,b> [--reach <r>] [--base <rev>] [--trace-cmd "<cmd>"] [--timeout-ms <n>]');
    process.exitCode = EXIT_USAGE;
  }
}

function run({ cwd = process.cwd(), argv = process.argv } = {}) {
  const json = argv.includes('--json');
  const sub = argv[3] && !argv[3].startsWith('-') ? argv[3] : 'status';
  const prove = require('../prove.js');
  if (sub === 'adapter') return runBuiltInAdapter(cwd, argv);
  try {
    if (sub === 'plan' || sub === 'status') {
      const { run: target, goal } = resolve(cwd, argv);
      const summary = prove.proveSummary(cwd, target, goal);
      const open = summary.targets.filter((item) => item.status !== 'complete');
      const ok = sub === 'plan' || !open.length;
      if (json) console.log(JSON.stringify({ ok, ...summary }));
      else {
        printSummary(summary, { verbose: sub === 'plan' });
        if (sub === 'plan' && summary.targets.length) console.log(`Next: ael prove run --run ${target.runId}`);
        if (sub === 'status' && open.length) console.log(`FIX: ael prove run --run ${target.runId}${open.length === 1 ? ` --target ${open[0].model}` : ''}`);
      }
      if (sub === 'status' && argv.includes('--check') && open.length) process.exitCode = 1;
      return;
    }
    if (sub === 'run') {
      const { run: target, goal } = resolve(cwd, argv);
      const timeout = argValue('--timeout-ms', argv);
      const value = prove.runProve(cwd, target, goal, {
        only: argValue('--target', argv),
        ...(timeout ? { timeoutMs: parsePositiveIntegerArg('--timeout-ms', timeout) } : {}),
        onProgress: json ? () => {} : (line) => console.error(`[prove] ${line}`)
      });
      const open = value.targets.filter((item) => item.status !== 'complete');
      if (json) {
        console.log(JSON.stringify({ ok: !open.length, runId: target.runId, path: `.ai-engineering-loop/runs/${target.runId}/${prove.PROVE_FILE}`, targets: value.targets.map((item) => ({ model: item.model, engine: item.engine, status: item.status, problems: item.problems })) }));
      } else {
        printSummary(prove.proveSummary(cwd, target, goal), { verbose: false });
        if (open.length) console.log(`FIX: fix the listed problem(s), then \`ael prove run --run ${target.runId}\`. A missing tool is reported as unavailable, never as a pass.`);
      }
      if (open.length) process.exitCode = 1;
      return;
    }
    throw Object.assign(new Error(`Unknown prove subcommand: ${sub}`), { code: 'INVALID_USAGE', why: 'prove has three subcommands.', fix: 'ael prove plan | ael prove run [--target <model>] | ael prove status [--check]' });
  } catch (err) {
    stageJsonError(err, json, err.code || 'PROVE_FAILED');
  }
}

module.exports = { run };
