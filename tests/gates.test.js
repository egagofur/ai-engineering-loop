const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { applyGate, artifactPath, hashFile } = require('../lib/gates.js');
const { RUN_MODES, RUN_STATES, createRun, getGitRevision, loadRun } = require('../lib/run-state.js');

function tempRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-gates-'));
  fs.mkdirSync(path.join(root, '.ai-engineering-loop'), { recursive: true });
  createRun(root, { runId: 'run-001', task: 'fixture' });
  return root;
}

function writeArtifact(root, name, value) {
  const filePath = artifactPath(root, 'run-001', name);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
  return filePath;
}

function goal() {
  return {
    schemaVersion: 1,
    runId: 'run-001',
    objective: 'Implement deterministic gates',
    acceptanceCriteria: [
      {
        id: 'AC-1',
        statement: 'Valid evidence advances the run',
        evidenceRequired: 'gate tests pass',
        failureCases: ['missing evidence is rejected']
      }
    ]
  };
}

function verification(root, diffHash) {
  return {
    schemaVersion: 1,
    runId: 'run-001',
    gitRevision: getGitRevision(root),
    diffHash,
    commands: [
      {
        command: 'node --test',
        executionIdentity: 'pid-123',
        startTime: '2025-01-01T00:00:00.000Z',
        endTime: '2025-01-01T00:00:01.000Z',
        exitCode: 0,
        stdout: '1 test passed',
        timeoutStatus: 'COMPLETED',
        testCounts: { passed: 1, failed: 0 }
      }
    ]
  };
}

function advanceToReviewed(root, findings = []) {
  writeArtifact(root, 'goal-contract.json', goal());
  applyGate(root, 'goal');
  const diffPath = writeArtifact(root, 'diff.patch', 'diff --git a/a.js b/a.js\n+const value = 1;\n');
  applyGate(root, 'maker');
  const diffHash = hashFile(diffPath);
  writeArtifact(root, 'verification.json', verification(root, diffHash));
  applyGate(root, 'verification');
  writeArtifact(root, 'findings.json', {
    schemaVersion: 1,
    runId: 'run-001',
    diffHash,
    findings
  });
  applyGate(root, 'review');
  return diffHash;
}

test('all valid gates advance a run to delivered', () => {
  const root = tempRepo();
  advanceToReviewed(root);
  writeArtifact(root, 'verdict.json', {
    schemaVersion: 1,
    runId: 'run-001',
    verdict: 'PASS',
    reason: 'All acceptance criteria have current evidence',
    action: 'Proceed to delivery'
  });
  assert.strictEqual(applyGate(root, 'judge').state, RUN_STATES.JUDGED_PASS);
  writeArtifact(root, 'delivery.json', {
    schemaVersion: 1,
    followUps: { items: [], reason: 'none in this test' },
    runId: 'run-001',
    destination: 'https://example.test/pull/1',
    summary: 'Opened pull request',
    humanApproved: true
  });
  assert.strictEqual(applyGate(root, 'delivery').state, RUN_STATES.DELIVERED);
});

test('report-only mode terminates with a report and cannot enter Maker', () => {
  const root = tempRepo();
  fs.rmSync(path.join(root, '.ai-engineering-loop', 'runs'), { recursive: true });
  createRun(root, { runId: 'run-001', task: 'audit only', mode: RUN_MODES.REPORT_ONLY });
  writeArtifact(root, 'goal-contract.json', goal());
  applyGate(root, 'goal');
  writeArtifact(root, 'diff.patch', 'should never be accepted');
  assert.throws(() => applyGate(root, 'maker'), /REPORT_ONLY/);
  writeArtifact(root, 'report.json', {
    schemaVersion: 1,
    runId: 'run-001',
    summary: 'No repository mutation was performed',
    recommendations: ['Add an integration test']
  });
  assert.strictEqual(applyGate(root, 'report').state, RUN_STATES.REPORTED);
});

test('assisted mode requires explicit human approval for delivery', () => {
  const root = tempRepo();
  advanceToReviewed(root);
  writeArtifact(root, 'verdict.json', {
    schemaVersion: 1,
    runId: 'run-001',
    verdict: 'PASS',
    reason: 'Evidence supports delivery',
    action: 'Request approval'
  });
  applyGate(root, 'judge');
  writeArtifact(root, 'delivery.json', {
    schemaVersion: 1,
    followUps: { items: [], reason: 'none in this test' },
    runId: 'run-001',
    destination: 'https://example.test/pull/2',
    summary: 'Awaiting human approval'
  });
  assert.throws(
    () => applyGate(root, 'delivery'),
    (err) => err.code === 'GATE_FAILED' && err.details.some((detail) => detail.includes('humanApproved'))
  );
});

test('goal gate rejects contracts without a failure table', () => {
  const root = tempRepo();
  const invalid = goal();
  invalid.acceptanceCriteria[0].failureCases = [];
  writeArtifact(root, 'goal-contract.json', invalid);
  assert.throws(
    () => applyGate(root, 'goal'),
    (err) => err.code === 'GATE_FAILED' && err.details.some((detail) => detail.includes('failureCases'))
  );
});

test('verification gate rejects stale diff evidence', () => {
  const root = tempRepo();
  writeArtifact(root, 'goal-contract.json', goal());
  applyGate(root, 'goal');
  writeArtifact(root, 'diff.patch', 'diff --git a/a b/a\n+first\n');
  applyGate(root, 'maker');
  writeArtifact(root, 'verification.json', verification(root, 'stale-hash'));
  assert.throws(
    () => applyGate(root, 'verification'),
    (err) => err.code === 'GATE_FAILED' && err.details.some((detail) => detail.includes('diffHash'))
  );
});

