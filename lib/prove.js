'use strict';

// Prove stage (formal verification gate). An AC may bind a formal model with
// `verify.formal`: the model's properties are frozen with the Goal, an adapter
// configured as `- **prove**: \`<command>\`` in verification.md checks them and
// prints one JSON object (schemas/prove-result.schema.json), and ael decides
// from that JSON plus its own checks whether each target is complete. A
// checker's exit code alone never proves a `verify.formal` AC.
//
// AEL ships no formal tool and never loads adapter code: the adapter (for
// example the separate GPL-3.0 `ael-prove` package for TLA+, Lean 4 and Kani)
// runs as its own process and only its stdout JSON is read. The result is
// written to RUN_DIR/prove.json, bound to the gated diff like mutation.json.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { sha256 } = require('./fsutil.js');

const PROVE_FILE = 'prove.json';
const ENGINES = Object.freeze(['tla', 'quint', 'lean', 'kani', 'dafny', 'lemmascript', 'rattle', 'external']);
// Hand-written models describe the code instead of being the code, so their
// distance to the code must be stated (Approximations ledger).
const MODEL_ENGINES = Object.freeze(['tla', 'quint', 'lean', 'dafny']);
const CHECKS = Object.freeze(['checker', 'vacuity', 'mutations', 'sync', 'baseline', 'replay', 'contract', 'trace']);
// These three always have to pass: a checker that ran, properties that are
// not vacuous, and properties that were seen catching a planted bug.
const ALWAYS_REQUIRED = Object.freeze(['checker', 'vacuity', 'mutations']);
const CHECK_STATUSES = Object.freeze(['pass', 'fail', 'unavailable', 'not_required', 'not_checked']);
const PROPERTY_STATUSES = Object.freeze(['pass', 'fail', 'unavailable', 'not_checked']);
const COUNTEREXAMPLE_LABELS = Object.freeze(['reproduced', 'reachable', 'model-only']);
const BLOCKING_LABELS = Object.freeze(['reproduced', 'reachable']);
const APPROXIMATION_CLASSES = Object.freeze(['exact', 'over', 'under', 'divergent']);
const TARGET_STATUSES = Object.freeze(['complete', 'incomplete', 'unavailable']);
const EXIT_UNAVAILABLE = 3;
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_STDOUT = 8 * 1024 * 1024;
const PROPERTY_NAME = /^[A-Za-z_][A-Za-z0-9_.'-]{0,127}$/;
const TIER_ORDER = Object.freeze({ T0: 0, T1: 1, T2: 2 });

// The command a proof row and a prove record carry for one target. It is the
// command a person or `ael step` runs to re-prove it.
const recordCommand = (model) => `ael prove run --target ${model}`;

function proveError(message, code, why, fix) {
  return Object.assign(new Error(message), { code, why, fix });
}

const text = (value) => String(value == null ? '' : value).trim();

function normPath(value) {
  return text(value).replace(/\\/g, '/').replace(/^\.\//, '');
}

// A repository-relative path: no absolute path, no `..`, no `.ai-engineering-loop/`.
function safeRelative(value) {
  const rel = normPath(value);
  if (!rel || rel.startsWith('/') || /^[a-z]:/i.test(rel)) return null;
  if (rel.split('/').some((part) => part === '..' || part === '')) return null;
  if (rel.startsWith('.ai-engineering-loop/')) return null;
  return rel;
}

function verificationText(rootDir) {
  try {
    return fs.readFileSync(path.join(rootDir, '.ai-engineering-loop', 'verification.md'), 'utf8');
  } catch {
    return '';
  }
}

// `- **formal_tier**: T2` in verification.md: the lowest Run tier at which a
// Goal that names forbidden transitions must bind a formal model.
function proveTier(rootDir) {
  const match = verificationText(rootDir).match(/\*\*formal_tier\*\*:\s*`?(off|T0|T1|T2)`?/i);
  if (!match || match[1].toLowerCase() === 'off') return null;
  return match[1].toUpperCase();
}

function tierApplies(tier, runTier) {
  return Boolean(tier && Object.hasOwn(TIER_ORDER, runTier) && TIER_ORDER[runTier] >= TIER_ORDER[tier]);
}

function proveCommandTemplate(rootDir) {
  return require('./verification-lanes.js').verificationCommands(rootDir).prove || null;
}

// ---------------------------------------------------------------------------
// Goal side: `verify.formal` on an acceptance criterion.

function formalOf(criterion) {
  const formal = criterion?.verify?.formal;
  return formal && typeof formal === 'object' && !Array.isArray(formal) ? formal : null;
}

function isFormal(criterion) {
  return Boolean(formalOf(criterion));
}

// Default files that state a model's properties, next to the model. They are
// sealed with the Goal when they exist at freeze, so an edit during the Run
// (a weakened invariant, a dropped theorem statement) shows as CONTRACT_CHANGED.
function defaultSealed(engine, model) {
  const base = model.replace(/\.[^./]+$/, '');
  if (engine === 'tla') return [`${base}.cfg`, `${base}.matrix`];
  if (engine === 'quint') return [`${base}.matrix`];
  if (engine === 'lean') return [`${base}.statements`];
  return [];
}

// Problems with the `verify.formal` blocks of a Goal (empty = valid).
function formalSpecProblems(contract) {
  const problems = [];
  const engines = new Map();
  (Array.isArray(contract?.acceptanceCriteria) ? contract.acceptanceCriteria : []).forEach((criterion, index) => {
    if (!criterion || typeof criterion !== 'object' || criterion.verify?.formal === undefined) return;
    const where = `acceptanceCriteria[${index}].verify.formal`;
    const formal = formalOf(criterion);
    if (!formal) {
      problems.push(`${where} must be an object`);
      return;
    }
    if (!ENGINES.includes(formal.engine)) problems.push(`${where}.engine must be one of ${ENGINES.join(', ')}`);
    const model = safeRelative(formal.model);
    if (!model) problems.push(`${where}.model must be a repository-relative path (no "..", not under .ai-engineering-loop/)`);
    if (!Array.isArray(formal.properties) || !formal.properties.length) {
      problems.push(`${where}.properties must name at least one property the model checks`);
    } else {
      for (const name of formal.properties) {
        if (!PROPERTY_NAME.test(String(name || ''))) problems.push(`${where}.properties has an invalid name: ${JSON.stringify(name)}`);
      }
      if (new Set(formal.properties).size !== formal.properties.length) problems.push(`${where}.properties lists a property twice`);
    }
    for (const field of ['reach', 'sealed']) {
      if (formal[field] === undefined) continue;
      if (!Array.isArray(formal[field])) {
        problems.push(`${where}.${field} must be an array`);
        continue;
      }
      for (const item of formal[field]) {
        if (field === 'sealed' ? !safeRelative(item) : !PROPERTY_NAME.test(String(item || ''))) {
          problems.push(`${where}.${field} has an invalid entry: ${JSON.stringify(item)}`);
        }
      }
    }
    const known = new Set(['engine', 'model', 'properties', 'reach', 'sealed']);
    for (const key of Object.keys(formal)) {
      if (!known.has(key)) problems.push(`${where}.${key} is not a known field (engine, model, properties, reach, sealed)`);
    }
    if (model && ENGINES.includes(formal.engine)) {
      const other = engines.get(model);
      if (other && other !== formal.engine) problems.push(`${where}: ${model} is bound with engine ${formal.engine} here and ${other} on another AC`);
      engines.set(model, formal.engine);
    }
  });
  if (contract?.formalWaiver !== undefined && (typeof contract.formalWaiver !== 'string' || !contract.formalWaiver.trim())) {
    problems.push('formalWaiver must be a non-empty string');
  }
  return problems;
}

// One target per model file: [{ model, engine, properties, reach, sealed, acs, source }]
function goalTargets(goal) {
  const byModel = new Map();
  for (const criterion of goal?.acceptanceCriteria || []) {
    const formal = formalOf(criterion);
    const model = formal && safeRelative(formal.model);
    if (!model || !ENGINES.includes(formal.engine)) continue;
    const target = byModel.get(model) || { model, engine: formal.engine, properties: [], reach: [], sealed: [], acs: [], source: 'goal' };
    for (const name of formal.properties || []) if (!target.properties.includes(name)) target.properties.push(name);
    for (const name of formal.reach || []) if (!target.reach.includes(name)) target.reach.push(name);
    for (const file of [...defaultSealed(formal.engine, model), ...(formal.sealed || []).map(safeRelative).filter(Boolean)]) {
      if (!target.sealed.includes(file)) target.sealed.push(file);
    }
    target.acs.push(criterion.id);
    byModel.set(model, target);
  }
  return [...byModel.values()];
}

// Formal proof rows from earlier Runs whose covered files this Run touches:
// they are re-proved like any stale proof, so they become targets too.
function ledgerTargets(rootDir, run) {
  let touched = [];
  try {
    touched = require('./proof-ledger.js').touchedRows(rootDir, run);
  } catch {
    return [];
  }
  const targets = [];
  for (const { row } of touched) {
    const formal = row.formal;
    const model = formal && safeRelative(formal.model);
    if (!model || !ENGINES.includes(formal.engine) || targets.some((item) => item.model === model)) continue;
    targets.push({
      model,
      engine: formal.engine,
      properties: Array.isArray(formal.properties) ? formal.properties.filter((name) => PROPERTY_NAME.test(String(name))) : [],
      reach: Array.isArray(formal.reach) ? formal.reach : [],
      sealed: defaultSealed(formal.engine, model),
      acs: [],
      rows: [row.id],
      source: 'ledger'
    });
  }
  return targets;
}

// Every target this Run must prove: the Goal's, then touched ledger rows'.
function runTargets(rootDir, run, goal) {
  const targets = goalTargets(goal);
  for (const target of ledgerTargets(rootDir, run)) {
    const existing = targets.find((item) => item.model === target.model);
    if (existing) {
      existing.rows = [...(existing.rows || []), ...target.rows];
      for (const name of target.properties) if (!existing.properties.includes(name)) existing.properties.push(name);
    } else {
      targets.push(target);
    }
  }
  // {base}: the revision the Run started from, for an adapter's baseline check.
  for (const target of targets) target.base = run?.startedRevision || '';
  return targets;
}

// Property files to seal at Goal freeze: those of the Goal's targets that exist.
function sealedFiles(rootDir, goal) {
  const files = new Set();
  for (const target of goalTargets(goal)) {
    for (const file of target.sealed) {
      try {
        if (fs.statSync(path.join(rootDir, file)).isFile()) files.add(file);
      } catch {
        // Not there at freeze: a new model, nothing to weaken yet.
      }
    }
  }
  return [...files].sort();
}

// ACs that rely on layer LF or the `formal` key without `verify.formal`: they
// are proven by an exit code only, so ael reports them as LF unaudited.
function unauditedAcs(goal) {
  return (goal?.acceptanceCriteria || [])
    .filter((criterion) => !isFormal(criterion) && (criterion?.verify?.layer === 'LF' || criterion?.verify?.key === 'formal'))
    .map((criterion) => criterion.id);
}

// GOAL_FORMAL_MISSING: at formal_tier and above, a Goal whose forbidden
// transitions were decided by a person binds at least one formal model or
// says why none applies (`formalWaiver`).
// goal draft: each forbidden transition the human decided on is an invariant.
// The suggestion assumes the model records `prevState` and `lastEvent` on
// every step, so each pair becomes a plain state invariant (checked on every
// state, mutation-testable) and its from-state a reach state (vacuity).
const identifier = (value) => String(value).replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1)).join('') || 'State';
const quoted = (value) => JSON.stringify(String(value));

