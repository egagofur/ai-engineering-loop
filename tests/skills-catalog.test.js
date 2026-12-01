'use strict';

// R-09: skills AEL ships but no longer installs are served on demand.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { listSkills, findSkills, showSkill, suggestSkills, loadCatalog } = require('../lib/skills-catalog.js');
const { EMIL_KOWALSKI_SKILLS } = require('../lib/sync-hosts.js');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'ai-engineering-loop.js');

test('every catalog skill points at shipped files and has a description', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const skill of loadCatalog()) {
    assert.ok(skill.description, `${skill.name} has a description`);
    for (const file of skill.files) {
      const rel = path.posix.join(skill.src, file);
      assert.ok(fs.existsSync(path.join(ROOT, rel)), rel);
      assert.ok(pkg.files.some((entry) => rel.startsWith(entry.replace(/\/$/, ''))), `${rel} is in package.json files`);
    }
  }
  const names = listSkills().map((skill) => skill.name);
  for (const skill of [...EMIL_KOWALSKI_SKILLS, 'backend-development', 'ael-spec', 'task-impact-inquiry', 'project-onboarding', 'ael-code-simplifier']) {
    assert.ok(names.includes(skill), `${skill} is servable`);
  }
});

test('find ranks by adapter, paths and whole-word task words', () => {
  assert.strictEqual(findSkills({ adapter: 'dot', task: 'change the order status' })[0].name, 'task-impact-inquiry');
  const ui = findSkills({ paths: ['web/src/Button.tsx'], task: 'add a hover state' });
  assert.strictEqual(ui[0].name, 'emil-design-eng');
  assert.match(ui[0].reasons.join(' '), /paths/);
  assert.strictEqual(findSkills({ paths: ['ios/App/List.swift'] })[0].name, 'write-swift');
  assert.strictEqual(findSkills({ paths: ['db/migrations/001.sql'] })[0].name, 'backend-development');
  assert.deepStrictEqual(findSkills({ task: 'make the build rapid' }), [], '"api" must not match inside "rapid"');
  assert.deepStrictEqual(findSkills({ paths: ['README.md'], task: 'fix a typo' }), []);
  assert.ok(findSkills({ task: 'animation transition easing spring motion' }, { limit: 0 }).length <= 3);
});

test('show prints a skill and a reference file; unknown names explain the fix', () => {
  const shown = showSkill('ael-spec', { file: 'references/spec-draft.md' });
  assert.match(shown.text, /Design Drafting/);
  assert.ok(shown.more.includes('SKILL.md'));
  assert.throws(() => showSkill('nope'), (err) => err.code === 'UNKNOWN_SKILL' && /skills list/.test(err.fix));
  assert.throws(() => showSkill('animate', { file: '../../package.json' }), (err) => err.code === 'UNKNOWN_SKILL_FILE');
});

test('suggestSkills reads the project adapter', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-skills-'));
  fs.mkdirSync(path.join(root, '.ai-engineering-loop'));
  fs.writeFileSync(path.join(root, '.ai-engineering-loop', 'adapter.md'), '- **adapter_type**: "dot"\n');
  assert.strictEqual(suggestSkills(root, { task: 'update invoice status' })[0].name, 'task-impact-inquiry');
  assert.deepStrictEqual(suggestSkills(path.join(root, 'missing'), {}), []);
});

test('CLI: skills list/find/show with --json', () => {
  const run = (args) => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, AEL_NO_AUTO_UPDATE: '1', AEL_NO_SETUP_HINT: '1' } });
  const list = JSON.parse(run(['skills', 'list', '--json']).stdout);
  assert.ok(list.skills.length >= 18);
  const found = JSON.parse(run(['skills', 'find', '--paths', 'a.swift', '--task', 'swiftui list', '--json']).stdout);
  assert.strictEqual(found.matches[0].name, 'write-swift');
  const shown = run(['skills', 'show', 'write-swift']);
  assert.strictEqual(shown.status, 0);
  assert.match(shown.stdout, /name: write-swift/);
  const bad = run(['skills', 'show', 'nope', '--json']);
  assert.notStrictEqual(bad.status, 0);
  assert.strictEqual(JSON.parse(bad.stdout).code, 'UNKNOWN_SKILL');
});

test('loop skill text names on-demand skills through `skills show`, never as installed skills', () => {
  const text = ['loop-risky.md', 'loop-commands.md'].map((file) => fs.readFileSync(path.join(ROOT, 'skill-src/ael/references', file), 'utf8')).join('\n');
  assert.match(text, /skills show task-impact-inquiry/);
  assert.match(text, /skills show project-onboarding/);
  assert.doesNotMatch(text, /load skill `(project-onboarding|task-impact-inquiry)`/);
  assert.match(text, /skills find --paths/);
});

test('run --json carries a skills field matched from the task', () => {
  const { execFileSync } = require('child_process');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-skills-run-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"p","scripts":{"test":"node -e 0"}}\n');
  execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: repo });
  const home = path.join(repo, '.home');
  fs.mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_NO_AUTO_UPDATE: '1', AEL_NO_SETUP_HINT: '1' };
  assert.strictEqual(spawnSync(process.execPath, [CLI, 'init'], { cwd: repo, env, encoding: 'utf8' }).status, 0);
  const started = spawnSync(process.execPath, [CLI, 'run', '--json', 'Add a toast when the order is saved'], { cwd: repo, env, encoding: 'utf8' });
  const body = JSON.parse(started.stdout.slice(started.stdout.search(/^\{/m)));
  assert.strictEqual(body.skills[0].name, 'ask-sonner');
  assert.match(body.skills[0].show, /skills show ask-sonner/);
});
