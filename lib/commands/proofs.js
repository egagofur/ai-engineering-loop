'use strict';

// P-01: `ael proofs status|cover|retire|track`. The ledger itself is written only by
// `gate delivery` (lib/proof-ledger.js); nothing here marks a row fresh.

const { argValue, log, stageJsonError } = require('../cli/io.js');

const FIX_STALE = 'Change the code back, or re-prove it in a Run whose diff touches the file: `gate judge` asks for the row\'s command and delivery re-hashes it. `ael proofs retire <row> --reason "<why>"` if the behaviour is gone.';

function printStatus(status) {
  if (!status.rows.length) {
    log.info('No proofs yet. Delivered Runs add one row per AC proven by a command.');
    return;
  }
  for (const row of status.rows) {
    const flag = row.neverFailed ? ` [never-failed: ${row.failedOnce}]` : '';
    const detail = row.status === 'fresh' ? '' : ` (${[...row.changed, ...row.missing.map((file) => `${file} deleted`)].join(', ')})`;
    const say = row.status === 'fresh' ? log.success : log.warn;
    say(`${row.status.padEnd(7)} ${row.id}  ${row.command}${flag}${detail}`);
  }
  const s = status.summary;
  console.log(`${s.total} proof(s): ${s.fresh} fresh, ${s.stale} stale, ${s.missing} missing, ${s.neverFailed} never seen failing, ${s.retired} retired`);
}

function run({ cwd = process.cwd(), argv = process.argv } = {}) {
  const json = argv.includes('--json');
  const sub = argv[3] && !argv[3].startsWith('-') ? argv[3] : 'status';
  const ledger = require('../proof-ledger.js');
  try {
    if (sub === 'status') {
      const status = ledger.ledgerStatus(cwd);
      const bad = status.summary.stale + status.summary.missing;
      if (json) console.log(JSON.stringify({ ok: !(argv.includes('--check') && bad), ...status }));
      else {
        printStatus(status);
        if (bad) console.log(`FIX: ${FIX_STALE}`);
      }
      if (argv.includes('--check') && bad) process.exitCode = 1;
      return;
    }
    if (sub === 'cover') {
      const file = argv[4] && !argv[4].startsWith('-') ? argv[4] : null;
      if (!file) throw Object.assign(new Error('proofs cover needs a path'), { code: 'INVALID_USAGE', why: 'cover answers which proofs guard one file.', fix: 'ael proofs cover src/split.js' });
      const rows = ledger.coverQuery(cwd, file);
      if (json) console.log(JSON.stringify({ ok: true, path: file, rule: rows.length > 0, rows }));
      else if (!rows.length) console.log(`NO RULE: no delivered proof covers ${file}. A change here should state its AC and prove it with a command.`);
      else for (const row of rows) console.log(`${row.status.padEnd(7)} ${row.id}  ${row.ac}: ${row.statement}\n        ${row.command}`);
      return;
    }
    if (sub === 'retire') {
      const id = argv[4] && !argv[4].startsWith('-') ? argv[4] : null;
      const row = ledger.retireRow(cwd, id, { reason: argValue('--reason', argv), by: argValue('--by', argv) });
      if (json) console.log(JSON.stringify({ ok: true, retired: row.id }));
      else log.success(`Retired ${row.id}; the reason is kept in ${ledger.PROOFS_FILE}`);
      return;
    }
    if (sub === 'track') {
      const result = require('../runtime-files.js').trackProofLedger(cwd);
      if (json) console.log(JSON.stringify({ ok: true, ...result }));
      else if (result.changed) log.success('.gitignore now keeps .ai-engineering-loop/ private except proofs.json. Commit both: git add .gitignore .ai-engineering-loop/proofs.json && git commit -m "Track AEL proofs"');
      else if (result.state === 'shared-ledger') log.info('proofs.json is already tracked; nothing changed.');
      else log.info('.gitignore has no .ai-engineering-loop line from ael; nothing changed. If git still ignores proofs.json, `git check-ignore -v .ai-engineering-loop/proofs.json` names the rule.');
      return;
    }
    throw Object.assign(new Error(`Unknown proofs subcommand: ${sub}`), { code: 'INVALID_USAGE', why: 'proofs has four subcommands.', fix: 'ael proofs status | ael proofs cover <path> | ael proofs retire <row> --reason "<why>" | ael proofs track' });
  } catch (err) {
    stageJsonError(err, json, err.code || 'PROOFS_FAILED');
  }
}

module.exports = { run };
