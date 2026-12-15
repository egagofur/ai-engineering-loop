'use strict';

// #221: the public with/without-ael benchmark. Runs both arms of `ael bench`
// on the hidden-check scenarios, writes one results file under bench/results/,
// validates those files, and renders the README table from the newest one so
// no number is typed by hand. The protocol is docs/benchmark.md.

const fs = require('fs');
const path = require('path');
const { runBench, benchHeadline } = require('../lib/bench.js');

const RESULTS_DIR = path.join('bench', 'results');
const PROTOCOL = 'docs/benchmark.md';
const KIND = 'ael-public-bench';
// Every scenario that carries hidden checks; the pass definition is theirs,
// never the agent's own claim.
const PUBLIC_SCENARIOS = Object.freeze(['t1-empty-state', 't1-list-pagination', 't2-auth-session', 't2-payment-idempotency']);
const MIN_REPEAT = 3;
const README_START = '<!-- bench:table:start -->';
const README_END = '<!-- bench:table:end -->';

function publicError(message, code = 'BENCH_PUBLIC') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function packageVersion() {
  return require('../package.json').version;
}

function slug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown';
}

function resultsFileName(results) {
  return `${results.date}-${slug(results.target.host)}-${slug(results.target.model)}${results.fixture ? '-fixture' : ''}.json`;
}

// Runs the AEL arm, then the control arm, on the same scenarios, host, model
// and repeat count. `fixture` marks a run on a fake host: such a file is
// valid but never feeds the README.
function runPublicBench(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const repeat = options.repeat == null ? MIN_REPEAT : options.repeat;
  const fixture = Boolean(options.fixture);
  if (!options.host || !options.model) throw publicError('bench:public needs --host and --model; the protocol pins both', 'BENCH_USAGE');
  if (!fixture && repeat < MIN_REPEAT) throw publicError(`the protocol needs --repeat ${MIN_REPEAT} or more per arm (got ${repeat})`, 'BENCH_USAGE');
  const scenarioIds = options.scenarioIds && options.scenarioIds.length ? options.scenarioIds : [...PUBLIC_SCENARIOS];
  const stamp = (options.now || new Date()).toISOString();
  const base = stamp.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const common = {
    rootDir,
    host: options.host,
    model: options.model,
    bin: options.bin,
    repeat,
    scenarioIds,
    home: options.home,
    scratchDir: options.scratchDir,
    timeoutMs: options.timeoutMs,
    onProgress: options.onProgress,
    env: options.env
  };
  const aelId = `public-${base}-ael`;
  const controlId = `public-${base}-control`;
  runBench({ ...common, benchId: aelId, env: { ...(options.env || {}), ...(options.aelEnv || {}) } });
  runBench({ ...common, benchId: controlId, control: true, env: { ...(options.env || {}), ...(options.controlEnv || {}) } });
  const headline = benchHeadline(rootDir, aelId, controlId);
  const results = {
    schemaVersion: 1,
    kind: KIND,
    date: stamp.slice(0, 10),
    aelVersion: packageVersion(),
    protocol: PROTOCOL,
    fixture,
    target: { host: headline.target.host, model: headline.target.model },
    repeat,
    scenarios: [...scenarioIds].sort(),
    sameScenarios: headline.sameScenarios,
    arms: { withAel: headline.withAel, withoutAel: headline.withoutAel },
    line: headline.line
  };
  const problems = validateResults(results);
  if (problems.length) throw publicError(`results failed validation: ${problems.join('; ')}`);
  return results;
}

function writeResults(rootDir, results) {
  const dir = path.join(rootDir, RESULTS_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, resultsFileName(results));
  fs.writeFileSync(file, `${JSON.stringify(results, null, 2)}\n`);
  const table = path.join(dir, resultsFileName(results).replace(/\.json$/, '.md'));
  fs.writeFileSync(table, `${renderTable(results, path.relative(rootDir, file).split(path.sep).join('/'))}\n`);
  return { file, table };
}

const isCount = (value) => Number.isInteger(value) && value >= 0;
const isCountOrNull = (value) => value === null || isCount(value);

function validateArm(name, arm, problems) {
  if (!arm || typeof arm !== 'object') {
    problems.push(`arms.${name} is required`);
    return;
  }
  if (typeof arm.benchId !== 'string' || !arm.benchId) problems.push(`arms.${name}.benchId is required`);
  for (const key of ['hiddenPassed', 'hiddenTotal', 'outsideScope', 'scenarios']) {
    if (!isCount(arm[key])) problems.push(`arms.${name}.${key} must be a whole number`);
  }
  for (const key of ['timeP50Ms', 'tokensP50']) {
    if (!isCountOrNull(arm[key])) problems.push(`arms.${name}.${key} must be a whole number or null (not reported)`);
  }
  if (isCount(arm.hiddenPassed) && isCount(arm.hiddenTotal) && arm.hiddenPassed > arm.hiddenTotal) problems.push(`arms.${name}.hiddenPassed is above hiddenTotal`);
  if (arm.hiddenTotal === 0) problems.push(`arms.${name} ran no hidden checks`);
}