function invariantSuggestions(goal) {
  const pairs = Array.isArray(goal?.forbiddenTransitions) ? goal.forbiddenTransitions.filter((pair) => text(pair?.from) && text(pair?.event)) : [];
  if (!pairs.length) return [];
  const bound = goalTargets(goal);
  const properties = new Set(bound.flatMap((target) => target.properties));
  const reach = new Set(bound.flatMap((target) => target.reach));
  return pairs.map((pair) => {
    const name = `No${identifier(pair.event)}From${identifier(pair.from)}`;
    const at = `At${identifier(pair.from)}`;
    return {
      from: pair.from,
      event: pair.event,
      property: name,
      reach: at,
      covered: properties.has(name),
      reachCovered: reach.has(at),
      tla: `${name} == ~(prevState = ${quoted(pair.from)} /\\ lastEvent = ${quoted(pair.event)})`,
      quint: `val ${name} = not(prevState == ${quoted(pair.from)} and lastEvent == ${quoted(pair.event)})`,
      reachTla: `${at} == state = ${quoted(pair.from)}`,
      reachQuint: `val ${at} = state == ${quoted(pair.from)}`
    };
  });
}

// What goal draft answers as formalHint: the suggestions not yet bound, and a
// verify.formal block to start from when no AC binds a model.
function invariantHint(goal) {
  const suggestions = invariantSuggestions(goal);
  const open = suggestions.filter((item) => !item.covered || !item.reachCovered);
  if (!open.length) return null;
  const bound = goalTargets(goal);
  const lines = open.map((item) => `${item.from} --${item.event}--> forbidden: property ${item.property}, reach ${item.reach}`);
  return {
    suggestions: open,
    ...(bound.length ? {} : {
      binding: {
        verify: {
          formal: {
            engine: 'tla',
            model: 'formal/<Name>.tla',
            properties: open.map((item) => item.property),
            reach: [...new Set(open.map((item) => item.reach))]
          }
        }
      }
    }),
    text: `${open.length} forbidden transition(s) read as invariants a model could check on every state: ${lines.join('; ')}. Record prevState and lastEvent on each step of the model; the tla and quint fields hold each definition. Advisory unless formal_tier applies.`
  };
}

