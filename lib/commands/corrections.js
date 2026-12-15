'use strict';

// C3 (#218): `ael corrections [list] [--json]` and
// `ael corrections to-eval <C-id|K-id> [--json]`. The log is written by the
// commands that receive a human correction; nothing here edits it.

const { log, stageJsonError } = require('../cli/io.js');

function run({ cwd = process.cwd(), argv = process.argv } = {}) {
  const json = argv.includes('--json');
  const sub = argv[3] && !argv[3].startsWith('-') ? argv[3] : 'list';
  const lib = require('../corrections.js');
  try {
    if (sub === 'list') {
      const entries = lib.readCorrections(cwd);
      const repeated = lib.repeatedCorrections(cwd).map(({ id, kind, text, runIds }) => ({ id, kind, text, runIds }));
      if (json) {
        console.log(JSON.stringify({ ok: true, path: lib.FILE.split('\\').join('/'), count: entries.length, entries, repeated }));
        return;
      }
      if (!entries.length) {
        log.info('No corrections yet. Goal revisions, reopens, cancels, dismissals and follow-ups are recorded here.');
        return;
      }
      for (const entry of entries.slice(-20)) console.log(`${entry.id} ${entry.kind.padEnd(11)} ${entry.runId}  ${entry.text}`);
      for (const cluster of repeated) log.warn(`${cluster.id} repeated in ${cluster.runIds.length} Runs (${cluster.kind}): ${cluster.text}. Draft an eval: \`ael corrections to-eval ${cluster.id}\``);
      return;
    }
    if (sub === 'to-eval') {
      const id = argv[4] && !argv[4].startsWith('-') ? argv[4] : null;
      if (!id) throw Object.assign(new Error('corrections to-eval needs an id'), { code: 'INVALID_USAGE', why: 'The draft comes from one correction or one repeated group.', fix: 'ael corrections --json, then ael corrections to-eval <C-id|K-id>' });
      const result = lib.correctionToEval(cwd, id);
      if (json) console.log(JSON.stringify({ ok: true, ...result }));
      else log.success(`Draft eval case written to ${result.path}. Finish its task and oracle, then move it to evals/cases/.`);
      return;
    }
    throw Object.assign(new Error(`Unknown corrections subcommand: ${sub}`), { code: 'INVALID_USAGE', why: 'corrections has two subcommands.', fix: 'ael corrections [--json] | ael corrections to-eval <id>' });
  } catch (err) {
    stageJsonError(err, json, err.code || 'CORRECTIONS_FAILED');
  }
}

module.exports = { run };
