'use strict';

// C1 (#219): atom-level skill ablation for the maintainer bench. Removal only
// ever touches the sandbox copy a bench host reads; the sweep is cached and
// advisory; real Runs refuse the flag.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const atoms = require('../lib/skill-atoms.js');
const sweep = require('../lib/skill-sweep.js');
const { runBench } = require('../lib/bench.js');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'ai-engineering-loop.js');
const FAKE = path.join(__dirname, 'fixtures', 'fake-host.js');
const SKILL_DIR = path.join(ROOT, atoms.SKILL_DIR);

function tinySkill() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-atoms-'));
  const skill = path.join(dir, 'skill');
  fs.mkdirSync(path.join(skill, 'references'), { recursive: true });
  fs.writeFileSync(path.join(skill, 'SKILL.md'), [
    '---', 'name: ael', '---', '<!-- generated -->', '# Loop', '', 'Intro line.', '',
    '## Alpha', '', '- Rule one', '  continues here.', '- Rule two', '',
    '## Beta', '', 'Beta paragraph.', '', '```', 'code block', '```', ''
  ].join('\n'));
  fs.writeFileSync(path.join(skill, 'references', 'loop-x.md'), '# X\n\n## Gamma\n\nGamma text.\n\n## Delta\n\nDelta text.\n');
  return { dir, skill };
}

test('atom ids survive whitespace changes and change with the words', () => {
  const a = atoms.parseSkill('## H\n\n- Keep  the\n  gate on.\n', 'f');
  const b = atoms.parseSkill('## H\n\n- Keep the gate on.\n', 'f');
  const c = atoms.parseSkill('## H\n\n- Keep the gate off.\n', 'f');
  assert.equal(a.sections[0].atoms[0].id, b.sections[0].atoms[0].id);
  assert.notEqual(b.sections[0].atoms[0].id, c.sections[0].atoms[0].id);
  assert.match(a.sections[0].atoms[0].id, /^a[0-9a-f]{10}$/);
});

test('parse splits sections and atoms; frontmatter and the generated marker are not atoms', () => {
  const { skill } = tinySkill();
  const parsed = atoms.parseSkill(fs.readFileSync(path.join(skill, 'SKILL.md'), 'utf8'), 'SKILL');
  assert.deepEqual(parsed.sections.map((section) => section.heading), ['Loop', 'Alpha', 'Beta']);
  const alpha = parsed.sections.find((section) => section.heading === 'Alpha');
  assert.deepEqual(alpha.atoms.map((atom) => atom.kind), ['item', 'item']);
  assert.match(alpha.atoms[0].text, /continues here/);
  assert.deepEqual(parsed.sections.find((section) => section.heading === 'Beta').atoms.map((atom) => atom.kind), ['paragraph', 'code']);
  assert.ok(!parsed.sections.some((section) => section.atoms.some((atom) => /name: ael|generated/.test(atom.text))));
  // The shipped skill parses too.
  const listed = atoms.listAtoms(SKILL_DIR);
  assert.ok(listed.find((file) => file.file === 'SKILL'));
  assert.ok(listed.reduce((sum, file) => sum + file.sections.reduce((n, section) => n + section.atoms.length, 0), 0) > 50);
});

test('removal: whole file, one section, one atom; unknown targets fail with the known names', () => {
  const { skill } = tinySkill();
  const text = fs.readFileSync(path.join(skill, 'SKILL.md'), 'utf8');
  const section = atoms.resolveTarget(skill, 'SKILL#Alpha');
  assert.equal(section.kind, 'section');
  const noAlpha = atoms.removeFromText(text, [section]);
  assert.ok(!noAlpha.includes('## Alpha') && !noAlpha.includes('Rule two'));
  assert.ok(noAlpha.includes('## Beta') && noAlpha.includes('Intro line.'));

  const ruleOne = atoms.parseSkill(text, 'SKILL').sections.find((item) => item.heading === 'Alpha').atoms[0];
  const atom = atoms.resolveTarget(skill, `atom:${ruleOne.id}`);
  assert.equal(atom.kind, 'atom');
  const noRule = atoms.removeFromText(text, [atom]);
  assert.ok(!noRule.includes('Rule one') && !noRule.includes('continues here') && noRule.includes('Rule two'));

  assert.equal(atoms.resolveTarget(skill, 'loop-x').kind, 'file');
  assert.equal(atoms.removeFromText('anything', [atoms.resolveTarget(skill, 'loop-x')]), '');

  for (const bad of ['nope', 'SKILL#Nope', 'atom:a0000000000']) {
    assert.throws(() => atoms.resolveTarget(skill, bad), (err) => err.code === 'BENCH_USAGE' && /SKILL, loop-x|Alpha|list-atoms/.test(`${err.message} ${err.fix}`));
  }
});