function formalRequirementProblem(rootDir, goal, runTier) {
  const tier = proveTier(rootDir);
  if (!tierApplies(tier, runTier)) return null;
  if (!Array.isArray(goal?.forbiddenTransitions) || !goal.forbiddenTransitions.length) return null;
  if (goalTargets(goal).length) return null;
  if (text(goal?.formalWaiver)) return null;
  return {
    code: 'GOAL_FORMAL_MISSING',
    message: `Goal names forbidden transitions but binds no formal model (formal_tier: ${tier})`,
    why: `verification.md sets formal_tier ${tier}: a transition a person ruled out is an invariant, and tests only sample it. A frozen Goal cannot gain a formal binding later.`,
    fix: `Give the AC that covers the flow "verify": { "formal": { "engine": "tla", "model": "formal/<Name>.tla", "properties": [${invariantSuggestions(goal).map((item) => `"${item.property}"`).join(', ')}], "reach": [${[...new Set(invariantSuggestions(goal).map((item) => `"${item.reach}"`))].join(', ')}] } } (one invariant per forbidden transition, listed in details), or set "formalWaiver": "<why no model applies>" on the Goal. Then rerun \`goal draft\`.`,
    details: invariantSuggestions(goal).map((item) => `${item.tla}    (Quint: ${item.quint})`)
  };
}

