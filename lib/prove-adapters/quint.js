'use strict';

// Quint adapter: `quint verify --backend=tlc`, so every reachable state of
// the model is checked (TLC), not a sample. Invariants are `val`/`def`
// properties; a `temporal` property is passed with --temporal. Reach states
// are checked with --observation: each must be reached, or the invariants may
// hold only because nothing happens (vacuity).

const fs = require('fs');
const path = require('path');
const common = require('./common.js');

const KEYWORDS = ['val', 'def', 'temporal'];

function propertyKind(text, name) {
  const block = common.declarationBlock(text, name, KEYWORDS);
  if (block == null) return null;
  return /^\s*(?:pure\s+)?temporal\b/.test(block) ? 'temporal' : 'invariant';
}

// The verdict line quint prints last, e.g. "[ok] No violation found (754ms)."
function verdictOf(output) {
  if (/\[ok\] No violation found/.test(output)) return 'ok';
  if (/\[violation\] Found an issue/.test(output)) return 'violation';
  if (/\[observed\] Observed/.test(output)) return 'observed';
  if (/\[not observed\]/.test(output)) return 'not_observed';
  return 'error';
}

// TLC's trace, one step per state, e.g. "State 2: <step line 14 ...> x = 1".
function traceSteps(output) {
  const steps = [];
  const lines = output.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(/^State (\d+): <(.+?)>/);
    if (!match) continue;
    const values = [];
    for (let next = index + 1; next < lines.length && lines[next].trim() && !/^State \d+:/.test(lines[next]); next += 1) {
      values.push(lines[next].trim());
    }
    steps.push(`${match[2].replace(/ line \d+, col \d+ to line \d+, col \d+ of module \S+/, '')}: ${values.join(', ')}`.slice(0, 200));
  }
  return steps.slice(0, 20);
}

// Quint runs Apalache and TLC on the JVM. A Java that is too old (Apalache
// 0.62 needs Java 21: class file version 65) or missing is a tool that is
// unavailable, not a property that failed.
function javaProblem(output) {
  const old = output.match(/UnsupportedClassVersionError[\s\S]*?class file version (\d+)(?:\.\d+)?[\s\S]*?up to (\d+)/);
  if (old) {
    const needs = Number(old[1]) - 44;
    const has = Number(old[2]) - 44;
    return `Java ${has} is too old: Quint's Apalache needs Java ${needs} or newer; point JAVA_HOME and PATH at a JDK ${needs}`;
  }
  if (/UnsupportedClassVersionError/.test(output)) return 'the Java on PATH is too old for Quint\'s Apalache (needs Java 21 or newer)';
  if (/Unable to locate a Java Runtime|java: (?:command )?not found|JAVA_HOME is (?:set to an invalid directory|not set)|No Java runtime present/i.test(output)) {
    return 'Java was not found; Quint needs Java 21 or newer on PATH (or JAVA_HOME)';
  }
  return null;
}

const distinctStates = (output) => Number((output.match(/(\d+) distinct states found/) || [])[1] || 0);