test('bench --without-section: the sandbox skill lacks the section, the package skill and skill-src keep it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-bench-section-'));
  const root = path.join(dir, 'project');
  const home = path.join(dir, 'home');
  fs.mkdirSync(root);
  fs.mkdirSync(home);
  const probe = path.join(dir, 'probe.json');
  const before = fs.readFileSync(path.join(ROOT, 'skill-src', 'ael', 'SKILL.template.md'), 'utf8');
  const result = runBench({
    rootDir: root,
    scratchDir: dir,
    home,
    host: 'grok',
    model: 'fake-model',
    bin: FAKE,
    scenarioIds: ['t1-empty-state'],
    timeoutMs: 120000,
    benchId: 'section-cut',
    withoutSections: ['SKILL#Host rules'],
    onProgress: () => {},
    env: { AEL_FAKE_HOST_PROFILE: 'compliant', AEL_BENCH_PROBE: probe }
  });
  const seen = JSON.parse(fs.readFileSync(probe, 'utf8'));
  const texts = Object.values(seen.skillTexts);
  assert.ok(texts.length, 'the host got a skill');
  for (const text of texts) {
    assert.ok(!text.includes('## Host rules'), 'removed in the sandbox copy');
    assert.ok(text.includes('## Commands'), 'the rest of the skill is still there');
  }
  assert.ok(fs.readFileSync(path.join(SKILL_DIR, 'SKILL.md'), 'utf8').includes('## Host rules'));
  assert.equal(fs.readFileSync(path.join(ROOT, 'skill-src', 'ael', 'SKILL.template.md'), 'utf8'), before);
  assert.ok(before.includes('## Host rules'));
  assert.deepEqual(result.ablation.withoutSections.map((item) => [item.spec, item.kind, item.file, item.heading]), [['SKILL#Host rules', 'section', 'SKILL', 'Host rules']]);
  const report = fs.readFileSync(path.join(result.directory, 'report.md'), 'utf8');
  assert.match(report, /Skill text removed \(sandbox copy only\): `SKILL#Host rules`/);
  const log = JSON.parse(fs.readFileSync(path.join(root, '.ai-engineering-loop', 'simplification-log.json'), 'utf8'));
  assert.deepEqual(log.entries.at(-1).withoutSections, ['SKILL#Host rules']);

  assert.throws(() => runBench({ rootDir: root, scratchDir: dir, home, host: 'grok', model: 'fake-model', bin: FAKE, scenarioIds: ['t1-empty-state'], control: true, withoutSections: ['SKILL#Host rules'], onProgress: () => {} }), (err) => err.code === 'BENCH_USAGE');
  assert.throws(() => runBench({ rootDir: root, scratchDir: dir, home, host: 'grok', model: 'fake-model', bin: FAKE, scenarioIds: ['t1-empty-state'], withoutSections: ['SKILL#No such heading'], onProgress: () => {} }), (err) => err.code === 'BENCH_USAGE');
});

