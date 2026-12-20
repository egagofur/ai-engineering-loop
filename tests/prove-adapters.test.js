'use strict';

// The built-in prove adapters (Quint, Dafny, LemmaScript) against fake tools
// that print what the real ones print. The real tools are exercised by the
// last test when AEL_QUINT, AEL_DAFNY (+ AEL_DAFNY_SOLVER) and AEL_LSC name them.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { runAdapter, parseArgs } = require('../lib/prove-adapters/index.js');
const common = require('../lib/prove-adapters/common.js');
const quint = require('../lib/prove-adapters/quint.js');
const dafny = require('../lib/prove-adapters/dafny.js');

const NODE = `"${process.execPath}"`;
const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');

function git(root, ...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-adapter-'));
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'test');
  git(root, 'config', 'commit.gpgsign', 'false');
  fs.mkdirSync(path.join(root, 'src'));
  fs.mkdirSync(path.join(root, 'formal'));
  fs.writeFileSync(path.join(root, 'src', 'counter.js'), 'let x = 0;\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'init');
  return root;
}

const commit = (root) => {
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'change');
  return git(root, 'rev-parse', 'HEAD');
};

function header(root, extra = '') {
  return `// Source read at: ${git(root, 'rev-parse', 'HEAD')}\n// Source: src/counter.js\n// Approximations:\n// - exact x src/counter.js:1 the counter value\n${extra}`;
}

// Fake tools. A model that contains BUG fails every property (that is how a
// planted mutant is caught); fake.json next to the model sets the rest.
const FAKE_QUINT = `
const fs = require('fs');
const args = process.argv.slice(2);
const file = args[args.length - 1];
const text = fs.readFileSync(file, 'utf8');
const config = JSON.parse(fs.readFileSync(require('path').join(require('path').dirname(file), 'fake.json'), 'utf8'));
const flag = (name) => (args.find((arg) => arg.startsWith('--' + name + '=')) || '').split('=')[1];
const observation = flag('observation');
if (observation) {
  if ((config.reach || []).includes(observation)) { console.log('[observed] Observed ' + observation + ', which stopped the run (5ms).'); process.exit(0); }
  console.log('[not observed]'); process.exit(1);
}
const names = [flag('invariant'), flag('temporal')].filter(Boolean).join(',').split(',');
if (names.some((name) => !new RegExp('(val|def|temporal) ' + name + '\\\\b').test(text))) { console.error("error: [QNT404] Name not found"); process.exit(1); }
if (text.includes('BUG') || names.some((name) => (config.fail || []).includes(name))) {
  console.log('Error: Invariant q_inv is violated.\\nState 1: <Initial predicate>\\nx = 0\\n\\nState 2: <step line 4, col 1 to line 4, col 9 of module Counter>\\nx = 4\\n\\n[violation] Found an issue (5ms).');
  process.exit(1);
}
console.log('4 distinct states found, 0 states left on queue.\\n[ok] No violation found (5ms).');
`;

const FAKE_DAFNY = `
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
const file = args.find((arg) => arg.endsWith('.dfy'));
const text = fs.readFileSync(file, 'utf8');
const config = JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'fake.json'), 'utf8'));
const symbol = ((args.find((arg) => arg.startsWith('--filter-symbol=')) || '').split('=')[1] || '').replace(/\\.$/, '');
if (!new RegExp('(lemma|method|function) ' + symbol + '\\\\b').test(text)) { console.log('\\nDafny program verifier finished with 0 verified, 0 errors'); process.exit(0); }
if (text.includes('BUG') || (config.fail || []).includes(symbol)) {
  console.log(file + '(3,1): Error: a postcondition could not be proved on this return path\\n\\nDafny program verifier finished with 0 verified, 1 error');
  process.exit(4);
}
if ((config.vacuous || []).includes(symbol)) console.log(file + '(4,1): Warning: ensures clause proved using contradictory assumptions');
console.log('\\nDafny program verifier finished with 1 verified, 0 errors');
`;

const FAKE_LSC = `
const fs = require('fs');
const [command, , file] = process.argv.slice(2);
const text = fs.readFileSync(file, 'utf8');
if (command === 'check' && text.includes('DRIFT')) { console.log('WARNING: abs.dfy has modifications to generated lines (not additions-only):'); process.exit(1); }
if (text.includes('BUG')) { console.log('Dafny program verifier finished with 0 verified, 1 error'); process.exit(1); }
console.log('Running dafny verify...\\n\\nDafny program verifier finished with 1 verified, 0 errors');
`;

