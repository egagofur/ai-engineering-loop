'use strict';

// `ael prove adapter <engine> <model> --properties a,b [--reach r] [--base rev]
// [--trace-cmd "<cmd>"] [--timeout-ms n] [--quint|--dafny|--lsc "<cmd>"]
// [--solver-path <z3>]`: the built-in adapters for Quint, Dafny and
// LemmaScript, named on the `prove` line in verification.md like any other.
// They print one result object (schemas/prove-result.schema.json) and exit 0
// complete, 1 incomplete, 3 when a tool is unavailable, 2 on a usage error.
// TLA+, Lean 4 and Kani go through the separate ael-prove package.

const fs = require('fs');
const path = require('path');
const common = require('./common.js');

const ADAPTERS = Object.freeze({
  quint: () => require('./quint.js'),
  dafny: () => require('./dafny.js'),
  lemmascript: () => require('./lemmascript.js')
});

const VALUED = ['--properties', '--reach', '--base', '--trace-cmd', '--timeout-ms', '--quint', '--dafny', '--lsc', '--solver-path'];

function parseArgs(args) {
  const options = { positionals: [] };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--json') continue;
    const [name, inline] = arg.split(/=(.*)/s);
    if (VALUED.includes(name)) {
      const value = inline !== undefined ? inline : args[++index];
      if (value === undefined) throw common.adapterError(`${name} needs a value`);
      options[name.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
      continue;
    }
    if (arg.startsWith('-')) throw common.adapterError(`unknown option ${arg}`);
    options.positionals.push(arg);
  }
  return options;
}

function safeModel(cwd, value) {
  const model = String(value || '').replace(/\\/g, '/');
  if (!model || path.isAbsolute(model) || model.split('/').includes('..')) throw common.adapterError('the model must be a repository-relative path');
  if (!fs.existsSync(path.join(cwd, model))) throw common.adapterError(`${model} does not exist`);
  return model;
}

// Returns { value, exitCode } and never throws for a tool failure.
function runAdapter(args, { cwd = process.cwd(), env = process.env } = {}) {
  const options = parseArgs(args);
  const [engine, modelArg] = options.positionals;
  if (!Object.hasOwn(ADAPTERS, engine || '')) {
    throw common.adapterError(`no built-in adapter for ${engine || '(none)'}; built in: ${Object.keys(ADAPTERS).join(', ')}. TLA+, Lean 4 and Kani use the separate ael-prove package`);
  }
  const model = safeModel(cwd, modelArg);
  const properties = common.splitList(options.properties);
  if (!properties.length) throw common.adapterError('--properties lists the frozen properties to check');
  const timeoutMs = options.timeoutMs ? Number(options.timeoutMs) : common.DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw common.adapterError('--timeout-ms must be a positive integer');
  const value = ADAPTERS[engine]().run({
    model,
    properties,
    reach: common.splitList(options.reach),
    base: options.base || '',
    traceCmd: options.traceCmd || '',
    timeoutMs,
    quint: options.quint,
    dafny: options.dafny,
    lsc: options.lsc,
    solverPath: options.solverPath,
    cwd,
    env
  });
  return { value, exitCode: common.exitFor(value.status) };
}

module.exports = { ADAPTERS, parseArgs, runAdapter };