// Recorded at freeze so a later edit of verification.md cannot change the rule.
// A recipe whose prove node has no `when` (recipe formal) always runs Prove,
// so a Goal that binds no model could never pass it: refuse that at freeze.
function recipeFormalProblem(rootDir, run, goal) {
  let plan;
  try {
    plan = require('./workflow-runtime.js').loadWorkflow(rootDir, run.runId).plan;
  } catch {
    return null;
  }
  const node = (plan.nodes || []).find((candidate) => candidate.type === 'prove');
  if (!node || node.when || goalTargets(goal).length) return null;
  return {
    code: 'GOAL_FORMAL_MISSING',
    message: `Recipe ${plan.recipe?.id || '(unknown)'} always runs Prove, but the Goal binds no formal model`,
    why: `The prove node '${node.id}' has no condition, so it can only pass on a complete formal result. A frozen Goal cannot gain a formal binding later.`,
    fix: 'Give an AC "verify": { "formal": { "engine": "tla", "model": "formal/<Name>.tla", "properties": ["<Invariant>"] } }, then rerun `goal draft`; or start the Run with a recipe whose prove node is conditional (default, high-risk).'
  };
}

// `formal` is what a recipe's prove node reads as `run.formal`: true when the
// frozen Goal binds at least one model. Touched formal proof rows are found
// only after the diff; the review and Judge gates enforce those either way.
function formalBindingAtFreeze(rootDir, run, goal) {
  const tier = proveTier(rootDir);
  return { tier: tier || 'off', required: tierApplies(tier, run?.tier?.current), formal: goalTargets(goal).length > 0 };
}

// ---------------------------------------------------------------------------
// Adapter: run the configured command and read its JSON.

// Split a command template like the CLI does for `--cmd` (no shell), then
// replace the placeholders, each as a whole token.
function splitTemplate(template) {
  const args = [];
  let current = '';
  let quote = null;
  let started = false;
  for (let i = 0; i < template.length; i += 1) {
    const ch = template[i];
    if (quote) {
      if (ch === quote) quote = null;
      // Inside double quotes a backslash escapes only `"` and `\`, so a
      // Windows path such as "C:\Program Files\node.exe" stays intact.
      else if (ch === '\\' && quote === '"' && (template[i + 1] === '"' || template[i + 1] === '\\')) current += template[++i];
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === '\'') {
      quote = ch;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) args.push(current);
      current = '';
      started = false;
      continue;
    }
    current += ch;
    started = true;
  }
  if (quote) throw proveError('The prove command in verification.md has an unclosed quote', 'PROVE_COMMAND_INVALID', 'The adapter command is split into arguments without a shell.', 'Fix the quoting of the `prove` line in .ai-engineering-loop/verification.md.');
  if (started) args.push(current);
  return args;
}

function expandCommand(template, target) {
  const tokens = splitTemplate(template);
  if (!tokens.length) throw proveError('The prove command in verification.md is empty', 'PROVE_COMMAND_INVALID', 'ael runs the adapter named there.', 'Set e.g. - **prove**: `ael-prove check {model} --engine {engine} --properties {properties} --json`.');
  if (!tokens.includes('{model}')) {
    throw proveError('The prove command must contain {model}', 'PROVE_COMMAND_INVALID', 'Each target is checked separately; the adapter needs to know which model.', 'Add {model} to the `prove` line, e.g. `ael-prove check {model} --engine {engine} --properties {properties} --json`.');
  }
  const values = {
    '{model}': target.model,
    '{engine}': target.engine,
    '{properties}': target.properties.join(','),
    '{reach}': target.reach.join(','),
    '{base}': target.base || ''
  };
  const args = tokens.map((token) => (Object.hasOwn(values, token) ? values[token] : token));
  return { file: args[0], args: args.slice(1), text: args.join(' ') };
}