function fakeTool(root, name, source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-fake-tool-'));
  const file = path.join(dir, `${name}.js`);
  fs.writeFileSync(file, source);
  return `${NODE} "${file}"`;
}

function quintModel(root, { invariant = 'x >= 0 and x <= 3' } = {}) {
  fs.writeFileSync(path.join(root, 'formal', 'Counter.qnt'), `${header(root)}module Counter {\n  var x: int\n  action step = all { x < 3, x' = x + 1 }\n  val Bounded = ${invariant}\n  val AtTop = x == 3\n  temporal Settles = eventually(x == 3)\n}\n`);
  fs.writeFileSync(path.join(root, 'formal', 'fake.json'), JSON.stringify({ reach: ['AtTop'] }));
  fs.writeFileSync(path.join(root, 'formal', 'Counter.qnt.mutations.json'), JSON.stringify([{ name: 'overshoot', find: "x < 3, x' = x + 1", replace: "x < 4, x' = x + 1 // BUG" }]));
}

const adapter = (root, args, env = {}) => runAdapter(args, { cwd: root, env: { ...process.env, ...env } });

test('the adapter arguments are parsed like the prove line passes them', () => {
  assert.deepStrictEqual(parseArgs(['quint', 'm.qnt', '--properties', 'a,b', '--reach=', '--base', 'abc', '--json']), { positionals: ['quint', 'm.qnt'], properties: 'a,b', reach: '', base: 'abc' });
  assert.throws(() => parseArgs(['quint', '--bogus']), /unknown option --bogus/);
  const root = repo();
  assert.throws(() => adapter(root, ['tla', 'formal/X.tla', '--properties', 'P']), /TLA\+, Lean 4 and Kani use the separate ael-prove package/);
  assert.throws(() => adapter(root, ['quint', '../outside.qnt', '--properties', 'P']), /repository-relative/);
  assert.throws(() => adapter(root, ['quint', 'formal/Missing.qnt', '--properties', 'P']), /does not exist/);
});

test('the model header gives the source commit, files and the Approximations ledger', () => {
  const parsed = common.parseHeader('// Source read at: abcdef1\n// Source: src/a.ts, src/b.ts\n// Approximations:\n// - exact A src/a.ts:3 copied\n// - fuzzy B src/b.ts:9\nmodule M {}\n');
  assert.strictEqual(parsed.sourceReadAt, 'abcdef1');
  assert.deepStrictEqual(parsed.sources, ['src/a.ts', 'src/b.ts']);
  assert.deepStrictEqual(common.approximationsOf(parsed), [
    { class: 'exact', declaration: 'A', location: 'src/a.ts:3', reason: 'copied' },
    { class: 'divergent', declaration: 'B', location: 'src/b.ts:9', reason: 'unknown class "fuzzy" treated as divergent' }
  ]);
  const text = 'module M {\n  val Inv = x > 0\n    and y > 0\n  val Other = true\n}\n';
  assert.strictEqual(common.declarationBlock(text, 'Inv', ['val']), '  val Inv = x > 0\n    and y > 0');
  assert.strictEqual(quint.propertyKind('  temporal Live = eventually(p)\n', 'Live'), 'temporal');
  assert.deepStrictEqual(dafny.summaryOf('Dafny program verifier finished with 2 verified, 1 error'), { verified: 2, errors: 1 });
});

test('Quint: a complete result needs every property, a reached state, a killed mutant and fresh sources', () => {
  const root = repo();
  const base = git(root, 'rev-parse', 'HEAD');
  quintModel(root);
  commit(root);
  const tool = fakeTool(root, 'quint', FAKE_QUINT);
  const { value, exitCode } = adapter(root, ['quint', 'formal/Counter.qnt', '--properties', 'Bounded,Settles', '--reach', 'AtTop', '--base', base], { AEL_QUINT: tool });
  assert.strictEqual(value.status, 'complete', JSON.stringify(value.checks));
  assert.strictEqual(exitCode, 0);
  assert.deepStrictEqual(value.properties.map((item) => item.status), ['pass', 'pass']);
  assert.strictEqual(value.checks.mutations.reason, '1/1 mutants killed');
  assert.strictEqual(value.checks.vacuity.status, 'pass');
  assert.strictEqual(value.checks.sync.status, 'pass');
  assert.match(value.checks.baseline.reason, /new since/);
  assert.deepStrictEqual(value.approximations, [{ class: 'exact', declaration: 'x', location: 'src/counter.js:1', reason: 'the counter value' }]);
  // The repository is never written: no _apalache-out, no mutant left behind.
  assert.strictEqual(git(root, 'status', '--short'), '');
});

