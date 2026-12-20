'use strict';

// LemmaScript adapter (Dafny backend). The target is the TypeScript file with
// `//@` annotations; LemmaScript translates it to `<file>.dfy` and Dafny proves
// it. The code itself is verified, so no Approximations ledger is needed, but
// the translator is trusted: `lsc check` must confirm that the .dfy still
// matches the TypeScript (only proof additions allowed), which is the sync
// check here. Properties are Dafny symbols, e.g. `abs_ensures`.

const fs = require('fs');
const path = require('path');
const common = require('./common.js');
const dafny = require('./dafny.js');

const dfyOf = (model) => model.replace(/\.[cm]?[jt]sx?$/, '') + '.dfy';

// lsc runs `dafny` itself: put the configured dafny and solver on its PATH.
function toolEnv(options, env) {
  const extra = [options.dafny || env.AEL_DAFNY, options.solverPath || env.AEL_DAFNY_SOLVER]
    .filter((value) => value && /[\\/]/.test(value) && !/\s/.test(value))
    .map((value) => path.dirname(value));
  if (!extra.length) return env;
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') || 'PATH';
  return { ...env, [key]: [...extra, env[key] || ''].join(path.delimiter) };
}

// lsc writes .dfy.gen (and merge files) next to the source, so it runs in a
// temporary copy of the folder, with the project's lemmascript.json.
function sandboxFor(cwd, files) {
  const sandbox = common.copyTargetFolder(cwd, files);
  if (fs.existsSync(path.join(cwd, 'lemmascript.json'))) fs.copyFileSync(path.join(cwd, 'lemmascript.json'), path.join(sandbox, 'lemmascript.json'));
  return sandbox;
}

const annotations = (source) => String(source).split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith('//@')).map((line) => line.replace(/\s+/g, ' '));

// baseline: an annotation the TypeScript had at the base revision must still be
// there; added annotations only strengthen the contract.
function annotationBaseline({ model, base, cwd }) {
  if (!base) return { status: 'not_required', reason: 'no base revision given ({base} is empty)' };
  const before = common.git(['show', `${base}:${model.split(path.sep).join('/')}`], cwd);
  if (!before.ok) return { status: 'not_required', reason: `the file is new since ${base.slice(0, 12)}` };
  const now = new Set(annotations(fs.readFileSync(path.join(cwd, model), 'utf8')));
  const removed = annotations(before.stdout).filter((line) => !now.has(line));
  if (removed.length) return { status: 'fail', reason: `annotation(s) removed or changed since ${base.slice(0, 12)}: ${removed.join(' ; ').slice(0, 300)}` };
  return { status: 'pass', reason: `every //@ annotation from ${base.slice(0, 12)} is still there` };
}

function run(options) {
  const { model, properties, base, cwd = process.cwd(), timeoutMs, env = process.env } = options;
  const lsc = common.toolCommand(options.lsc || env.AEL_LSC, 'lsc');
  const lscEnv = toolEnv(options, env);
  const dfy = dfyOf(model);
  const tool = common.toolCommand(options.dafny || env.AEL_DAFNY, 'dafny');
  const solver = options.solverPath || env.AEL_DAFNY_SOLVER ? ['--solver-path', options.solverPath || env.AEL_DAFNY_SOLVER] : [];
  const checks = {};

  // sync: the .dfy must still be the translation of this TypeScript.
  const gen = `${dfy}.gen`;
  const files = [model, dfy, ...(fs.existsSync(path.join(cwd, gen)) ? [gen] : [])];
  let lscUnavailable = null;
  if (!fs.existsSync(path.join(cwd, dfy))) {
    checks.sync = { status: 'fail', reason: `${dfy} does not exist; run \`lsc gen --backend=dafny ${model}\`` };
  } else {
    const sandbox = sandboxFor(cwd, files);
    let call;
    try {
      call = common.runTool(lsc, ['check', '--backend=dafny', model], { cwd: sandbox, timeoutMs, env: lscEnv });
    } finally {
      fs.rmSync(sandbox, { recursive: true, force: true });
    }
    if (call.unavailable) {
      lscUnavailable = call.error;
      checks.sync = { status: 'unavailable', reason: `lsc could not start (${call.error}); install lemmascript` };
    } else if (/not additions-only/.test(call.output)) {
      checks.sync = { status: 'fail', reason: `${dfy} no longer matches ${model} (generated lines changed, not only proof additions); run \`lsc regen --backend=dafny ${model}\`` };
    } else if (dafny.summaryOf(call.output)) {
      checks.sync = { status: 'pass', reason: `lsc check: ${dfy} matches ${model}` };
    } else {
      checks.sync = { status: 'fail', reason: `lsc check did not finish: ${call.timedOut ? 'timed out' : common.lastLines(call.output, 3)}` };
    }
  }

  const exists = fs.existsSync(path.join(cwd, dfy));
  const context = { cwd, timeoutMs, env, solver };
  const { results, problems, vacuous, unavailable } = exists
    ? dafny.checkProperties(tool, dfy, properties, context)
    : { results: properties.map((name) => ({ name, status: 'not_checked' })), problems: [`${dfy} does not exist`], vacuous: [], unavailable: null };
  checks.checker = unavailable
    ? { status: 'unavailable', reason: `dafny could not run (${unavailable}); install Dafny 4 and Z3` }
    : problems.length ? { status: 'fail', reason: problems.join('; ').slice(0, 400) } : { status: 'pass', reason: `dafny verify ran on every property of ${dfy}` };
  checks.vacuity = unavailable
    ? { status: 'unavailable', reason: 'dafny could not run' }
    : vacuous.length ? { status: 'fail', reason: `proved using contradictory assumptions: ${vacuous.join(', ')}` } : { status: 'pass', reason: 'no property is proved from contradictory assumptions' };

  // mutations: planted bugs in the TypeScript, translated again with
  // `lsc regen` (which keeps the proof additions) and verified.
  if (unavailable || lscUnavailable) checks.mutations = { status: 'unavailable', reason: 'lsc or dafny could not run' };
  else if (!exists) checks.mutations = { status: 'fail', reason: `${dfy} does not exist` };
  else {
    checks.mutations = common.mutationsCheck({
      model,
      cwd,
      files,
      sandbox: (root, list) => sandboxFor(root, list),
      kill: (sandbox) => {
        const call = common.runTool(lsc, ['regen', '--backend=dafny', model], { cwd: sandbox, timeoutMs, env: lscEnv });
        const summary = dafny.summaryOf(call.output);
        if (!summary) return `the mutant did not translate (${common.lastLines(call.output, 2)})`;
        return summary.errors > 0;
      }
    });
  }
  checks.baseline = annotationBaseline({ model, base, cwd });
  checks.replay = { status: 'not_required', reason: 'bug-fix replay is not part of the LemmaScript adapter; past bugs belong in the .mutations.json file' };
  checks.contract = { status: 'not_required', reason: 'the TypeScript itself is verified; caller examples run in the verification commands' };
  checks.trace = { status: 'not_required', reason: 'the code is verified directly, there is no separate model to trace' };
  const header = common.parseHeader(fs.readFileSync(path.join(cwd, model), 'utf8'));
  const value = { schemaVersion: 1, engine: 'lemmascript', properties: results, checks, ...(header.approximations.length ? { approximations: common.approximationsOf(header) } : {}), bounds: [] };
  value.status = common.overallStatus(results, checks, properties);
  return value;
}

module.exports = { run, dfyOf, annotations, annotationBaseline };