function runAdapter(rootDir, target, template, { timeoutMs = DEFAULT_TIMEOUT_MS, spawn = spawnSync, env = process.env } = {}) {
  const command = expandCommand(template, target);
  const started = Date.now();
  const result = spawn(command.file, command.args, {
    cwd: rootDir,
    env: { ...env, AEL_PROVE: '1' },
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: MAX_STDOUT,
    shell: false
  });
  const timedOut = result.error?.code === 'ETIMEDOUT';
  return {
    command: command.text,
    exitCode: typeof result.status === 'number' ? result.status : null,
    durationMs: Date.now() - started,
    timedOut,
    spawnError: result.error && !timedOut ? String(result.error.code || result.error.message) : null,
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || '')
  };
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// Shape problems of an adapter's JSON (schemas/prove-result.schema.json).
function adapterShapeProblems(value) {
  const problems = [];
  if (!isObject(value)) return ['the adapter output is not a JSON object'];
  if (value.schemaVersion !== 1) problems.push('schemaVersion must be 1');
  if (!TARGET_STATUSES.includes(value.status)) problems.push(`status must be one of ${TARGET_STATUSES.join(', ')}`);
  if (value.properties !== undefined && !Array.isArray(value.properties)) problems.push('properties must be an array');
  for (const [index, entry] of (Array.isArray(value.properties) ? value.properties : []).entries()) {
    if (!isObject(entry) || !text(entry.name)) problems.push(`properties[${index}].name is required`);
    else if (!PROPERTY_STATUSES.includes(entry.status)) problems.push(`properties[${index}].status must be one of ${PROPERTY_STATUSES.join(', ')}`);
    if (isObject(entry) && entry.counterexample !== undefined) {
      if (!isObject(entry.counterexample) || !COUNTEREXAMPLE_LABELS.includes(entry.counterexample.label)) {
        problems.push(`properties[${index}].counterexample.label must be one of ${COUNTEREXAMPLE_LABELS.join(', ')}`);
      } else if (entry.counterexample.steps !== undefined && !Array.isArray(entry.counterexample.steps)) {
        problems.push(`properties[${index}].counterexample.steps must be an array`);
      }
    }
  }
  if (value.checks !== undefined && !isObject(value.checks)) problems.push('checks must be an object');
  for (const [name, check] of Object.entries(isObject(value.checks) ? value.checks : {})) {
    if (!CHECKS.includes(name)) problems.push(`checks.${name} is not a known check (${CHECKS.join(', ')})`);
    else if (!isObject(check) || !CHECK_STATUSES.includes(check.status)) problems.push(`checks.${name}.status must be one of ${CHECK_STATUSES.join(', ')}`);
  }
  if (value.approximations !== undefined && !Array.isArray(value.approximations)) problems.push('approximations must be an array');
  for (const [index, entry] of (Array.isArray(value.approximations) ? value.approximations : []).entries()) {
    if (!isObject(entry) || !APPROXIMATION_CLASSES.includes(entry.class)) problems.push(`approximations[${index}].class must be one of ${APPROXIMATION_CLASSES.join(', ')}`);
    else if (!text(entry.declaration) || !text(entry.location)) problems.push(`approximations[${index}] needs declaration and location`);
  }
  if (value.bounds !== undefined && !Array.isArray(value.bounds)) problems.push('bounds must be an array of strings');
  return problems;
}

function parseAdapterOutput(stdout) {
  const body = String(stdout || '').trim();
  if (!body) return { value: null, problems: ['the adapter printed nothing on stdout'] };
  let value;
  try {
    value = JSON.parse(body);
  } catch {
    return { value: null, problems: ['stdout is not one JSON object (diagnostics belong on stderr)'] };
  }
  return { value, problems: adapterShapeProblems(value) };
}

// `src/pay/refund.ts:30` or `src/pay/refund.ts:30-41`: the file exists and the line is in it.
function locationProblem(rootDir, location) {
  const match = /^(.+?):(\d+)(?:-(\d+))?$/.exec(text(location));
  if (!match) return `location ${JSON.stringify(location)} is not path:line`;
  const rel = safeRelative(match[1]);
  if (!rel) return `location ${location} is not a repository-relative path`;
  let lines;
  try {
    lines = fs.readFileSync(path.join(rootDir, rel), 'utf8').split('\n').length;
  } catch {
    return `location ${location}: ${rel} does not exist`;
  }
  const last = Number(match[3] || match[2]);
  if (Number(match[2]) < 1 || last < Number(match[2]) || last > lines) return `location ${location}: ${rel} has ${lines} line(s)`;
  return null;
}

const clip = (value, max = 400) => String(value == null ? '' : value).slice(0, max);

// What ael keeps from the adapter's JSON: bounded, no free-form payload.
function normalizeResult(value) {
  if (!isObject(value)) return null;
  const checks = {};
  for (const name of CHECKS) {
    const check = isObject(value.checks) ? value.checks[name] : null;
    if (isObject(check)) checks[name] = { status: check.status, ...(text(check.reason) ? { reason: clip(check.reason) } : {}) };
  }
  return {
    status: value.status,
    ...(text(value.engine) ? { engine: clip(value.engine, 40) } : {}),
    properties: (Array.isArray(value.properties) ? value.properties : []).slice(0, 200).filter(isObject).map((entry) => ({
      name: clip(entry.name, 128),
      status: entry.status,
      ...(isObject(entry.counterexample) ? {
        counterexample: {
          label: entry.counterexample.label,
          steps: (Array.isArray(entry.counterexample.steps) ? entry.counterexample.steps : []).slice(0, 50).map((step) => clip(step, 240))
        }
      } : {})
    })),
    checks,
    approximations: Array.isArray(value.approximations)
      ? value.approximations.slice(0, 200).filter(isObject).map((entry) => ({ class: entry.class, declaration: clip(entry.declaration, 160), location: clip(entry.location, 240), ...(text(entry.reason) ? { reason: clip(entry.reason) } : {}) }))
      : null,
    bounds: (Array.isArray(value.bounds) ? value.bounds : []).slice(0, 50).map((item) => clip(item, 240))
  };
}

