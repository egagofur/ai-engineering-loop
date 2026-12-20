'use strict';

// Shared pieces of the built-in prove adapters (`ael prove adapter <engine>`).
// Each adapter runs a formal tool the project installed, never bundles it,
// and prints one result object in the shape of schemas/prove-result.schema.json.
// ael then recomputes its own verdict from that object (lib/prove.js), so an
// adapter reports what it saw and never decides a gate.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const EXIT_COMPLETE = 0;
const EXIT_INCOMPLETE = 1;
const EXIT_USAGE = 2;
const EXIT_UNAVAILABLE = 3;
const MAX_BUFFER = 64 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const APPROXIMATION_CLASSES = ['exact', 'over', 'under', 'divergent'];

function adapterError(message, code = 'ADAPTER_USAGE') {
  return Object.assign(new Error(message), { code });
}

// A tool is named by a command string (env or flag), split without a shell
// like the `prove` line itself, so `"C:\\Program Files\\node.exe" fake.js` works.
function toolCommand(value, fallback) {
  const { splitTemplate } = require('../prove.js');
  const tokens = splitTemplate(String(value || fallback));
  if (!tokens.length) throw adapterError(`empty tool command for ${fallback}`);
  return { file: tokens[0], args: tokens.slice(1) };
}

// Run one tool call. `unavailable` is a tool that could not start at all.
function runTool(tool, args, { cwd = process.cwd(), timeoutMs = DEFAULT_TIMEOUT_MS, env = process.env } = {}) {
  const started = Date.now();
  const result = spawnSync(tool.file, [...tool.args, ...args], { cwd, env, encoding: 'utf8', maxBuffer: MAX_BUFFER, timeout: timeoutMs, shell: false, windowsHide: true });
  const output = `${result.stdout || ''}${result.stderr ? `\n${result.stderr}` : ''}`;
  return {
    exitCode: typeof result.status === 'number' ? result.status : null,
    output,
    durationMs: Date.now() - started,
    timedOut: result.error?.code === 'ETIMEDOUT',
    unavailable: Boolean(result.error) && result.error.code !== 'ETIMEDOUT',
    error: result.error ? result.error.code || result.error.message : null
  };
}

function git(args, cwd = process.cwd()) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', shell: false, windowsHide: true });
  return { ok: result.status === 0, stdout: result.stdout || '', stderr: result.stderr || '' };
}

const splitList = (value) => String(value || '').split(',').map((item) => item.trim()).filter(Boolean);

// The header every hand-written model carries (in `//` comments):
//   // Source read at: <commit>
//   // Source: src/refund.ts, src/ledger.ts
//   // Approximations:
//   // - exact Refund src/refund.ts:12 status copied one to one
function parseHeader(text) {
  const header = { sourceReadAt: null, sources: [], approximations: [], approximationLines: 0 };
  let inLedger = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('//')) {
      if (line) inLedger = false;
      continue;
    }
    const body = line.replace(/^\/\/+\s?/, '').trim();
    let match = body.match(/^Source read at:?\s*([0-9a-fA-F]{7,64})\b/);
    if (match) {
      header.sourceReadAt = match[1];
      inLedger = false;
      continue;
    }
    match = body.match(/^Source:\s*(.+)$/);
    if (match) {
      header.sources.push(...splitList(match[1]));
      inLedger = false;
      continue;
    }
    if (/^Approximations:?\s*$/i.test(body)) {
      inLedger = true;
      continue;
    }
    if (inLedger) {
      match = body.match(/^-\s*(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
      if (match) {
        header.approximationLines += 1;
        const [, cls, declaration, location, reason] = match;
        header.approximations.push({ class: APPROXIMATION_CLASSES.includes(cls) ? cls : 'divergent', declaration, location, ...(reason ? { reason } : {}), ...(APPROXIMATION_CLASSES.includes(cls) ? {} : { unknownClass: cls }) });
      } else if (body) {
        inLedger = false;
      }
    }
  }
  return header;
}