// Quint writes _apalache-out/ into its working folder, so every call runs in a
// temporary copy of the model's folder and the repository stays untouched.
function run(options) {
  const work = common.copyTargetFolder(options.cwd || process.cwd(), [options.model]);
  try {
    return check({ ...options, work });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function check(options) {
  const { work, model, properties, reach, base, cwd = process.cwd(), timeoutMs, env = process.env } = options;
  const tool = common.toolCommand(options.quint || env.AEL_QUINT, 'quint');
  const text = fs.readFileSync(path.join(cwd, model), 'utf8');
  const header = common.parseHeader(text);
  const verify = (file, args) => common.runTool(tool, ['verify', '--backend=tlc', ...args, file], { cwd: work, timeoutMs, env });

  const results = [];
  const checkerProblems = [];
  let unavailable = null;
  let states = 0;
  for (const name of properties) {
    const kind = propertyKind(text, name);
    if (!kind) {
      results.push({ name, status: 'not_checked' });
      checkerProblems.push(`${name}: no val, def or temporal ${name} in ${model}`);
      continue;
    }
    const call = verify(model, [kind === 'temporal' ? `--temporal=${name}` : `--invariant=${name}`]);
    const java = call.unavailable ? null : javaProblem(call.output);
    if (call.unavailable || java) {
      unavailable = java || `quint could not start (${call.error}); install @informalsystems/quint and Java 21 or newer`;
      results.push({ name, status: 'unavailable' });
      continue;
    }
    const verdict = call.timedOut ? 'timeout' : verdictOf(call.output);
    states = Math.max(states, distinctStates(call.output));
    if (verdict === 'ok') results.push({ name, status: 'pass' });
    else if (verdict === 'violation') results.push({ name, status: 'fail', counterexample: { label: 'reachable', steps: traceSteps(call.output) } });
    else {
      results.push({ name, status: 'not_checked' });
      checkerProblems.push(`${name}: ${verdict === 'timeout' ? 'timed out' : common.lastLines(call.output, 3)}`);
    }
  }

  const checks = {};
  checks.checker = unavailable
    ? { status: 'unavailable', reason: unavailable }
    : checkerProblems.length ? { status: 'fail', reason: checkerProblems.join('; ').slice(0, 400) } : { status: 'pass', reason: 'quint verify --backend=tlc ran on every property' };

  if (unavailable) checks.vacuity = { status: 'unavailable', reason: unavailable };
  else if (!reach.length) checks.vacuity = { status: 'fail', reason: 'no reach states: name boundary states in verify.formal.reach so the invariants cannot hold only because nothing happens' };
  else {
    const missed = [];
    for (const name of reach) {
      const call = verify(model, [`--observation=${name}`]);
      const verdict = call.timedOut ? 'timeout' : verdictOf(call.output);
      if (verdict !== 'observed') missed.push(`${name} (${verdict === 'not_observed' ? 'not reached' : verdict === 'timeout' ? 'timed out' : common.lastLines(call.output, 2)})`);
    }
    checks.vacuity = missed.length ? { status: 'fail', reason: `reach state(s) not reached: ${missed.join(', ')}` } : { status: 'pass', reason: `reached: ${reach.join(', ')}` };
  }

  const invariants = properties.filter((name) => propertyKind(text, name) === 'invariant');
  const temporals = properties.filter((name) => propertyKind(text, name) === 'temporal');
  checks.mutations = unavailable ? { status: 'unavailable', reason: unavailable } : common.mutationsCheck({
    model,
    cwd,
    kill: (sandbox) => {
      const args = [];
      if (invariants.length) args.push(`--invariant=${invariants.join(',')}`);
      if (temporals.length) args.push(`--temporal=${temporals.join(',')}`);
      const call = common.runTool(tool, ['verify', '--backend=tlc', ...args, model], { cwd: sandbox, timeoutMs, env });
      const verdict = verdictOf(call.output);
      if (verdict === 'violation') return true;
      if (verdict === 'ok') return false;
      return `the mutant did not check (${common.lastLines(call.output, 2)})`;
    }
  });
  checks.sync = common.syncCheck(header, { cwd });
  checks.baseline = common.baselineCheck({ model, properties, base, cwd, definitionOf: (source, name) => common.declarationBlock(source, name, KEYWORDS) });
  checks.replay = { status: 'not_required', reason: 'bug-fix replay is not part of the Quint adapter; past bugs belong in the .mutations.json file' };
  checks.contract = { status: 'not_required', reason: 'caller examples are checked by the verification commands, not by the model' };
  checks.trace = common.traceCheck(options.traceCmd, { cwd, timeoutMs });

  const value = {
    schemaVersion: 1,
    engine: 'quint',
    properties: results,
    checks,
    approximations: common.approximationsOf(header),
    bounds: states ? [`TLC explored every reachable state of the model (${states} distinct)`] : []
  };
  value.status = common.overallStatus(results, checks, properties);
  return value;
}

module.exports = { run, propertyKind, verdictOf, traceSteps, javaProblem };