test('unsupported PASS is rejected and a blocking finding iterates', () => {
  const root = tempRepo();
  advanceToReviewed(root, [
    {
      id: 'DA-01',
      axis: 'spec',
      location: 'a.js#L1',
      failureScenario: 'The required boundary is not handled',
      evidence: 'Observed missing branch',
      severity: 'HIGH',
      validity: 'VALID',
      disposition: 'STRONG',
      concreteAlternativeDiff: '+ handleBoundary();'
    }
  ]);
  writeArtifact(root, 'verdict.json', {
    schemaVersion: 1,
    runId: 'run-001',
    verdict: 'PASS',
    reason: 'Looks good',
    action: 'Deliver'
  });
  assert.throws(() => applyGate(root, 'judge'), /expected ITERATE/);

  writeArtifact(root, 'verdict.json', {
    schemaVersion: 1,
    runId: 'run-001',
    verdict: 'ITERATE',
    reason: 'A valid HIGH finding remains',
    action: 'Maker applies the alternative'
  });
  const iterated = applyGate(root, 'judge');
  assert.strictEqual(iterated.state, RUN_STATES.GOAL_FROZEN);
  assert.strictEqual(iterated.iteration, 2);
  assert.strictEqual(loadRun(root, 'run-001').state, RUN_STATES.GOAL_FROZEN);
});

test('downstream gates reject artifacts changed after validation', () => {
  const root = tempRepo();
  advanceToReviewed(root);
  writeArtifact(root, 'findings.json', {
    schemaVersion: 1,
    runId: 'run-001',
    diffHash: 'tampered',
    findings: []
  });
  writeArtifact(root, 'verdict.json', {
    schemaVersion: 1,
    runId: 'run-001',
    verdict: 'PASS',
    reason: 'Optimistic result after tampering',
    action: 'Deliver'
  });
  assert.throws(
    () => applyGate(root, 'judge'),
    /findings artifact changed after its gate/
  );
});

// #57: REPORT_ONLY (recipe audit) report review must be truthful and non-contradictory.
function reportOnlyRun(review) {
  const root = tempRepo();
  fs.rmSync(path.join(root, '.ai-engineering-loop', 'runs'), { recursive: true });
  createRun(root, { runId: 'run-001', task: 'audit only', mode: RUN_MODES.REPORT_ONLY });
  writeArtifact(root, 'goal-contract.json', goal());
  applyGate(root, 'goal');
  writeArtifact(root, 'report.json', {
    schemaVersion: 1,
    runId: 'run-001',
    summary: 'Audit summary',
    recommendations: ['Add an integration test'],
    ...(review === undefined ? {} : { review })
  });
  return root;
}

test('audit on a subagent host: report review by an independent devil-advocate needs its own child id (#57)', () => {
  const missing = reportOnlyRun({ executionMode: 'TRUE_INDEPENDENT_AGENT', nativeSubagent: 'AVAILABLE', reviewer: 'devil-advocate' });
  assert.throws(() => applyGate(missing, 'report'), (err) => /childId/.test(JSON.stringify(err.details || err.message)));
  const wrongRole = reportOnlyRun({ executionMode: 'TRUE_INDEPENDENT_AGENT', nativeSubagent: 'AVAILABLE', reviewer: 'judge', childId: 'c-1' });
  assert.throws(() => applyGate(wrongRole, 'report'), (err) => /devil-advocate/.test(JSON.stringify(err.details || err.message)));
  const ok = reportOnlyRun({ executionMode: 'TRUE_INDEPENDENT_AGENT', nativeSubagent: 'AVAILABLE', reviewer: 'devil-advocate', childId: 'subagent-42' });
  assert.strictEqual(applyGate(ok, 'report').state, RUN_STATES.REPORTED);
  // Legacy alias is accepted.
  const alias = reportOnlyRun({ executionMode: 'NATIVE_SUBAGENT', reviewer: 'devil-advocate', childId: 'subagent-43' });
  assert.strictEqual(applyGate(alias, 'report').state, RUN_STATES.REPORTED);
});

test('audit: CONTEXT_ISOLATION_ONLY next to an AVAILABLE subagent tool needs a reason; without a subagent host it does not (#57)', () => {
  const contradictory = reportOnlyRun({ executionMode: 'CONTEXT_ISOLATION_ONLY', nativeSubagent: 'AVAILABLE' });
  assert.throws(() => applyGate(contradictory, 'report'), (err) => /review\.reason is required/.test(JSON.stringify(err.details || err.message)));
  const explained = reportOnlyRun({ executionMode: 'CONTEXT_ISOLATION_ONLY', nativeSubagent: 'AVAILABLE', reason: 'invoke_subagent returned an error' });
  assert.strictEqual(applyGate(explained, 'report').state, RUN_STATES.REPORTED);
  const noSubagentHost = reportOnlyRun({ executionMode: 'CONTEXT_ISOLATION_ONLY', nativeSubagent: 'UNAVAILABLE' });
  assert.strictEqual(applyGate(noSubagentHost, 'report').state, RUN_STATES.REPORTED);
  const unknown = reportOnlyRun({ executionMode: 'SOMETHING_ELSE' });
  assert.throws(() => applyGate(unknown, 'report'), /Report gate failed/);
  const legacy = reportOnlyRun(undefined);
  assert.strictEqual(applyGate(legacy, 'report').state, RUN_STATES.REPORTED, 'reports without a review block stay valid');
});