// sync: the model says which commit and files it was read from; any change to
// those files since then makes the model suspect until someone re-reads them.
function syncCheck(header, { cwd = process.cwd() } = {}) {
  if (!header.sourceReadAt) return { status: 'fail', reason: 'the model has no "// Source read at: <commit>" header' };
  if (!header.sources.length) return { status: 'fail', reason: 'the model has no "// Source: <files>" line' };
  if (!git(['cat-file', '-e', `${header.sourceReadAt}^{commit}`], cwd).ok) {
    return { status: 'fail', reason: `Source read at ${header.sourceReadAt} is not a commit in this repository` };
  }
  const missing = header.sources.filter((file) => !fs.existsSync(path.join(cwd, file)));
  if (missing.length) return { status: 'fail', reason: `source file(s) missing: ${missing.join(', ')}` };
  const changed = git(['diff', '--name-only', header.sourceReadAt, '--', ...header.sources], cwd);
  if (!changed.ok) return { status: 'fail', reason: `git diff failed: ${changed.stderr.trim().slice(0, 200)}` };
  const files = changed.stdout.split(/\r?\n/).filter(Boolean);
  if (files.length) return { status: 'fail', reason: `changed since ${header.sourceReadAt.slice(0, 12)}: ${files.join(', ')}; re-read them and move the header` };
  return { status: 'pass', reason: `sources unchanged since ${header.sourceReadAt.slice(0, 12)}` };
}

// baseline: each frozen property's definition must read the same as it did at
// the revision the Run started from. A property the model did not have then is
// new, not weakened.
function baselineCheck({ model, properties, base, definitionOf, cwd = process.cwd() }) {
  if (!base) return { status: 'not_required', reason: 'no base revision given ({base} is empty)' };
  const before = git(['show', `${base}:${model.split(path.sep).join('/')}`], cwd);
  if (!before.ok) return { status: 'not_required', reason: `the model is new since ${base.slice(0, 12)}` };
  const now = fs.readFileSync(path.join(cwd, model), 'utf8');
  const changed = [];
  const added = [];
  for (const name of properties) {
    const old = definitionOf(before.stdout, name);
    if (old == null) {
      added.push(name);
      continue;
    }
    const current = definitionOf(now, name);
    if (current == null || normalize(old) !== normalize(current)) changed.push(name);
  }
  if (changed.length) return { status: 'fail', reason: `property definition changed since ${base.slice(0, 12)}: ${changed.join(', ')}` };
  return { status: 'pass', reason: added.length ? `unchanged; new since base: ${added.join(', ')}` : `unchanged since ${base.slice(0, 12)}` };
}

const normalize = (text) => String(text).replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim();

// Lines of a declaration: from the line that declares `name` to the line before
// the next declaration at the same or a lower indent.
function declarationBlock(text, name, keywords) {
  const lines = String(text).split(/\r?\n/);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const start = lines.findIndex((line) => new RegExp(`^\\s*(?:(?:pure|ghost|static|opaque|twostate|least|greatest)\\s+)*(?:${keywords.join('|')})\\s+${escaped}\\b`).test(line));
  if (start === -1) return null;
  const indent = lines[start].match(/^\s*/)[0].length;
  const next = new RegExp(`^\\s*(?:(?:pure|ghost|static|opaque|twostate|least|greatest)\\s+)*(?:${keywords.join('|')}|action|var|const|import|export|type|module|run|nondet|datatype|class|method|function|predicate|lemma)\\b`);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) continue;
    const lineIndent = line.match(/^\s*/)[0].length;
    if (lineIndent < indent || (lineIndent === indent && next.test(line)) || (lineIndent <= indent && /^\s*}\s*$/.test(line))) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

function mutationsFile(model, cwd = process.cwd()) {
  return [`${model}.mutations.json`].find((file) => fs.existsSync(path.join(cwd, file))) || null;
}

