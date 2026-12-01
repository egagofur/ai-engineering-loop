'use strict';

// R-10: helpers command modules share with bin/ai-engineering-loop.js.
// Behaviour matches the bin copies exactly (stdout for log lines, exit 1 on a
// stage error, 3 on RUN_CONFLICT).

const COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = (code) => (msg) => (COLOR ? console.log(`\x1b[${code}m%s\x1b[0m`, msg) : console.log(msg));
const log = { info: paint(36), success: paint(32), warn: paint(33), error: paint(31), bold: paint(1), dim: paint(2) };

function argValue(name, argv = process.argv) {
  const index = argv.indexOf(name);
  return index === -1 ? null : argv[index + 1] || null;
}

function repeatedArg(name, argv = process.argv) {
  const values = [];
  const separator = argv.indexOf('--');
  const scoped = separator === -1 ? argv : argv.slice(0, separator);
  for (let index = 0; index < scoped.length; index += 1) {
    if (scoped[index] === name && scoped[index + 1] != null) values.push(scoped[index + 1]);
  }
  return values;
}

function parsePositiveIntegerArg(name, value) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw Object.assign(new Error(`${name} must be a positive integer`), { code: 'INVALID_POLICY_VALUE' });
  }
  return parsed;
}

function stageJsonError(err, json, code) {
  if (json) {
    console.log(JSON.stringify({ ok: false, code: err.code || code, error: err.message, ...(err.why ? { why: err.why } : {}), ...(err.fix ? { fix: err.fix } : {}), details: err.details || [], ...(err.conflict ? { conflict: err.conflict } : {}) }));
  } else {
    log.error(err.message);
    if (err.why) console.error(`WHY: ${err.why}`);
    if (err.fix && !err.conflict) console.error(`FIX: ${err.fix}`);
    for (const option of err.conflict ? err.conflict.options : []) console.error(`- ${option.id === err.conflict.recommended ? '(recommended) ' : ''}${option.label}: ${option.command}`);
    for (const detail of err.details || []) console.error(`- ${detail}`);
  }
  process.exit(err.code === 'RUN_CONFLICT' ? 3 : 1);
}

module.exports = { log, argValue, repeatedArg, parsePositiveIntegerArg, stageJsonError };