test('Quint: a weakened invariant, a stale source, a surviving mutant and an unreached state each fail', () => {
  const root = repo();
  quintModel(root);
  const base = commit(root);
  const tool = fakeTool(root, 'quint', FAKE_QUINT);
  quintModel(root, { invariant: 'x >= 0' });
  fs.writeFileSync(path.join(root, 'src', 'counter.js'), 'let x = 1;\n');
  fs.writeFileSync(path.join(root, 'formal', 'Counter.qnt.mutations.json'), JSON.stringify([{ name: 'harmless', find: 'val AtTop = x == 3', replace: 'val AtTop = x == 3 ' }]));
  const { value, exitCode } = adapter(root, ['quint', 'formal/Counter.qnt', '--properties', 'Bounded', '--reach', 'AtTop,Never', '--base', base], { AEL_QUINT: tool });
  assert.strictEqual(value.status, 'incomplete');
  assert.strictEqual(exitCode, 1);
  assert.match(value.checks.baseline.reason, /changed since .*: Bounded/);
  assert.match(value.checks.sync.reason, /changed since .*src\/counter\.js/);
  assert.match(value.checks.mutations.reason, /survived: harmless/);
  assert.match(value.checks.vacuity.reason, /Never \(not reached\)/);
});

test('Quint: a violated property carries the trace; no reach states and no mutants are failures, not passes', () => {
  const root = repo();
  quintModel(root);
  fs.writeFileSync(path.join(root, 'formal', 'fake.json'), JSON.stringify({ reach: [], fail: ['Bounded'] }));
  fs.rmSync(path.join(root, 'formal', 'Counter.qnt.mutations.json'));
  const tool = fakeTool(root, 'quint', FAKE_QUINT);
  const { value } = adapter(root, ['quint', 'formal/Counter.qnt', '--properties', 'Bounded,Nope'], { AEL_QUINT: tool });
  assert.deepStrictEqual(value.properties[0], { name: 'Bounded', status: 'fail', counterexample: { label: 'reachable', steps: ['Initial predicate: x = 0', 'step: x = 4'] } });
  assert.strictEqual(value.properties[1].status, 'not_checked');
  assert.match(value.checks.checker.reason, /Nope: no val, def or temporal Nope/);
  assert.match(value.checks.vacuity.reason, /no reach states/);
  assert.match(value.checks.mutations.reason, /no mutants declared/);
  assert.strictEqual(value.checks.baseline.status, 'not_required');
});

test('a missing tool is unavailable (exit 3), never a pass', () => {
  const root = repo();
  quintModel(root);
  const { value, exitCode } = adapter(root, ['quint', 'formal/Counter.qnt', '--properties', 'Bounded', '--reach', 'AtTop'], { AEL_QUINT: path.join(root, 'no-such-quint') });
  assert.strictEqual(value.status, 'unavailable');
  assert.strictEqual(exitCode, 3);
  assert.strictEqual(value.properties[0].status, 'unavailable');
});

test('Quint on a Java that is too old, or without Java, is unavailable (exit 3) with the reason, not a failed check', () => {
  const root = repo();
  quintModel(root);
  const java17 = fakeTool(root, 'quint-java17', `
console.error('Exception in thread "main" java.lang.UnsupportedClassVersionError: at/forsyte/apalache/tla/Tool has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0');
console.log('error: TLC error');
process.exit(1);
`);
  const old = adapter(root, ['quint', 'formal/Counter.qnt', '--properties', 'Bounded', '--reach', 'AtTop'], { AEL_QUINT: java17 });
  assert.strictEqual(old.value.status, 'unavailable');
  assert.strictEqual(old.exitCode, 3);
  assert.strictEqual(old.value.checks.checker.reason, "Java 17 is too old: Quint's Apalache needs Java 21 or newer; point JAVA_HOME and PATH at a JDK 21");
  assert.strictEqual(old.value.checks.mutations.status, 'unavailable');
  assert.match(quint.javaProblem('The operation couldn’t be completed. Unable to locate a Java Runtime.'), /Java was not found/);
  assert.strictEqual(quint.javaProblem('[ok] No violation found (5ms).'), null);
});