// mutations: `<model>.mutations.json` lists planted bugs as
// [{ "name": "...", "find": "...", "replace": "..." }]. Each is applied to a
// copy of the model's folder; the mutant is killed when a frozen property
// fails on it. Every mutant must be killed, or a property cannot fail.
function mutationsCheck({ model, cwd = process.cwd(), files = [model], kill, sandbox: makeSandbox = copyTargetFolder }) {
  const file = mutationsFile(model, cwd);
  if (!file) return { status: 'fail', reason: `no mutants declared: add ${model}.mutations.json with [{ "name", "find", "replace" }]` };
  let mutants;
  try {
    mutants = JSON.parse(fs.readFileSync(path.join(cwd, file), 'utf8'));
  } catch (cause) {
    return { status: 'fail', reason: `${file} is not valid JSON (${cause.message})` };
  }
  if (!Array.isArray(mutants) || !mutants.length) return { status: 'fail', reason: `${file} lists no mutants` };
  const survived = [];
  const broken = [];
  let killed = 0;
  for (const [index, mutant] of mutants.entries()) {
    const name = String(mutant?.name || `mutant-${index + 1}`);
    const target = mutant?.file ? String(mutant.file) : files[0];
    if (!files.includes(target)) {
      broken.push(`${name}: file ${target} is not part of this target`);
      continue;
    }
    if (typeof mutant?.find !== 'string' || !mutant.find || typeof mutant?.replace !== 'string') {
      broken.push(`${name}: needs find and replace text`);
      continue;
    }
    const source = fs.readFileSync(path.join(cwd, target), 'utf8');
    const count = source.split(mutant.find).length - 1;
    if (count !== 1) {
      broken.push(`${name}: find text occurs ${count} times in ${target}, needs exactly once`);
      continue;
    }
    const sandbox = makeSandbox(cwd, files);
    try {
      fs.writeFileSync(path.join(sandbox, target), source.replace(mutant.find, mutant.replace));
      const verdict = kill(sandbox, name);
      if (verdict === true) killed += 1;
      else if (verdict === false) survived.push(name);
      else broken.push(`${name}: ${verdict}`);
    } finally {
      fs.rmSync(sandbox, { recursive: true, force: true });
    }
  }
  const total = mutants.length;
  if (survived.length || broken.length) {
    return { status: 'fail', reason: [survived.length ? `survived: ${survived.join(', ')}` : '', broken.length ? `not run: ${broken.join('; ')}` : ''].filter(Boolean).join('; ') + ` (${killed}/${total} killed)` };
  }
  return { status: 'pass', reason: `${killed}/${total} mutants killed` };
}

// A temporary copy of each target file's folder, so includes and imports next
// to the model still resolve; the repository itself is never edited.
function copyTargetFolder(cwd, files) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-prove-mutant-'));
  const folders = [...new Set(files.map((file) => path.dirname(file)))];
  for (const folder of folders) {
    fs.cpSync(path.join(cwd, folder), path.join(sandbox, folder), {
      recursive: true,
      filter: (source) => !/[\\/](?:node_modules|\.git|_apalache-out)(?:[\\/]|$)/.test(source)
    });
  }
  return sandbox;
}

// trace: an optional command the project names (e.g. a quint-connect test).
function traceCheck(command, { cwd = process.cwd(), timeoutMs } = {}) {
  if (!command) return { status: 'not_required', reason: 'no --trace-cmd given; model traces are not replayed into the code' };
  const result = runTool(toolCommand(command, command), [], { cwd, timeoutMs });
  if (result.unavailable) return { status: 'unavailable', reason: `trace command could not start (${result.error})` };
  if (result.timedOut) return { status: 'fail', reason: 'trace command timed out' };
  return result.exitCode === 0 ? { status: 'pass', reason: 'trace command exited 0' } : { status: 'fail', reason: `trace command exited ${result.exitCode}` };
}

function approximationsOf(header) {
  return header.approximations.map(({ unknownClass, ...entry }) => (unknownClass ? { ...entry, reason: `unknown class "${unknownClass}" treated as divergent${entry.reason ? `; ${entry.reason}` : ''}` } : entry));
}

// The adapter's own status; ael recomputes it and never trusts it alone.
function overallStatus(properties, checks, required) {
  const values = Object.entries(checks);
  if (values.some(([, check]) => check.status === 'unavailable') || properties.some((item) => item.status === 'unavailable')) return 'unavailable';
  const propertyOk = required.every((name) => properties.find((item) => item.name === name)?.status === 'pass');
  const checksOk = values.every(([, check]) => check.status === 'pass' || (check.status === 'not_required' && check.reason));
  return propertyOk && checksOk ? 'complete' : 'incomplete';
}

const exitFor = (status) => ({ complete: EXIT_COMPLETE, incomplete: EXIT_INCOMPLETE, unavailable: EXIT_UNAVAILABLE }[status]);

function lastLines(text, count = 6) {
  return String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(-count).join(' | ').slice(0, 400);
}

module.exports = {
  APPROXIMATION_CLASSES,
  DEFAULT_TIMEOUT_MS,
  EXIT_COMPLETE,
  EXIT_INCOMPLETE,
  EXIT_UNAVAILABLE,
  EXIT_USAGE,
  adapterError,
  approximationsOf,
  baselineCheck,
  copyTargetFolder,
  declarationBlock,
  exitFor,
  git,
  lastLines,
  mutationsCheck,
  overallStatus,
  parseHeader,
  runTool,
  splitList,
  syncCheck,
  toolCommand,
  traceCheck
};
