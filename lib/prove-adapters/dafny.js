'use strict';

// Dafny adapter: `dafny verify --filter-symbol=<property>.` once per frozen
// property (a lemma, method or function whose contract is the property), with
// --warn-contradictory-assumptions so a proof that rests on impossible
// hypotheses is reported as vacuous instead of passing.

const fs = require('fs');
const path = require('path');
const common = require('./common.js');

const KEYWORDS = ['lemma', 'method', 'function', 'predicate', 'constructor'];

// "Dafny program verifier finished with 2 verified, 1 error"
function summaryOf(output) {
  const match = output.match(/Dafny program verifier finished with (\d+) verified, (\d+) errors?/);
  return match ? { verified: Number(match[1]), errors: Number(match[2]) } : null;
}

const contradictions = (output) => (output.match(/^.*proved using contradictory assumptions.*$/gm) || []).map((line) => line.trim().slice(0, 200));
const errorLines = (output) => (output.match(/^\S+\(\d+,\d+\): Error: .*$/gm) || []).map((line) => line.trim().slice(0, 200));

function dafnyTool(options, env) {
  return common.toolCommand(options.dafny || env.AEL_DAFNY, 'dafny');
}

function solverArgs(options, env) {
  const solver = options.solverPath || env.AEL_DAFNY_SOLVER;
  return solver ? ['--solver-path', solver] : [];
}

// Verify one symbol of one file; `extra` holds the include files.
function verifySymbol(tool, file, name, { cwd, timeoutMs, env, solver, extra = [] }) {
  return common.runTool(tool, ['verify', '--allow-warnings', '--warn-contradictory-assumptions', ...solver, `--filter-symbol=${name}.`, file, ...extra], { cwd, timeoutMs, env });
}

function checkProperties(tool, file, properties, context) {
  const results = [];
  const problems = [];
  const vacuous = [];
  let unavailable = null;
  for (const name of properties) {
    const call = verifySymbol(tool, file, name, context);
    if (call.unavailable) {
      unavailable = call.error;
      results.push({ name, status: 'unavailable' });
      continue;
    }
    if (/Z3 is not found/.test(call.output)) {
      unavailable = 'z3 not found';
      results.push({ name, status: 'unavailable' });
      continue;
    }
    const summary = call.timedOut ? null : summaryOf(call.output);
    if (!summary) {
      results.push({ name, status: 'not_checked' });
      problems.push(`${name}: ${call.timedOut ? 'timed out' : common.lastLines(call.output, 3)}`);
      continue;
    }
    if (summary.errors > 0) {
      results.push({ name, status: 'fail', counterexample: { label: 'reachable', steps: errorLines(call.output) } });
      continue;
    }
    if (summary.verified === 0) {
      results.push({ name, status: 'not_checked' });
      problems.push(`${name}: no symbol named ${name} was verified`);
      continue;
    }
    results.push({ name, status: 'pass' });
    if (contradictions(call.output).length) vacuous.push(name);
  }
  return { results, problems, vacuous, unavailable };
}

function run(options) {
  const { model, properties, base, cwd = process.cwd(), timeoutMs, env = process.env } = options;
  const tool = dafnyTool(options, env);
  const solver = solverArgs(options, env);
  const text = fs.readFileSync(path.join(cwd, model), 'utf8');
  const header = common.parseHeader(text);
  const context = { cwd, timeoutMs, env, solver };
  const { results, problems, vacuous, unavailable } = checkProperties(tool, model, properties, context);
  const checks = {};
  checks.checker = unavailable
    ? { status: 'unavailable', reason: `dafny could not run (${unavailable}); install Dafny 4 and Z3` }
    : problems.length ? { status: 'fail', reason: problems.join('; ').slice(0, 400) } : { status: 'pass', reason: 'dafny verify ran on every property' };
  checks.vacuity = unavailable
    ? { status: 'unavailable', reason: 'dafny could not run' }
    : vacuous.length ? { status: 'fail', reason: `proved using contradictory assumptions: ${vacuous.join(', ')}` } : { status: 'pass', reason: 'no property is proved from contradictory assumptions' };
  checks.mutations = unavailable ? { status: 'unavailable', reason: 'dafny could not run' } : common.mutationsCheck({
    model,
    cwd,
    kill: (sandbox) => killedBy(tool, model, properties, { ...context, cwd: sandbox })
  });
  checks.sync = common.syncCheck(header, { cwd });
  checks.baseline = common.baselineCheck({ model, properties, base, cwd, definitionOf: (source, name) => common.declarationBlock(source, name, KEYWORDS) });
  checks.replay = { status: 'not_required', reason: 'bug-fix replay is not part of the Dafny adapter; past bugs belong in the .mutations.json file' };
  checks.contract = { status: 'not_required', reason: 'caller examples are checked by the verification commands, not by the model' };
  checks.trace = common.traceCheck(options.traceCmd, { cwd, timeoutMs });
  const value = { schemaVersion: 1, engine: 'dafny', properties: results, checks, approximations: common.approximationsOf(header), bounds: [] };
  value.status = common.overallStatus(results, checks, properties);
  return value;
}

// A mutant is killed when any frozen property no longer verifies.
function killedBy(tool, file, properties, context, extra = []) {
  for (const name of properties) {
    const call = verifySymbol(tool, file, name, { ...context, extra });
    const summary = summaryOf(call.output);
    if (!summary) return `the mutant did not check (${common.lastLines(call.output, 2)})`;
    if (summary.errors > 0) return true;
  }
  return false;
}

module.exports = { run, checkProperties, killedBy, summaryOf, contradictions, KEYWORDS };
