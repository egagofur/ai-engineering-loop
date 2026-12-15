'use strict';

// `ael contract status|reseal`. The seal itself is written by `goal freeze`
// and checked by every later gate (lib/contract-seal.js); nothing here can
// accept a changed contract without a named human and a reason.

const { argValue, log, stageJsonError } = require('../cli/io.js');

function runIdFrom(cwd, argv) {
  const id = argValue('--run', argv);
  if (id) return id;
  const current = require('../run-state.js').getCurrentRun(cwd);
  if (!current) {
    throw Object.assign(new Error('No current Run'), { code: 'NO_RUN', why: 'The contract seal belongs to a Run.', fix: 'Pass --run <id>, or start a Run with `ael run "<task>"`.' });
  }
  return current.runId;
}

function run({ cwd = process.cwd(), argv = process.argv } = {}) {
  const json = argv.includes('--json');
  const sub = argv[3] && !argv[3].startsWith('-') ? argv[3] : 'status';
  const seal = require('../contract-seal.js');
  try {
    if (sub === 'status') {
      const runId = runIdFrom(cwd, argv);
      const state = require('../run-state.js').loadRun(cwd, runId);
      const changes = seal.contractChanges(cwd, state.contractSeal);
      const status = !changes.sealed ? 'unsealed' : (changes.files.length || changes.proofRows.length) ? 'changed' : 'sealed';
      if (json) {
        console.log(JSON.stringify({ ok: status !== 'changed', runId, status, sealedAt: state.contractSeal?.sealedAt || null, changed: changes.files, removedProofRows: changes.proofRows }));
      } else if (status === 'unsealed') {
        log.info(`Run ${runId} has no contract seal (frozen before seals existed, or not frozen yet).`);
      } else if (status === 'sealed') {
        log.success(`Contract sealed at ${state.contractSeal.sealedAt}; ${seal.CONTRACT_FILES.length} file(s) unchanged.`);
      } else {
        log.warn(`Contract changed since ${state.contractSeal.sealedAt}:`);
        for (const line of seal.changeLines(changes)) console.log(`- ${line}`);
        console.log(`FIX: restore the file(s), or a person runs \`contract reseal --run ${runId} --by "<their name>" --reason "<why>"\`.`);
      }
      if (status === 'changed') process.exitCode = 1;
      return;
    }
    if (sub === 'reseal') {
      const runId = runIdFrom(cwd, argv);
      const { assertGoalFreezeApproval, freezeMode } = require('../goal-freeze-approval.js');
      const approval = assertGoalFreezeApproval({ runId, actor: argValue('--by', argv), mode: freezeMode(cwd) });
      const result = seal.reseal(cwd, runId, {
        actor: argValue('--by', argv),
        reason: argValue('--reason', argv),
        interactiveConfirmed: approval.via === 'tty'
      });
      const changed = seal.changeLines(result.changes);
      if (json) console.log(JSON.stringify({ ok: true, runId, resealedBy: result.run.contractSeal.resealedBy, changed }));
      else log.success(`Contract resealed by ${result.run.contractSeal.resealedBy}${changed.length ? `; accepted: ${changed.join('; ')}` : ' (nothing had changed)'}`);
      return;
    }
    throw Object.assign(new Error(`Unknown contract subcommand: ${sub}`), { code: 'INVALID_USAGE', why: 'contract has two subcommands.', fix: 'ael contract status [--run <id>] | ael contract reseal --run <id> --by "<name>" --reason "<why>"' });
  } catch (err) {
    stageJsonError(err, json, err.code || 'CONTRACT_FAILED');
  }
}

module.exports = { run };