test('Dafny: each property is verified on its own, and a proof from contradictory assumptions is vacuous', () => {
  const root = repo();
  fs.writeFileSync(path.join(root, 'formal', 'Abs.dfy'), `${header(root)}function Abs(x: int): int { if x < 0 then -x else x }\nlemma AbsNonNeg(x: int) ensures Abs(x) >= 0 {}\nlemma AbsVac(x: int) requires x > 0 && x < 0 ensures Abs(x) == 7 {}\n`);
  fs.writeFileSync(path.join(root, 'formal', 'fake.json'), JSON.stringify({ vacuous: ['AbsVac'] }));
  fs.writeFileSync(path.join(root, 'formal', 'Abs.dfy.mutations.json'), JSON.stringify([{ name: 'no-negate', find: 'then -x else x', replace: 'then x else x /* BUG */' }]));
  const tool = fakeTool(root, 'dafny', FAKE_DAFNY);
  const good = adapter(root, ['dafny', 'formal/Abs.dfy', '--properties', 'AbsNonNeg'], { AEL_DAFNY: tool });
  assert.strictEqual(good.value.status, 'complete', JSON.stringify(good.value.checks));
  assert.strictEqual(good.value.checks.mutations.reason, '1/1 mutants killed');
  const bad = adapter(root, ['dafny', 'formal/Abs.dfy', '--properties', 'AbsNonNeg,AbsVac,Nope'], { AEL_DAFNY: tool });
  assert.strictEqual(bad.value.status, 'incomplete');
  assert.match(bad.value.checks.vacuity.reason, /contradictory assumptions: AbsVac/);
  assert.match(bad.value.checks.checker.reason, /Nope: no symbol named Nope was verified/);
});

test('LemmaScript: lsc check must confirm the .dfy still matches the TypeScript, and removed annotations are weakening', () => {
  const root = repo();
  const ts = '//@ verify\n//@ ensures \\result >= 0\nexport function abs(x: number): number {\n  if (x < 0) return -x;\n  return x;\n}\n';
  fs.writeFileSync(path.join(root, 'src', 'abs.ts'), ts);
  fs.writeFileSync(path.join(root, 'src', 'abs.dfy'), 'function abs(x: int): int { if x < 0 then -x else x }\nlemma abs_ensures(x: int) ensures abs(x) >= 0 {}\n');
  fs.writeFileSync(path.join(root, 'src', 'fake.json'), '{}');
  fs.writeFileSync(path.join(root, 'src', 'abs.ts.mutations.json'), JSON.stringify([{ name: 'no-negate', find: 'return -x;', replace: 'return x; // BUG' }]));
  const base = commit(root);
  const env = { AEL_LSC: fakeTool(root, 'lsc', FAKE_LSC), AEL_DAFNY: fakeTool(root, 'dafny', FAKE_DAFNY) };
  const good = adapter(root, ['lemmascript', 'src/abs.ts', '--properties', 'abs_ensures', '--base', base], env);
  assert.strictEqual(good.value.status, 'complete', JSON.stringify(good.value.checks));
  assert.strictEqual(good.value.checks.sync.status, 'pass');
  assert.strictEqual(good.value.checks.baseline.status, 'pass');
  assert.strictEqual(good.value.approximations, undefined);
  fs.writeFileSync(path.join(root, 'src', 'abs.ts'), ts.replace('//@ ensures \\result >= 0', '//@ ensures \\result >= -1 // DRIFT'));
  const bad = adapter(root, ['lemmascript', 'src/abs.ts', '--properties', 'abs_ensures', '--base', base], env);
  assert.strictEqual(bad.value.status, 'incomplete');
  assert.match(bad.value.checks.sync.reason, /no longer matches/);
  assert.match(bad.value.checks.baseline.reason, /removed or changed/);
  assert.strictEqual(git(root, 'status', '--short'), 'M src/abs.ts');
});