// ael's own verdict on one target, from the adapter run and its JSON.
// problems: [{ code, detail }]; status: complete | incomplete | unavailable.
function evaluateTarget(rootDir, target, adapterRun) {
  const problems = [];
  const add = (code, detail) => problems.push({ code, detail });
  let result = null;
  const modelPath = path.join(rootDir, target.model);
  if (!fs.existsSync(modelPath)) add('FORMAL_MODEL_MISSING', `${target.model} does not exist`);
  if (adapterRun.timedOut) add('FORMAL_ADAPTER_OUTPUT', `the adapter timed out after ${adapterRun.durationMs} ms`);
  else if (adapterRun.spawnError) add('FORMAL_UNAVAILABLE', `the adapter could not start (${adapterRun.spawnError}); is it installed?`);
  else {
    const parsed = parseAdapterOutput(adapterRun.stdout);
    for (const detail of parsed.problems) add('FORMAL_ADAPTER_OUTPUT', detail);
    result = parsed.problems.length ? null : normalizeResult(parsed.value);
  }
  if (result) {
    if (result.status === 'unavailable' || adapterRun.exitCode === EXIT_UNAVAILABLE) {
      add('FORMAL_UNAVAILABLE', 'the adapter reports a required tool as unavailable');
    } else if (result.status === 'complete' && adapterRun.exitCode !== 0) {
      add('FORMAL_ADAPTER_OUTPUT', `the adapter says complete but exited ${adapterRun.exitCode}`);
    }
    // Every frozen property must be checked and hold.
    for (const name of target.properties) {
      const entry = result.properties.find((item) => item.name === name);
      if (!entry) add('FORMAL_PROPERTY', `${name}: not in the adapter output (removed or renamed?)`);
      else if (entry.status === 'unavailable') add('FORMAL_UNAVAILABLE', `${name}: not checked, a tool is unavailable`);
      else if (entry.status !== 'pass') add('FORMAL_PROPERTY', `${name}: ${entry.status}`);
    }
    for (const entry of result.properties) {
      if (entry.counterexample && BLOCKING_LABELS.includes(entry.counterexample.label)) {
        const steps = entry.counterexample.steps.length ? ` via ${entry.counterexample.steps.slice(0, 3).join(' -> ')}` : '';
        add('FORMAL_COUNTEREXAMPLE', `${entry.name}: counterexample ${entry.counterexample.label}${steps}`);
      }
    }
    for (const name of CHECKS) {
      const check = result.checks[name] || { status: 'not_checked' };
      const code = { vacuity: 'FORMAL_VACUOUS', mutations: 'FORMAL_MUTANT_MISSED', sync: 'FORMAL_STALE', baseline: 'FORMAL_WEAKENED', trace: 'FORMAL_TRACE_MISMATCH' }[name] || 'FORMAL_CHECK';
      if (check.status === 'pass') continue;
      if (check.status === 'unavailable') {
        add('FORMAL_UNAVAILABLE', `${name}: a tool is unavailable${check.reason ? ` (${check.reason})` : ''}`);
        continue;
      }
      if (check.status === 'not_required' && !ALWAYS_REQUIRED.includes(name)) {
        if (!text(check.reason)) add('FORMAL_CHECK', `${name}: not_required needs a reason`);
        continue;
      }
      add(code, `${name}: ${check.status}${check.reason ? ` (${check.reason})` : ''}`);
    }
    if (MODEL_ENGINES.includes(target.engine)) {
      if (!result.approximations) add('FORMAL_LEDGER', `${target.engine} models need an Approximations ledger (approximations[])`);
      else {
        if (!result.approximations.length) add('FORMAL_LEDGER', 'the Approximations ledger is empty');
        for (const entry of result.approximations) {
          const problem = locationProblem(rootDir, entry.location);
          if (problem) add('FORMAL_LEDGER', `${entry.declaration}: ${problem}`);
        }
      }
    }
  }
  const blocking = problems.filter((problem) => problem.code !== 'FORMAL_UNAVAILABLE');
  const status = !problems.length ? 'complete' : blocking.length ? 'incomplete' : 'unavailable';
  return { status, problems, result };
}

// ---------------------------------------------------------------------------
// prove.json

function proveFilePath(rootDir, runId) {
  const { runsDir } = require('./run-state.js');
  return path.join(runsDir(rootDir), runId, PROVE_FILE);
}

function readProveFile(rootDir, runId) {
  try {
    return JSON.parse(fs.readFileSync(proveFilePath(rootDir, runId), 'utf8'));
  } catch {
    return null;
  }
}

// prove.json when it belongs to this Run and its gated diff; else null.
function readProve(rootDir, run) {
  const value = readProveFile(rootDir, run.runId);
  const diffHash = run?.artifacts?.diff?.sha256;
  if (!value || !diffHash || value.runId !== run.runId || value.diffHash !== diffHash || !Array.isArray(value.targets)) return null;
  return value;
}

function hashModel(rootDir, file) {
  try {
    return sha256(fs.readFileSync(path.join(rootDir, file)));
  } catch {
    return null;
  }
}