// Mirrors schemas/bench-public-result.schema.json; returns problems, empty when valid.
function validateResults(results) {
  const problems = [];
  if (!results || typeof results !== 'object') return ['results must be an object'];
  if (results.schemaVersion !== 1) problems.push('schemaVersion must be 1');
  if (results.kind !== KIND) problems.push(`kind must be "${KIND}"`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(results.date || '')) problems.push('date must be YYYY-MM-DD');
  if (!/^\d+\.\d+\.\d+/.test(results.aelVersion || '')) problems.push('aelVersion must be a version');
  if (results.protocol !== PROTOCOL) problems.push(`protocol must be "${PROTOCOL}"`);
  if (typeof results.fixture !== 'boolean') problems.push('fixture must be true or false');
  if (!results.target || !results.target.host || !results.target.model) problems.push('target.host and target.model are required');
  if (!Number.isInteger(results.repeat) || results.repeat < 1) problems.push('repeat must be a positive whole number');
  else if (results.fixture === false && results.repeat < MIN_REPEAT) problems.push(`repeat must be ${MIN_REPEAT} or more for a published result`);
  if (!Array.isArray(results.scenarios) || !results.scenarios.length || results.scenarios.some((id) => typeof id !== 'string')) problems.push('scenarios must list scenario ids');
  if (results.sameScenarios !== true) problems.push('both arms must run the same scenarios');
  validateArm('withAel', results.arms && results.arms.withAel, problems);
  validateArm('withoutAel', results.arms && results.arms.withoutAel, problems);
  if (typeof results.line !== 'string' || !results.line) problems.push('line is required');
  return problems;
}

function readResults(file) {
  let results;
  try {
    results = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw publicError(`${file}: not valid JSON (${error.message})`);
  }
  return results;
}

function listResultFiles(rootDir) {
  const dir = path.join(rootDir, RESULTS_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith('.json')).sort().map((name) => path.join(dir, name));
}

// The newest published (non-fixture) results file, by date then name.
function newestResults(rootDir) {
  const rows = listResultFiles(rootDir)
    .map((file) => ({ file, results: readResults(file) }))
    .filter((row) => !validateResults(row.results).length && row.results.fixture === false)
    .sort((a, b) => a.results.date.localeCompare(b.results.date) || a.file.localeCompare(b.file));
  return rows.length ? rows[rows.length - 1] : null;
}

function formatTokens(value) {
  if (value == null) return 'not reported';
  if (value >= 1000) return `${Math.round(value / 100) / 10}k`;
  return String(value);
}

function formatTime(ms) {
  if (ms == null) return 'not reported';
  const seconds = Math.round(ms / 1000);
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
}

function renderTable(results, source) {
  const a = results.arms.withAel;
  const c = results.arms.withoutAel;
  const rows = [
    '| | Agent alone | Agent with ael |',
    '|---|---|---|',
    `| Hidden checks passed | ${c.hiddenPassed}/${c.hiddenTotal} | ${a.hiddenPassed}/${a.hiddenTotal} |`,
    `| Tokens per task (p50) | ${formatTokens(c.tokensP50)} | ${formatTokens(a.tokensP50)} |`,
    `| Time per task (p50) | ${formatTime(c.timeP50Ms)} | ${formatTime(a.timeP50Ms)} |`,
    `| Scenario runs with edits outside the task | ${c.outsideScope} | ${a.outsideScope} |`
  ];
  const note = `Source: [${source}](${source}) (${results.target.host}/${results.target.model}, ${results.repeat} run(s) per scenario per arm, ${results.date}, ael ${results.aelVersion}). Protocol: [${PROTOCOL}](${PROTOCOL}).`;
  return `${rows.join('\n')}\n\n${note}${results.fixture ? '\n\nFixture run on a fake host: not a published result.' : ''}`;
}

// Replaces the block between the README markers; returns null when the README
// has no markers.
function readmeWithTable(readme, table) {
  const start = readme.indexOf(README_START);
  const end = readme.indexOf(README_END);
  if (start === -1 || end === -1 || end < start) return null;
  return `${readme.slice(0, start + README_START.length)}\n${table}\n${readme.slice(end)}`;
}

// Validates every results file and, when the README carries the markers,
// that its table is the one generated from the newest published file.
function checkResults(rootDir) {
  const problems = [];
  for (const file of listResultFiles(rootDir)) {
    const rel = path.relative(rootDir, file).split(path.sep).join('/');
    let results;
    try {
      results = readResults(file);
    } catch (error) {
      problems.push(error.message);
      continue;
    }
    for (const problem of validateResults(results)) problems.push(`${rel}: ${problem}`);
    if (!validateResults(results).length && path.basename(file) !== resultsFileName(results)) problems.push(`${rel}: name should be ${resultsFileName(results)}`);
  }
  const readmePath = path.join(rootDir, 'README.md');
  if (fs.existsSync(readmePath)) {
    const readme = fs.readFileSync(readmePath, 'utf8');
    const newest = newestResults(rootDir);
    if (newest) {
      const source = path.relative(rootDir, newest.file).split(path.sep).join('/');
      const expected = readmeWithTable(readme, renderTable(newest.results, source));
      if (expected !== null && expected !== readme) problems.push(`README.md: the benchmark table differs from ${source}; run \`npm run bench:public -- table --readme\``);
    }
  }
  return problems;
}

module.exports = {
  KIND,
  MIN_REPEAT,
  PROTOCOL,
  PUBLIC_SCENARIOS,
  README_END,
  README_START,
  RESULTS_DIR,
  checkResults,
  listResultFiles,
  newestResults,
  readResults,
  readmeWithTable,
  renderTable,
  resultsFileName,
  runPublicBench,
  validateResults,
  writeResults
};
