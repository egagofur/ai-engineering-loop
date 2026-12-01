'use strict';

// R-09: `ael skills list|find|show`. Read-only, no approval.

const { argValue, repeatedArg, parsePositiveIntegerArg, stageJsonError } = require('../cli/io.js');

function run({ cwd = process.cwd(), argv = process.argv } = {}) {
  const json = argv.includes('--json');
  const sub = argv[3] && !argv[3].startsWith('--') ? argv[3] : 'list';
  const catalog = require('../skills-catalog.js');
  try {
    if (sub === 'list') {
      const skills = catalog.listSkills();
      if (json) console.log(JSON.stringify({ ok: true, skills }, null, 2));
      else for (const skill of skills) console.log(`${skill.name.padEnd(30)} ${skill.pack.padEnd(8)} ${String(skill.description || '').slice(0, 100)}`);
      return;
    }
    if (sub === 'find') {
      const paths = repeatedArg('--paths', argv).flatMap((value) => String(value).split(',')).map((value) => value.trim()).filter(Boolean);
      const task = argValue('--task', argv) || '';
      const adapter = argValue('--adapter', argv) || catalog.projectAdapter(cwd);
      const limitValue = argValue('--limit', argv);
      const matches = catalog.findSkills({ paths, task, adapter, limit: limitValue == null ? 3 : parsePositiveIntegerArg('--limit', limitValue) });
      if (json) console.log(JSON.stringify({ ok: true, adapter, matches }, null, 2));
      else if (!matches.length) console.log('No skill matches. Work without one, or `skills list` to browse.');
      else for (const match of matches) console.log(`${match.name} (${match.reasons.join('; ')}): ${match.show}`);
      return;
    }
    if (sub === 'show') {
      const name = argv[4] && !argv[4].startsWith('--') ? argv[4] : null;
      if (!name) throw Object.assign(new Error('skills show needs a skill name'), { code: 'INVALID_USAGE', why: 'show prints one skill.', fix: 'ai-engineering-loop skills list' });
      const shown = catalog.showSkill(name, { file: argValue('--file', argv) || 'SKILL.md', section: argValue('--section', argv) });
      if ((argValue('--file', argv) || 'SKILL.md') === 'SKILL.md') {
        let runId = null;
        try {
          runId = require('../run-state.js').getCurrentRun(cwd)?.runId || null;
        } catch {
          runId = null;
        }
        require('../proposals.js').recordSkillUse(require('../sync-hosts.js').homeDir(), { rootDir: cwd, name, runId });
      }
      if (json) console.log(JSON.stringify({ ok: true, ...shown }, null, 2));
      else {
        process.stdout.write(`${shown.text}\n`);
        if (shown.more.length) console.log(`\n(More files: ${shown.more.map((file) => `skills show ${name} --file ${file}`).join(', ')})`);
      }
      return;
    }
    throw Object.assign(new Error(`Unknown skills subcommand "${sub}"`), { code: 'INVALID_USAGE', why: 'skills has list, find and show.', fix: 'ai-engineering-loop skills find --paths <files> --task "<task>"' });
  } catch (err) {
    stageJsonError(err, json, err.code || 'SKILLS_FAILED');
  }
}

module.exports = { run };