test('ael prove adapter prints only the result object and exits by status', () => {
  const root = repo();
  quintModel(root);
  const ok = spawnSync(process.execPath, [CLI, 'prove', 'adapter', 'quint', 'formal/Counter.qnt', '--properties', 'Bounded', '--reach', 'AtTop'], { cwd: root, encoding: 'utf8', env: { ...process.env, AEL_QUINT: fakeTool(root, 'quint', FAKE_QUINT) } });
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.strictEqual(JSON.parse(ok.stdout).status, 'complete');
  const usage = spawnSync(process.execPath, [CLI, 'prove', 'adapter', 'quint', 'formal/Counter.qnt'], { cwd: root, encoding: 'utf8' });
  assert.strictEqual(usage.status, 2);
  assert.strictEqual(usage.stdout, '');
  assert.match(usage.stderr, /--properties lists the frozen properties/);
});

// Real tools, only where the environment names them.
const REAL = { quint: process.env.AEL_QUINT, dafny: process.env.AEL_DAFNY, lsc: process.env.AEL_LSC };
const realTool = (value) => Boolean(value) && fs.existsSync(common.toolCommand(value, value).file);

test('real Quint, Dafny and LemmaScript when installed', { skip: !(realTool(REAL.quint) || realTool(REAL.dafny)) && 'set AEL_QUINT, AEL_DAFNY or AEL_LSC to run the real tools' }, () => {
  const root = repo();
  if (realTool(REAL.quint)) {
    fs.writeFileSync(path.join(root, 'formal', 'Counter.qnt'), `${header(root)}module Counter {\n  var x: int\n  action init = x' = 0\n  action step = any { all { x < 3, x' = x + 1 }, all { x == 3, x' = 0 } }\n  val Bounded = x >= 0 and x <= 3\n  val AtTop = x == 3\n}\n`);
    fs.writeFileSync(path.join(root, 'formal', 'Counter.qnt.mutations.json'), JSON.stringify([{ name: 'overshoot', find: "x < 3, x' = x + 1", replace: "x < 4, x' = x + 1" }]));
    const { value } = adapter(root, ['quint', 'formal/Counter.qnt', '--properties', 'Bounded', '--reach', 'AtTop']);
    assert.strictEqual(value.status, 'complete', JSON.stringify(value.checks));
  }
  if (realTool(REAL.dafny)) {
    fs.writeFileSync(path.join(root, 'formal', 'Abs.dfy'), `${header(root)}function Abs(x: int): int { if x < 0 then -x else x }\nlemma AbsNonNeg(x: int) ensures Abs(x) >= 0 {}\n`);
    fs.writeFileSync(path.join(root, 'formal', 'Abs.dfy.mutations.json'), JSON.stringify([{ name: 'no-negate', find: 'then -x else x', replace: 'then x else x' }]));
    const { value } = adapter(root, ['dafny', 'formal/Abs.dfy', '--properties', 'AbsNonNeg']);
    assert.strictEqual(value.status, 'complete', JSON.stringify(value.checks));
  }
  if (realTool(REAL.lsc) && realTool(REAL.dafny)) {
    fs.writeFileSync(path.join(root, 'src', 'abs.ts'), '//@ verify\n//@ ensures \\result >= 0\nexport function abs(x: number): number {\n  if (x < 0) return -x;\n  return x;\n}\n');
    fs.writeFileSync(path.join(root, 'src', 'abs.ts.mutations.json'), JSON.stringify([{ name: 'no-negate', find: 'return -x;', replace: 'return x;' }]));
    const lsc = common.toolCommand(REAL.lsc, REAL.lsc);
    const gen = common.runTool(lsc, ['gen', '--backend=dafny', 'src/abs.ts'], { cwd: root, env: { ...process.env, PATH: [path.dirname(REAL.dafny), process.env.AEL_DAFNY_SOLVER ? path.dirname(process.env.AEL_DAFNY_SOLVER) : '', process.env.PATH].join(path.delimiter) } });
    assert.strictEqual(gen.exitCode, 0, gen.output);
    const { value } = adapter(root, ['lemmascript', 'src/abs.ts', '--properties', 'abs_ensures']);
    assert.strictEqual(value.status, 'complete', JSON.stringify(value.checks));
  }
});