// Run the adapter for every target (or one) and write prove.json.
function runProve(rootDir, run, goal, { only = null, timeoutMs, spawn, env, now = () => new Date(), onProgress = () => {} } = {}) {
  const diffHash = run?.artifacts?.diff?.sha256;
  if (!diffHash) {
    throw proveError('The Run has no gated diff yet', 'PROVE_NO_DIFF', 'prove.json is bound to the gated Maker diff, like mutation.json.', `Gate the change first: \`ael gate maker --from-git --run ${run.runId}\`, then \`ael verify --run ${run.runId}\`.`);
  }
  const all = runTargets(rootDir, run, goal);
  if (!all.length) {
    throw proveError('Nothing to prove: no AC binds verify.formal and no touched proof row is formal', 'PROVE_NO_TARGETS', 'Prove checks the formal models the frozen Goal (or an earlier formal proof) names.', 'Bind a model on an AC in the next Goal: "verify": { "formal": { "engine": "tla", "model": "formal/<Name>.tla", "properties": ["<Invariant>"] } }.');
  }
  const wanted = only ? normPath(only) : null;
  const targets = wanted ? all.filter((target) => target.model === wanted) : all;
  if (wanted && !targets.length) {
    throw proveError(`No prove target ${wanted}`, 'PROVE_TARGET_UNKNOWN', 'A target is a model file bound by the frozen Goal or by a touched formal proof row.', `ael prove plan --run ${run.runId}`);
  }
  const template = proveCommandTemplate(rootDir);
  if (!template) {
    throw proveError('No prove command in .ai-engineering-loop/verification.md', 'PROVE_NOT_CONFIGURED', 'ael ships no formal tool; it runs the adapter the project names and reads its JSON.', 'Add a line such as - **prove**: `ael-prove check {model} --engine {engine} --properties {properties} --json` (install the adapter separately), then `ael prove run`.');
  }
  const previous = readProve(rootDir, run);
  const results = [];
  for (const target of targets) {
    onProgress(`${target.model} (${target.engine})`);
    const adapterRun = runAdapter(rootDir, target, template, { timeoutMs, spawn, env });
    const verdict = evaluateTarget(rootDir, target, adapterRun);
    results.push({
      model: target.model,
      engine: target.engine,
      source: target.source,
      acs: target.acs,
      ...(target.rows ? { rows: target.rows } : {}),
      properties: target.properties,
      reach: target.reach,
      modelHash: hashModel(rootDir, target.model),
      command: adapterRun.command,
      exitCode: adapterRun.exitCode,
      durationMs: adapterRun.durationMs,
      status: verdict.status,
      problems: verdict.problems,
      result: verdict.result,
      checkedAt: now().toISOString()
    });
  }
  // `--target` re-runs one target; the others keep their result for this diff.
  const kept = (previous?.targets || []).filter((entry) => !results.some((item) => item.model === entry.model) && all.some((target) => target.model === entry.model));
  const value = { schemaVersion: 1, runId: run.runId, diffHash, recordedAt: now().toISOString(), targets: [...kept, ...results].sort((a, b) => a.model.localeCompare(b.model)) };
  const { atomicWriteJson } = require('./run-state.js');
  atomicWriteJson(proveFilePath(rootDir, run.runId), value);
  if (run.workflow) {
    const open = all.filter((target) => value.targets.find((entry) => entry.model === target.model)?.status !== 'complete');
    require('./workflow-runtime.js').settleProveNode(rootDir, {
      runId: run.runId,
      complete: open.length === 0,
      reason: open.length ? `prove incomplete: ${open.map((target) => target.model).join(', ')}` : null,
      now: now()
    });
  }
  return value;
}

// Prove results as verification-style records, so AC status, fail_once and
// the proof ledger treat a complete target like a passing LF check.
function proveRecords(rootDir, runId, diffHash) {
  const value = readProveFile(rootDir, runId);
  if (!value || !diffHash || value.runId !== runId || value.diffHash !== diffHash || !Array.isArray(value.targets)) return [];
  return value.targets.map((target) => ({
    command: recordCommand(target.model),
    key: 'prove',
    layer: 'LF',
    exitCode: target.status === 'complete' ? 0 : 1,
    timeoutStatus: 'COMPLETED',
    proveTarget: target.model,
    startTime: target.checkedAt,
    endTime: target.checkedAt
  }));
}

const PROBLEM_TITLES = Object.freeze({
  FORMAL_UNPROVEN: 'no prove result for the gated diff',
  FORMAL_UNAVAILABLE: 'a formal tool is unavailable, so the target is not checked',
  FORMAL_ADAPTER_OUTPUT: 'the prove adapter output cannot be trusted',
  FORMAL_MODEL_MISSING: 'a bound model file is missing',
  FORMAL_PROPERTY: 'a frozen property is missing or does not hold',
  FORMAL_COUNTEREXAMPLE: 'a counterexample reaches the shipped code',
  FORMAL_VACUOUS: 'a property may hold vacuously',
  FORMAL_MUTANT_MISSED: 'a property did not catch a planted bug',
  FORMAL_STALE: 'a model is stale against the code history',
  FORMAL_WEAKENED: 'a guarantee changed since the baseline',
  FORMAL_TRACE_MISMATCH: 'the code does not follow the model',
  FORMAL_LEDGER: 'the Approximations ledger is missing or wrong',
  FORMAL_CHECK: 'an integrity check did not pass'
});

