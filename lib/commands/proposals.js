'use strict';

// A-01: `ael proposals [--all] [--json]` and
// `ael proposals accept|decline|mute --id <id> --by <name>`.

const { argValue, stageJsonError } = require('../cli/io.js');

function home() {
  return require('../sync-hosts.js').homeDir();
}

function currentMode(cwd) {
  try {
    return require('../run-state.js').getCurrentRun(cwd)?.mode || 'ASSISTED';
  } catch {
    return 'ASSISTED';
  }
}

function run({ cwd = process.cwd(), argv = process.argv } = {}) {
  const json = argv.includes('--json');
  const sub = argv[3] && !argv[3].startsWith('--') ? argv[3] : 'list';
  const proposals = require('../proposals.js');
  try {
    if (sub === 'list') {
      const items = proposals.listProposals(cwd, { home: home(), all: argv.includes('--all') });
      if (json) {
        console.log(JSON.stringify({ ok: true, items, show: 'At a no-task start or after Deliver show at most one item: Ya / Nanti / Jangan tanya lagi.' }));
        return;
      }
      if (!items.length) console.log('No proposals.');
      for (const entry of items) console.log(`${entry.id}${entry.state !== 'pending' ? ` (${entry.state})` : ''}: ${entry.title}\n  why: ${entry.why.join('; ')}\n  apply: ${entry.apply}`);
      return;
    }
    if (['accept', 'decline', 'mute'].includes(sub)) {
      const result = proposals.answerProposal(cwd, { home: home(), id: argValue('--id', argv), answer: sub, by: argValue('--by', argv), mode: currentMode(cwd) });
      if (json) console.log(JSON.stringify({ ok: true, ...result }));
      else console.log(`✓ ${result.id}: ${result.state}`);
      return;
    }
    throw Object.assign(new Error(`Unknown proposals subcommand "${sub}"`), { code: 'INVALID_USAGE', why: 'proposals lists items or records a human answer.', fix: 'npx ai-engineering-loop proposals --json' });
  } catch (err) {
    stageJsonError(err, json, err.code || 'PROPOSALS_FAILED');
  }
}

module.exports = { run };
