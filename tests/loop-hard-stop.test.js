'use strict';

// Runs that kept reopening past the iteration ceiling (iteration 8 to 11 on
// comment nits) and the ergonomics that fed that loop.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createRun, runStatePath } = require('../lib/run-state.js');
const gates = require('../lib/gates.js');
const escalation = require('../lib/escalation.js');
const { parseLayerCell, checkClaimedVsReality } = require('../lib/claimed-vs-reality.js');
const { acStatuses } = require('../lib/ac-status.js');
const { scanComments, commentWarnings } = require('../lib/comment-findings.js');

function runAtIteration(iteration, state = 'VERIFIED') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-hard-stop-'));
  fs.mkdirSync(path.join(root, '.ai-engineering-loop'), { recursive: true });
  const run = createRun(root, { runId: 'run-001' });
  const statePath = runStatePath(root, run.runId);
  const document = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  document.state = state;
  document.iteration = iteration;
  fs.writeFileSync(statePath, JSON.stringify(document));
  return { root, runId: run.runId };
}

test('reopen is allowed below the iteration ceiling', () => {
  const { root, runId } = runAtIteration(2);
  const plan = gates.reopenPlan(root, runId, { reason: 'fix finding', actor: 'agent' });
  assert.strictEqual(plan.humanApproved, false);
});

test('reopen is refused at the ceiling with a fix that names the human path', () => {
  const { root, runId } = runAtIteration(3);
  assert.throws(
    () => gates.reopenPlan(root, runId, { reason: 'one more nit', actor: 'agent' }),
    (err) => /reached the ceiling \(3\)/.test(err.message) && /--human-approved/.test(err.fix) && /ESCALATE/.test(err.why)
  );
});

test('--human-approved without a named person does not lift the ceiling', () => {
  const { root, runId } = runAtIteration(4);
  assert.throws(() => gates.reopenPlan(root, runId, { reason: 'x', actor: 'agent', humanApproved: true }));
});

test('a named person can lift the ceiling and the approval is recorded', () => {
  const { root, runId } = runAtIteration(3);
  const plan = gates.reopenPlan(root, runId, { reason: 'approved rework', actor: 'Ega', humanApproved: true });
  assert.strictEqual(plan.humanApproved, true);
  assert.strictEqual(gates.reopenTransition(plan).historyMetadata.humanApproved, true);
});

test('human approval must be recorded by the CLI, not written into verdict.json', () => {
  const { root, runId } = runAtIteration(3, 'REVIEWED');
  const run = { runId, iteration: 3 };
  const verdict = { verdict: 'PASS', modelTier: 'HUMAN', humanApproved: true };
  assert.throws(
    () => escalation.enforceVerdictTier(root, run, verdict),
    (err) => err.code === 'HUMAN_APPROVAL_REQUIRED' && /escalation approve/.test(err.message)
  );
  assert.throws(
    () => escalation.recordHumanApproval(root, { runId, by: 'Droid' }),
    (err) => err.code === 'HUMAN_APPROVER_REQUIRED'
  );
  escalation.recordHumanApproval(root, { runId, by: 'Ega' });
  assert.doesNotThrow(() => escalation.enforceVerdictTier(root, run, verdict));
});

test('a human approval for an earlier iteration does not carry over', () => {
  const { root, runId } = runAtIteration(3, 'REVIEWED');
  escalation.recordHumanApproval(root, { runId, by: 'Ega' });
  const statePath = runStatePath(root, runId);
  const document = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  document.iteration = 4;
  fs.writeFileSync(statePath, JSON.stringify(document));
  assert.strictEqual(escalation.readHumanApproval(root, { runId, iteration: 4 }), null);
});

test('an L3 waiver reason may contain semicolons and commas', () => {
  const layer = parseLayerCell('L2; L3 waived: no AC needs HTTP e2e; the tests/api harness is not wired, so none could run');
  assert.deepStrictEqual([...layer.layers], ['L2']);
  assert.deepStrictEqual(layer.invalid, []);
  assert.match(layer.waiver, /harness is not wired, so none could run/);
  const table = '| AC | Claimed | Reality from command log | Layer |\n|---|---|---|---|\n| AC-1: x | done | `yarn test` exit 0, 12 passed | L2; L3 waived: no e2e harness exists; none could run |\n';
  assert.deepStrictEqual(checkClaimedVsReality(table).problems, []);
});

test('an AC command with an env secret or --shell quoting is still proven', () => {
  const goal = { acceptanceCriteria: [{ id: 'AC-1', verify: { command: 'DB_PASSWORD=hunter2hunter2 yarn test' } }] };
  const passed = { exitCode: 0, timeoutStatus: 'COMPLETED' };
  const redacted = acStatuses(goal, [{ ...passed, command: 'DB_PASSWORD=[REDACTED] yarn test' }]);
  assert.strictEqual(redacted[0].status, 'proven');
  const quoted = acStatuses(goal, [{ ...passed, command: JSON.stringify('DB_PASSWORD=[REDACTED] yarn test') }]);
  assert.strictEqual(quoted[0].status, 'proven');
  const other = acStatuses(goal, [{ ...passed, command: 'yarn lint' }]);
  assert.strictEqual(other[0].status, 'pending');
});

const COMMENT_DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,1 +1,50 @@',
  ...Array.from({ length: 49 }, (_, index) => (index === 8 || index === 46 ? '+// narrates the next line' : '+const v = 1;')),
  ' ctx'
].join('\n');

test('the no-comments finding lists every added comment line, not only the first', () => {
  const [finding] = scanComments(COMMENT_DIFF).filter((item) => item.source === 'no-comments');
  assert.ok(finding, 'finding exists');
  assert.strictEqual(finding.lines.length, 2);
  assert.match(finding.evidence, new RegExp(`comment lines ${finding.lines.join(', ')}`));
});

test('commentWarnings returns file and every line for the maker gate', () => {
  const warnings = commentWarnings(COMMENT_DIFF);
  assert.strictEqual(warnings.length, 1);
  assert.strictEqual(warnings[0].file, 'src/a.ts');
  assert.strictEqual(warnings[0].lines.length, 2);
  assert.deepStrictEqual(commentWarnings(COMMENT_DIFF, { rules: { comments: 'allow' } }), []);
});
