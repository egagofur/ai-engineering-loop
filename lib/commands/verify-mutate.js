'use strict';

// P-03: `ael verify mutate --run <id> [--max <n>] [--timeout-ms <ms>] [--json]`
// and `--equivalent <mutantId> --reason "<why>"`.

const { argValue, log, parsePositiveIntegerArg, stageJsonError } = require('../cli/io.js');

async function run({ cwd = process.cwd(), argv = process.argv } = {}) {
  const json = argv.includes('--json');
  try {
    const { getCurrentRun, loadRun } = require('../run-state.js');
    const runId = argValue('--run', argv) || getCurrentRun(cwd)?.runId;
    if (!runId) throw Object.assign(new Error('No Run given.'), { code: 'NO_RUN', why: 'Mutation is bound to one Run\'s gated diff.', fix: 'ael verify mutate --run <id>' });
    const target = loadRun(cwd, runId);
    const mutation = require('../mutation.js');
    const equivalent = argValue('--equivalent', argv);
    if (equivalent) {
      const result = mutation.markEquivalent(cwd, target, equivalent, { reason: argValue('--reason', argv), by: argValue('--by', argv) });
      if (json) console.log(JSON.stringify({ ok: true, runId, summary: result.summary }));
      else log.success(`${equivalent} recorded as equivalent; ${result.summary.survived} surviving mutant(s) left`);
      return;
    }
    const goal = require('../claimed-vs-reality.js').loadFrozenGoal(cwd, target);
    const max = argValue('--max', argv);
    const timeout = argValue('--timeout-ms', argv);
    const result = await mutation.runMutation(cwd, target, goal, {
      ...(max ? { max: parsePositiveIntegerArg('--max', max) } : {}),
      ...(timeout ? { timeoutMs: parsePositiveIntegerArg('--timeout-ms', timeout) } : {}),
      onProgress: json ? () => {} : (line) => console.error(`[mutate] ${line}`)
    });
    const s = result.summary;
    const ok = s.revertSurvived === 0 && s.survived === 0;
    if (json) {
      console.log(JSON.stringify({ ok, runId, path: `.ai-engineering-loop/runs/${runId}/mutation.json`, summary: s, revert: result.revert, survivors: result.mutants.filter((m) => m.status === 'survived') }));
    } else {
      for (const entry of result.revert) {
        const say = entry.status === 'survived' ? log.warn : log.success;
        say(`revert ${entry.status.padEnd(8)} ${entry.acs.join(', ')}  ${entry.command}`);
      }
      for (const mutant of result.mutants.filter((m) => m.status === 'survived')) {
        log.warn(`survived ${mutant.id} ${mutant.file}:${mutant.line} \`${mutant.from}\` -> \`${mutant.to}\``);
      }
      console.log(`Mutants: ${s.killed}/${s.total} caught${s.equivalent ? `, ${s.equivalent} equivalent` : ''} (${result.candidates} candidate(s) on the changed lines). Revert check: ${s.revertKilled} failed as expected, ${s.revertSurvived} still passed.`);
      if (!ok) console.log(`FIX: strengthen the tests so they fail on the listed code, then \`ael verify mutate --run ${runId}\`. A mutant that cannot change behaviour: \`--equivalent <id> --reason "<why>"\`.`);
    }
    if (!ok) process.exitCode = 1;
  } catch (err) {
    stageJsonError(err, json, err.code || 'MUTATION_FAILED');
  }
}

module.exports = { run };
