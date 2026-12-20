'use strict';

// Fail-once proof (P-03, P-04): `verify mutate --run <id>`. A check counts
// only after it was seen to fail.
//   1. Revert check: restore the changed production files to the Run's base
//      revision and run each AC command; it must fail.
//   2. Planted mutants: small operator swaps on the lines the change added,
//      run against the commands that cover that file; each must be caught.
// Files are changed in place and always restored. Original bytes are saved
// under the Run first, and a leftover lock (a crash, Ctrl-C) is restored
// before anything else runs. Results go to RUN_DIR/mutation.json, bound to
// the gated diff hash.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { runsDir } = require('./run-state.js');

const MUTATION_FILE = 'mutation.json';
const LOCK_DIR = 'mutation-backup';
const DEFAULT_MAX_MUTANTS = 20;
const MIN_TIMEOUT_MS = 30_000;
const CODE_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.py', '.go', '.rb', '.java', '.kt', '.cs', '.rs', '.php', '.swift', '.c', '.cc', '.cpp', '.h', '.hpp', '.scala', '.dart', '.vue', '.svelte']);
const TIER_ORDER = Object.freeze({ T0: 0, T1: 1, T2: 2 });

// Operator swaps. Each applies to the first match outside strings and
// comments. Relational and arithmetic swaps need spaces around the operator
// so arrows, generics and JSX are left alone.
const OPERATORS = Object.freeze([
  { op: 'strict-equality', from: /===/, to: '!==' },
  { op: 'strict-inequality', from: /!==/, to: '===' },
  { op: 'equality', from: /(?<![=!<>])==(?!=)/, to: '!=' },
  { op: 'inequality', from: /!=(?!=)/, to: '==' },
  { op: 'less-equal', from: / <= /, to: ' < ' },
  { op: 'greater-equal', from: / >= /, to: ' > ' },
  { op: 'less', from: / < /, to: ' <= ' },
  { op: 'greater', from: / > /, to: ' >= ' },
  { op: 'and', from: /&&/, to: '||' },
  { op: 'or', from: /\|\|/, to: '&&' },
  { op: 'plus', from: / \+ /, to: ' - ' },
  { op: 'minus', from: / - /, to: ' + ' },
  { op: 'times', from: / \* /, to: ' / ' },
  { op: 'true', from: /\btrue\b/, to: 'false' },
  { op: 'false', from: /\bfalse\b/, to: 'true' },
  { op: 'py-true', from: /\bTrue\b/, to: 'False' },
  { op: 'py-false', from: /\bFalse\b/, to: 'True' },
  { op: 'floor', from: /Math\.floor\(/, to: 'Math.ceil(' },
  { op: 'ceil', from: /Math\.ceil\(/, to: 'Math.floor(' },
  { op: 'round', from: /Math\.round\(/, to: 'Math.floor(' },
  { op: 'zero', from: /(?<![\w.])0(?![\w.])/, to: '1' },
  { op: 'one', from: /(?<![\w.])1(?![\w.])/, to: '0' }
]);
const SKIP_LINE = /^\s*(\/\/|#|\*|\/\*|import\b|export\s+\*|from\s+\S+\s+import\b|package\b|using\b|require\(|console\.|print\(|log\.|logger\.)/;

function fail(message, code, why, fix) {
  return Object.assign(new Error(message), { code, why, fix });
}

function runDir(rootDir, runId) {
  return path.join(runsDir(rootDir), runId);
}

function git(rootDir, args) {
  return execFileSync('git', args, { cwd: rootDir, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
}

// Masks string literal contents and trailing comments with spaces so an
// operator inside "a < b" or `// x === y` is never mutated.
function maskCode(line) {
  let out = '';
  let quote = null;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote) {
      if (char === '\\') {
        out += '  ';
        index += 1;
        continue;
      }
      if (char === quote) {
        quote = null;
        out += char;
        continue;
      }
      out += ' ';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      out += char;
      continue;
    }
    if (char === '/' && line[index + 1] === '/') return out + ' '.repeat(line.length - index);
    if (char === '#' && (index === 0 || /\s/.test(line[index - 1]))) return out + ' '.repeat(line.length - index);
    out += char;
  }
  return out;
}

// Added lines of the gated diff: Map<file, [{ line, text }]> (new line numbers).
function addedLines(diffText) {
  const files = new Map();
  let file = null;
  let next = 0;
  for (const raw of String(diffText || '').split('\n')) {
    if (raw.startsWith('diff --git ')) {
      file = null;
      continue;
    }
    if (raw.startsWith('+++ ')) {
      const target = raw.slice(4).trim();
      file = target === '/dev/null' ? null : target.replace(/^b\//, '');
      if (file && !files.has(file)) files.set(file, []);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      next = Number(hunk[1]);
      continue;
    }
    if (!file || !next) continue;
    if (raw.startsWith('+')) {
      files.get(file).push({ line: next, text: raw.slice(1) });
      next += 1;
    } else if (raw.startsWith(' ')) {
      next += 1;
    }
  }
  return files;
}

function mutantId(file, line, op, from) {
  return `m${crypto.createHash('sha1').update(`${file}:${line}:${op}:${from}`).digest('hex').slice(0, 8)}`;
}

function lineMutants(file, line, text) {
  if (!text.trim() || SKIP_LINE.test(text)) return [];
  const masked = maskCode(text);
  const mutants = [];
  for (const operator of OPERATORS) {
    const match = operator.from.exec(masked);
    if (!match) continue;
    const from = text.slice(match.index, match.index + match[0].length);
    const mutated = `${text.slice(0, match.index)}${operator.to}${text.slice(match.index + match[0].length)}`;
    if (mutated === text) continue;
    mutants.push({ id: mutantId(file, line, operator.op, from), file, line, op: operator.op, from: from.trim(), to: operator.to.trim(), original: text, mutated });
  }
  return mutants;
}

function isCodeFile(file) {
  return CODE_EXTENSIONS.has(path.extname(file).toLowerCase());
}

// Candidate mutants on added lines of changed production files, spread
// round-robin over lines so a cap still samples the whole change.
function planMutants(rootDir, diffText, { max = DEFAULT_MAX_MUTANTS } = {}) {
  const { isTestPath } = require('./proof-ledger.js');
  const perLine = [];
  for (const [file, lines] of addedLines(diffText)) {
    if (isTestPath(file) || file.startsWith('.ai-engineering-loop/') || !isCodeFile(file)) continue;
    let current;
    try {
      current = fs.readFileSync(path.join(rootDir, file), 'utf8').split('\n');
    } catch {
      continue;
    }
    for (const entry of lines) {
      if (current[entry.line - 1] !== entry.text) continue;
      const mutants = lineMutants(file, entry.line, entry.text);
      if (mutants.length) perLine.push(mutants);
    }
  }
  const total = perLine.reduce((sum, list) => sum + list.length, 0);
  const picked = [];
  for (let round = 0; picked.length < max && picked.length < total; round += 1) {
    for (const list of perLine) {
      if (picked.length >= max) break;
      if (list[round]) picked.push(list[round]);
    }
  }
  return { mutants: picked, candidates: total };
}

// Commands that prove the frozen Goal's ACs on the gated diff, grouped by
// command: [{ command, acs, covers }].
function acCommands(rootDir, run, goal) {
  const ledger = require('./proof-ledger.js');
  const records = ledger.passingRecords(rootDir, run);
  const changed = ledger.gatedFiles(rootDir, run);
  const groups = new Map();
  for (const criterion of goal?.acceptanceCriteria || []) {
    // A formal AC is proven by `ael prove run`, whose adapter mutates the
    // model's properties itself; it has no shell command to revert-check.
    if (require('./prove.js').isFormal(criterion)) continue;
    const record = ledger.provingRecord(criterion, records);
    if (!record) continue;
    const command = ledger.normCommand(record.command);
    const group = groups.get(command) || { command, acs: [], waived: [], covers: new Set() };
    group.acs.push(criterion.id);
    if (String(criterion.verify?.waiveFailOnce || '').trim()) group.waived.push(criterion.id);
    for (const file of ledger.coveredFiles(rootDir, run, criterion, changed)) group.covers.add(file);
    groups.set(command, group);
  }
  return [...groups.values()].map((group) => ({ ...group, covers: [...group.covers].sort() }));
}

// --- In-place edits with a crash-safe backup -------------------------------

function lockDir(rootDir, runId) {
  return path.join(runDir(rootDir, runId), LOCK_DIR);
}

function readLock(rootDir, runId) {
  try {
    return JSON.parse(fs.readFileSync(path.join(lockDir(rootDir, runId), 'lock.json'), 'utf8'));
  } catch {
    return null;
  }
}

// Saves the current bytes of `files` (or their absence) before any edit.
function backupFiles(rootDir, runId, files) {
  const dir = lockDir(rootDir, runId);
  fs.mkdirSync(dir, { recursive: true });
  const lock = readLock(rootDir, runId) || { entries: [] };
  for (const file of files) {
    if (lock.entries.some((entry) => entry.path === file)) continue;
    const full = path.join(rootDir, file);
    const backup = `${lock.entries.length}.bak`;
    const existed = fs.existsSync(full);
    if (existed) fs.copyFileSync(full, path.join(dir, backup));
    lock.entries.push({ path: file, existed, backup: existed ? backup : null, mode: existed ? fs.statSync(full).mode : null });
  }
  fs.writeFileSync(path.join(dir, 'lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
}

// Restores every backed-up file and removes the lock. Returns the paths.
function restoreFromLock(rootDir, runId) {
  const lock = readLock(rootDir, runId);
  if (!lock) return [];
  const dir = lockDir(rootDir, runId);
  for (const entry of lock.entries) {
    const full = path.join(rootDir, entry.path);
    if (entry.existed) {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.copyFileSync(path.join(dir, entry.backup), full);
      if (entry.mode) fs.chmodSync(full, entry.mode);
    } else {
      fs.rmSync(full, { force: true });
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return lock.entries.map((entry) => entry.path);
}

function baseContent(rootDir, base, file) {
  try {
    return git(rootDir, ['show', `${base}:${file}`]);
  } catch {
    return null;
  }
}

// --- Running ---------------------------------------------------------------

async function runCheck(rootDir, command, timeoutMs) {
  const { runCommand } = require('./verification-recorder.js');
  const result = await runCommand(command, [], { cwd: rootDir, timeoutMs, shell: true, env: { AEL_MUTATION: '1' } });
  return { exitCode: result.exitCode, timedOut: result.timeoutStatus === 'TIMED_OUT', durationMs: result.durationMs, passed: result.exitCode === 0 && result.timeoutStatus === 'COMPLETED' };
}

function readMutation(rootDir, runId) {
  try {
    return JSON.parse(fs.readFileSync(path.join(runDir(rootDir, runId), MUTATION_FILE), 'utf8'));
  } catch {
    return null;
  }
}

function writeMutation(rootDir, runId, value) {
  const { atomicWriteJson } = require('./run-state.js');
  atomicWriteJson(path.join(runDir(rootDir, runId), MUTATION_FILE), value);
}

function summarize(result) {
  const equivalent = new Set((result.equivalent || []).map((entry) => entry.id));
  const mutants = result.mutants || [];
  const revert = result.revert || [];
  return {
    total: mutants.length,
    killed: mutants.filter((item) => item.status === 'killed').length,
    survived: mutants.filter((item) => item.status === 'survived' && !equivalent.has(item.id)).length,
    equivalent: mutants.filter((item) => item.status === 'survived' && equivalent.has(item.id)).length,
    revertKilled: revert.filter((item) => item.status === 'killed').length,
    revertSurvived: revert.filter((item) => item.status === 'survived').length
  };
}

// The whole of `verify mutate`. `onProgress(line)` reports each step.
async function runMutation(rootDir, run, goal, { max = DEFAULT_MAX_MUTANTS, timeoutMs = null, onProgress = () => {}, now = () => new Date() } = {}) {
  const diffHash = run.artifacts?.diff?.sha256;
  if (!diffHash) throw fail('Maker evidence is not gated yet.', 'MAKER_NOT_GATED', 'Mutation runs against the gated diff, so the result stays bound to the code that is judged.', `ael gate maker --from-git --run ${run.runId}`);
  const restored = restoreFromLock(rootDir, run.runId);
  if (restored.length) onProgress(`restored ${restored.length} file(s) left by an interrupted mutation run`);
  require('./gates.js').assertNoDiffDrift(rootDir, run, 'verify mutate');
  const groups = acCommands(rootDir, run, goal);
  if (!groups.length) {
    const unbound = unboundAcs(goal);
    throw fail('No AC has a passing verify command on the gated diff.', 'NO_AC_COMMAND',
      'Mutation needs the command that proves each AC: it is what must fail on broken code.',
      unbound.length
        ? `The frozen Goal binds no check to ${unbound.join(', ')} (no verify.command, verify.key or verify.layer). Verify runs alone cannot fix that: start a new Run whose Goal gives each AC verify.command or verify.waiveFailOnce: "<reason>".`
        : `Run each AC's verify.command on the gated diff: \`ael verify --run ${run.runId} --cmd "<the AC's verify.command>" --json\`, then retry.`);
  }
  const { changeBase } = require('./change-diff.js');
  const base = changeBase(rootDir, run).revision;
  const diffText = fs.readFileSync(path.join(rootDir, run.artifacts.diff.path), 'utf8');
  const { isTestPath, touchedFiles } = require('./proof-ledger.js');
  const production = touchedFiles(rootDir, run).filter((file) => !isTestPath(file) && !file.startsWith('.ai-engineering-loop/'));

  // Sanity: each command passes on the gated code, and sets the timeout.
  const timeouts = new Map();
  const durations = new Map();
  for (const group of groups) {
    onProgress(`baseline ${group.command}`);
    const check = await runCheck(rootDir, group.command, timeoutMs || 10 * 60_000);
    if (!check.passed) {
      throw fail(`\`${group.command}\` fails on the gated code (exit ${check.exitCode}); mutation needs a green start.`, 'MUTATION_BASELINE_FAILED',
        'A planted bug only counts as caught if the command passed before it was planted.',
        `Fix the change until \`${group.command}\` passes, then retry \`ael verify mutate --run ${run.runId}\`.`);
    }
    timeouts.set(group.command, timeoutMs || Math.max(MIN_TIMEOUT_MS, check.durationMs * 3));
    durations.set(group.command, check.durationMs || 0);
  }

  const revert = [];
  const { mutants, candidates } = planMutants(rootDir, diffText, { max });
  try {
    // 1. Revert check: the change undone, every AC command must fail.
    if (production.length) {
      backupFiles(rootDir, run.runId, production);
      for (const file of production) {
        const content = baseContent(rootDir, base, file);
        const full = path.join(rootDir, file);
        if (content === null) fs.rmSync(full, { force: true });
        else {
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, content);
        }
      }
      for (const group of groups) {
        // Every AC here waives fail_once: the gate asks nothing of this
        // revert, so do not pay for the command (often a slow e2e suite).
        if (group.acs.every((ac) => group.waived.includes(ac))) {
          revert.push({ acs: group.acs, command: group.command, status: 'n/a', reason: 'every AC in this group waives fail_once' });
          onProgress(`revert skipped (waived) ${group.command}`);
          continue;
        }
        onProgress(`revert ${group.command}`);
        const check = await runCheck(rootDir, group.command, timeouts.get(group.command));
        revert.push({ acs: group.acs, command: group.command, status: check.passed ? 'survived' : 'killed', exitCode: check.exitCode, timedOut: check.timedOut });
      }
      restoreFromLock(rootDir, run.runId);
    } else {
      for (const group of groups) revert.push({ acs: group.acs, command: group.command, status: 'n/a', reason: 'the change touches only test files' });
    }

    // 2. Planted mutants on the added lines.
    for (const [index, mutant] of mutants.entries()) {
      const commands = groups.filter((group) => group.covers.includes(mutant.file));
      // Fastest command first: a cheap unit test usually catches the mutant
      // before a slow suite has to run.
      const targets = (commands.length ? commands : groups).slice().sort((a, b) => durations.get(a.command) - durations.get(b.command));
      backupFiles(rootDir, run.runId, [mutant.file]);
      const full = path.join(rootDir, mutant.file);
      const lines = fs.readFileSync(full, 'utf8').split('\n');
      lines[mutant.line - 1] = mutant.mutated;
      fs.writeFileSync(full, lines.join('\n'));
      let killedBy = null;
      for (const group of targets) {
        const check = await runCheck(rootDir, group.command, timeouts.get(group.command));
        if (!check.passed) {
          killedBy = { command: group.command, exitCode: check.exitCode, timedOut: check.timedOut };
          break;
        }
      }
      restoreFromLock(rootDir, run.runId);
      mutant.status = killedBy ? 'killed' : 'survived';
      mutant.killedBy = killedBy;
      onProgress(`mutant ${index + 1}/${mutants.length} ${mutant.file}:${mutant.line} ${mutant.from} -> ${mutant.to}: ${mutant.status}`);
    }
  } finally {
    restoreFromLock(rootDir, run.runId);
  }

  const previous = readMutation(rootDir, run.runId);
  const ids = new Set(mutants.map((mutant) => mutant.id));
  const equivalent = previous?.diffHash === diffHash ? (previous.equivalent || []).filter((entry) => ids.has(entry.id)) : [];
  const result = {
    schemaVersion: 1,
    runId: run.runId,
    diffHash,
    base,
    at: now().toISOString(),
    commands: groups.map((group) => ({ command: group.command, acs: group.acs, waived: group.waived, covers: group.covers })),
    revert,
    candidates,
    mutants: mutants.map(({ original, mutated, ...rest }) => rest),
    equivalent
  };
  result.summary = summarize(result);
  writeMutation(rootDir, run.runId, result);
  return result;
}

function markEquivalent(rootDir, run, id, { reason, by, now = new Date() } = {}) {
  if (!String(reason || '').trim()) {
    throw fail('--equivalent needs --reason', 'INVALID_USAGE', 'An equivalent mutant is a claim that no test could tell it apart; the reason is what a reviewer checks.', `ael verify mutate --run ${run.runId} --equivalent ${id || '<mutantId>'} --reason "<why no behaviour changes>"`);
  }
  const result = readMutation(rootDir, run.runId);
  if (!result || result.diffHash !== run.artifacts?.diff?.sha256) {
    throw fail('No current mutation.json for the gated diff.', 'MUTATION_MISSING', 'Equivalence is recorded on a mutation result for this exact diff.', `ael verify mutate --run ${run.runId}`);
  }
  const mutant = (result.mutants || []).find((item) => item.id === id);
  if (!mutant || mutant.status !== 'survived') {
    throw fail(`${id} is not a surviving mutant in mutation.json`, 'MUTANT_NOT_FOUND', 'Only a mutant no command caught can be marked equivalent.', `ael verify mutate --run ${run.runId} --json`);
  }
  result.equivalent = [...(result.equivalent || []).filter((entry) => entry.id !== id), { id, reason: String(reason).trim(), by: by || null, at: now.toISOString() }];
  result.summary = summarize(result);
  writeMutation(rootDir, run.runId, result);
  return result;
}

// `- **fail_once**: T2` in verification.md: the lowest tier the gate applies to.
function failOnceTier(rootDir) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(rootDir, '.ai-engineering-loop', 'verification.md'), 'utf8');
  } catch {
    return null;
  }
  const match = text.match(/\*\*fail_once\*\*:\s*`?(off|T0|T1|T2)`?/i);
  if (!match || match[1].toLowerCase() === 'off') return null;
  return match[1].toUpperCase();
}

// True when verification.md's fail_once tier covers this Run's tier.
function failOnceApplies(rootDir, run) {
  const tier = failOnceTier(rootDir);
  const runTier = run?.tier?.current;
  return Boolean(tier && Object.hasOwn(TIER_ORDER, runTier) && TIER_ORDER[runTier] >= TIER_ORDER[tier]);
}

const isWaived = (criterion) => Boolean(String(criterion?.verify?.waiveFailOnce || '').trim());

// AC ids with no proof binding (verify.command, verify.key or verify.layer)
// and no verify.waiveFailOnce: under fail_once nothing can prove them.
function unboundAcs(goal) {
  return (goal?.acceptanceCriteria || []).filter((criterion) => {
    if (isWaived(criterion)) return false;
    const verify = criterion?.verify || {};
    return !String(verify.command || '').trim() && !verify.key && !verify.layer && !(verify.formal && typeof verify.formal === 'object');
  }).map((criterion) => criterion.id);
}

// P-04: problems that block Judge PASS when fail_once applies to the Run's tier.
function failOnceProblems(rootDir, run, goal) {
  const none = { problems: [] };
  if (!failOnceApplies(rootDir, run)) return none;
  if (require('./ablation.js').ablated(rootDir, 'mutation', run.runId)) return none;
  // Every AC needs a bound check that passed, or a waiver: an unbound AC is
  // not "nothing to prove", it is an unproven AC.
  const unbound = unboundAcs(goal);
  if (unbound.length) {
    return {
      code: 'FAIL_ONCE_UNBOUND',
      title: 'an AC has no proof binding',
      problems: unbound.map((id) => `${id}: the frozen Goal has no verify.command, verify.key, verify.layer or verify.waiveFailOnce`),
      fix: `The frozen Goal cannot be edited. Start a new Run (\`ael run --new "<task>"\`) whose Goal gives each AC verify.command (the test that proves it) or verify.waiveFailOnce: "<reason>"; \`goal draft\` checks this before the freeze.`
    };
  }
  const records = require('./proof-ledger.js').passingRecords(rootDir, run);
  // Formal ACs are judged by the Prove stage (FORMAL_* codes), not here.
  const unproven = (goal?.acceptanceCriteria || []).filter((criterion) => !isWaived(criterion) && !require('./prove.js').isFormal(criterion) && !require('./proof-ledger.js').provingRecord(criterion, records));
  if (unproven.length) {
    const cmd = (criterion) => String(criterion.verify?.command || '').trim();
    const first = unproven.find(cmd);
    return {
      code: 'FAIL_ONCE_UNBOUND',
      title: 'a bound AC check has no passing run on the gated diff',
      problems: unproven.map((criterion) => `${criterion.id}: ${cmd(criterion) ? `\`${cmd(criterion)}\` has no passing record` : `no passing record for verify.${criterion.verify.key ? `key ${criterion.verify.key}` : `layer ${criterion.verify.layer}`}`}`),
      fix: `Run each bound check on the gated diff (\`ael verify --run ${run.runId} --cmd "${first ? cmd(first) : '<the AC command>'}" --json\`), then \`ael verify mutate --run ${run.runId}\` and retry \`gate judge\`.`
    };
  }
  const groups = acCommands(rootDir, run, goal);
  if (!groups.length) return none;
  const result = readMutation(rootDir, run.runId);
  const rerun = `ael verify mutate --run ${run.runId}`;
  if (!result || result.diffHash !== run.artifacts?.diff?.sha256) {
    return { code: 'FAIL_ONCE_UNPROVEN', title: 'no fail-once proof for the gated diff', problems: [`${MUTATION_FILE} is ${result ? 'bound to another diff' : 'missing'}`], fix: `Run \`${rerun}\`, then retry \`gate judge\`.` };
  }
  const problems = [];
  for (const group of groups) {
    const entry = (result.revert || []).find((item) => item.command === group.command);
    const pending = group.acs.filter((ac) => !group.waived.includes(ac));
    if (!pending.length || entry?.status === 'killed' || entry?.status === 'n/a') continue;
    problems.push(entry
      ? `${pending.join(', ')}: \`${group.command}\` still passed with the change reverted`
      : `${pending.join(', ')}: \`${group.command}\` has no revert check`);
  }
  if (problems.length) {
    return { code: 'FAIL_ONCE_UNPROVEN', title: 'an AC check passed without the change', problems, fix: `Make the test assert the new behaviour so it fails on the old code, then \`${rerun}\`; a behaviour-preserving AC (refactor) carries verify.waiveFailOnce: "<reason>" in the Goal.` };
  }
  const equivalent = new Set((result.equivalent || []).map((entry) => entry.id));
  const survivors = (result.mutants || []).filter((mutant) => mutant.status === 'survived' && !equivalent.has(mutant.id));
  if (survivors.length) {
    return {
      code: 'MUTANT_SURVIVED',
      title: 'a planted bug on the changed lines was not caught',
      problems: survivors.map((mutant) => `${mutant.id} ${mutant.file}:${mutant.line} \`${mutant.from}\` -> \`${mutant.to}\` passed every covering command`),
      fix: `Add a test that fails on the mutant, then \`${rerun}\`; if it cannot change behaviour, \`${rerun} --equivalent ${survivors[0].id} --reason "<why>"\`.`
    };
  }
  return none;
}

module.exports = {
  DEFAULT_MAX_MUTANTS,
  MUTATION_FILE,
  OPERATORS,
  acCommands,
  addedLines,
  backupFiles,
  failOnceApplies,
  failOnceProblems,
  failOnceTier,
  lineMutants,
  markEquivalent,
  maskCode,
  planMutants,
  readLock,
  readMutation,
  restoreFromLock,
  runMutation,
  summarize,
  unboundAcs
};