test('a real Run refuses --without-section and --without', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-run-section-'));
  spawnSync('git', ['init', '-q'], { cwd: dir });
  for (const flag of ['--without-section', '--without']) {
    const out = spawnSync(process.execPath, [CLI, 'run', flag, 'SKILL', 'Add CSV export', '--json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AEL_HOME: path.join(dir, 'home') } });
    assert.equal(out.status, 1);
    const body = JSON.parse(out.stdout.trim().split('\n').pop());
    assert.equal(body.code, 'BENCH_ONLY');
    assert.ok(!fs.existsSync(path.join(dir, '.ai-engineering-loop', 'runs')), 'no Run started');
  }
});

test('sweep: prune candidates rank first, unmoved targets stop after two repeats, the cache skips known cells', () => {
  const { dir, skill } = tinySkill();
  const calls = [];
  // Canned outcomes: dropping loop-x saves tokens and costs nothing; dropping
  // SKILL hurts, and inside SKILL only Alpha matters.
  const runOne = (targets) => {
    calls.push(targets.map((target) => target.spec).join(','));
    const spec = targets[0]?.spec || '';
    if (!spec) return { complianceRate: 1, tokens: 1000 };
    if (spec === 'loop-x') return { complianceRate: 1, tokens: 700 };
    if (spec === 'SKILL' || spec === 'SKILL#Alpha') return { complianceRate: 0.5, tokens: 900 };
    if (spec === 'SKILL#Beta') return { complianceRate: 1, tokens: 950 };
    return { complianceRate: 1, tokens: 1000 };
  };
  const first = sweep.runSweep({ rootDir: dir, skillDir: skill, level: 'section', repeat: 3, runOne, key: { host: 'fake' } });
  const bySpec = Object.fromEntries(first.rows.map((row) => [row.spec, row]));
  assert.equal(bySpec['loop-x'].verdict, 'prune candidate');
  assert.equal(bySpec['loop-x'].deltaTokens, -300);
  assert.equal(bySpec.SKILL.verdict, 'keep');
  assert.equal(bySpec['SKILL#Alpha'].deltaCompliance, -0.5);
  assert.equal(bySpec['SKILL#Beta'].verdict, 'prune candidate');
  // Sections are measured only inside the file whose removal moved compliance.
  assert.ok(!first.rows.some((row) => row.spec.startsWith('loop-x#')));
  // Early stop: loop-x matched the baseline twice, so its third repeat never ran.
  assert.equal(bySpec['loop-x'].repeats, 2);
  assert.equal(bySpec['loop-x'].earlyStop, true);
  assert.equal(bySpec.SKILL.repeats, 3);
  // Ranking: prune candidates first by token saving, then the most harmful.
  assert.deepEqual(first.rows.slice(0, 2).map((row) => row.spec), ['loop-x', 'SKILL#Beta']);
  assert.equal(bySpec['SKILL#Loop'].verdict, 'no effect measured');
  assert.deepEqual(first.rows.slice(-2).map((row) => row.verdict), ['keep', 'keep']);
  assert.deepEqual(first.rows.slice(-2).map((row) => row.spec).sort(), ['SKILL', 'SKILL#Alpha']);
  assert.match(sweep.formatSweep(first), /prune candidate/);
  assert.ok(first.stats.ran > 0);

  const ranBefore = calls.length;
  const second = sweep.runSweep({ rootDir: dir, skillDir: skill, level: 'section', repeat: 3, runOne, key: { host: 'fake' } });
  assert.equal(calls.length, ranBefore, 'every cell came from the cache');
  assert.equal(second.stats.ran, 0);
  assert.deepEqual(second.rows.map((row) => row.spec), first.rows.map((row) => row.spec));

  // Editing a section's text invalidates only that section's cells.
  fs.writeFileSync(path.join(skill, 'SKILL.md'), fs.readFileSync(path.join(skill, 'SKILL.md'), 'utf8').replace('Beta paragraph.', 'Beta paragraph, edited.'));
  const third = sweep.runSweep({ rootDir: dir, skillDir: skill, level: 'section', repeat: 3, runOne, key: { host: 'fake' } });
  assert.ok(third.stats.ran > 0 && third.stats.ran < first.stats.ran);
  assert.throws(() => sweep.runSweep({ rootDir: dir, skillDir: skill, level: 'word', runOne }), (err) => err.code === 'BENCH_USAGE');
});

test('audit-static lists atoms in sections no recorded violation names, largest first', () => {
  const { dir, skill } = tinySkill();
  const benchDir = path.join(dir, '.ai-engineering-loop', 'bench', 'b1');
  fs.mkdirSync(benchDir, { recursive: true });
  fs.writeFileSync(path.join(benchDir, 'results.json'), JSON.stringify({ instructionViolations: [{ type: 'x', count: 1, skill: 'skill-src/ael/SKILL.template.md', heading: 'Alpha' }] }));
  const audit = sweep.auditStatic(dir, skill);
  assert.equal(audit.benches, 1);
  assert.deepEqual(audit.namedSections, ['SKILL#alpha']);
  assert.ok(!audit.candidates.some((item) => item.heading === 'Alpha'));
  assert.ok(audit.candidates.some((item) => item.heading === 'Beta'));
  const sizes = audit.candidates.map((item) => item.chars);
  assert.deepEqual(sizes, [...sizes].sort((a, b) => b - a));

  const out = spawnSync(process.execPath, [CLI, 'bench', 'audit-static', '--json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AEL_HOME: path.join(dir, 'home') } });
  assert.equal(out.status, 0, out.stderr);
  assert.ok(JSON.parse(out.stdout).candidates.length > 10);
  const listed = spawnSync(process.execPath, [CLI, 'bench', '--list-atoms', '--files', 'loop-maker', '--json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AEL_HOME: path.join(dir, 'home') } });
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout).files.map((file) => file.file), ['loop-maker']);
});