// Problems that block Judge PASS: { code, title, problems: [strings], fix }.
function proveProblems(rootDir, run, goal) {
  const none = { problems: [] };
  if (require('./ablation.js').ablated(rootDir, 'prove', run.runId)) return none;
  const targets = runTargets(rootDir, run, goal);
  if (!targets.length) return none;
  const rerun = `ael prove run --run ${run.runId}`;
  const value = readProve(rootDir, run);
  if (!value) {
    const stale = readProveFile(rootDir, run.runId);
    return {
      code: 'FORMAL_UNPROVEN',
      title: PROBLEM_TITLES.FORMAL_UNPROVEN,
      problems: [`${PROVE_FILE} is ${stale ? 'bound to another diff' : 'missing'}; ${targets.length} target(s): ${targets.map((target) => target.model).join(', ')}`],
      fix: `Run \`${rerun}\`, then retry.`
    };
  }
  const lines = [];
  let first = null;
  for (const target of targets) {
    const entry = value.targets.find((item) => item.model === target.model);
    if (!entry) {
      first = first || 'FORMAL_UNPROVEN';
      lines.push(`${target.model}: not checked for this diff`);
      continue;
    }
    // Properties frozen after this prove.json was written (a ledger row) still count.
    const missing = target.properties.filter((name) => !(entry.properties || []).includes(name));
    if (missing.length) {
      first = first || 'FORMAL_UNPROVEN';
      lines.push(`${target.model}: ${missing.join(', ')} not part of the last prove run`);
    }
    if (entry.status === 'complete') continue;
    for (const problem of entry.problems || []) {
      first = first || problem.code;
      lines.push(`${target.model}: ${problem.code} ${problem.detail}`);
    }
    if (!(entry.problems || []).length) {
      first = first || 'FORMAL_CHECK';
      lines.push(`${target.model}: status ${entry.status}`);
    }
  }
  if (!lines.length) return none;
  const fixes = {
    FORMAL_UNAVAILABLE: `Install the tool the adapter names (\`ael prove plan --run ${run.runId}\` shows the command and adapter), then \`${rerun}\`. A missing tool is never a pass.`,
    FORMAL_COUNTEREXAMPLE: `Map the counterexample to the code (\`ael prove status --run ${run.runId}\` lists its steps), add a red test that reproduces it, fix the code, then \`${rerun}\`. A path that does not reproduce is labelled model-only by the adapter, never by editing the property.`,
    FORMAL_WEAKENED: 'Restore the guarantee in the model. Weakening it needs evidence (an intended contract change, a reviewer finding, a missed mutation or a witness) and a person: `contract reseal --run <id> --by "<name>" --reason "<evidence>"` for sealed property files.',
    FORMAL_VACUOUS: 'Give each property a witness (Lean), a reachable boundary state (TLA+ reach) or a reachable cover (Kani), so its hypotheses can actually hold.',
    FORMAL_MUTANT_MISSED: 'Strengthen the property so it rejects the planted bug, or add a mutation it does catch; never delete the mutation to pass.'
  };
  return {
    code: first,
    title: PROBLEM_TITLES[first] || PROBLEM_TITLES.FORMAL_CHECK,
    problems: lines,
    fix: fixes[first] || `Fix the listed problem(s) in the model, the code or the adapter setup, then \`${rerun}\`.`
  };
}

// For `ael prove plan` and `ael prove status`.
function proveSummary(rootDir, run, goal) {
  const targets = runTargets(rootDir, run, goal);
  const value = readProve(rootDir, run);
  const template = proveCommandTemplate(rootDir);
  return {
    runId: run.runId,
    configured: Boolean(template),
    command: template,
    tier: proveTier(rootDir) || 'off',
    bound: Boolean(value),
    unaudited: unauditedAcs(goal),
    targets: targets.map((target) => {
      const entry = value?.targets.find((item) => item.model === target.model) || null;
      let preview = null;
      if (template) {
        try {
          preview = expandCommand(template, target).text;
        } catch {
          preview = null;
        }
      }
      return {
        model: target.model,
        engine: target.engine,
        source: target.source,
        acs: target.acs,
        properties: target.properties,
        command: preview,
        status: entry ? entry.status : 'not_run',
        problems: entry?.problems || [],
        approximations: (entry?.result?.approximations || []).filter((item) => item.class !== 'exact'),
        counterexamples: (entry?.result?.properties || []).filter((item) => item.counterexample).map((item) => ({ property: item.name, ...item.counterexample })),
        bounds: entry?.result?.bounds || []
      };
    })
  };
}

module.exports = {
  ALWAYS_REQUIRED,
  APPROXIMATION_CLASSES,
  CHECKS,
  ENGINES,
  MODEL_ENGINES,
  PROVE_FILE,
  adapterShapeProblems,
  evaluateTarget,
  expandCommand,
  formalBindingAtFreeze,
  invariantHint,
  invariantSuggestions,
  recipeFormalProblem,
  formalOf,
  formalRequirementProblem,
  formalSpecProblems,
  goalTargets,
  isFormal,
  ledgerTargets,
  locationProblem,
  parseAdapterOutput,
  proveCommandTemplate,
  proveProblems,
  proveRecords,
  proveSummary,
  proveTier,
  readProve,
  recordCommand,
  runAdapter,
  runProve,
  runTargets,
  sealedFiles,
  splitTemplate,
  unauditedAcs
};
