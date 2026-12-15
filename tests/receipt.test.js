'use strict';

// Issue #70: proof-carrying PR receipt (receipt.json + verify-receipt).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { verifyReceipt, receiptDigest, parseEvidenceLinks, renderReceiptMarkdown, usageLine } = require('../lib/receipt.js');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'ai-engineering-loop.js');
const SCHEMA = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'receipt.schema.json'), 'utf8'));

function ok(result, label) {
  assert.strictEqual(result.status, 0, `${label}: ${result.stdout}\n${result.stderr}`);
  return result;
}

// Drives a T1 run to DELIVERED. `rows` = claimed-vs-reality rows to write.
function deliveredRun({ rows = ['AC-1', 'AC-2'], deliverArgs = [], design = false, beforeDeliver = null } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-receipt-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-receipt-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, AEL_HOME: home, AEL_GOAL_FREEZE_OK: '1' };
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe', encoding: 'utf8' });
  git('init', '-q');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src/list.js'), 'module.exports = (items) => items.slice(0, 10);\n');
  if (design) {
    fs.mkdirSync(path.join(repo, 'docs'));
    fs.writeFileSync(path.join(repo, 'docs/list.md'), '# Pagination\n\n## Target Scope\n\n- `src/list.js`\n- `src/pager.js`\n');
  }
  git('add', '.');
  git('-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'init');
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, env, encoding: 'utf8' });
  ok(cli('init'), 'init');
  git('add', '-A');
  git('-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'ctx', '--allow-empty');
  const run = JSON.parse(ok(cli('run', '--json', 'Add pagination to the list'), 'run').stdout);
  const runDir = path.join(repo, '.ai-engineering-loop/runs', run.runId);
  fs.writeFileSync(path.join(repo, '.ai-engineering-loop', 'goal-draft.json'), JSON.stringify({
    schemaVersion: 1,
    runId: run.runId,
    objective: 'Paginate the list',
    restatement: { problem: 'The list shows only the first page.', doneWhen: 'A caller can request page 2.', failIf: 'Page 2 is empty while rows remain.', unknowns: 'None.' },
    acceptanceCriteria: [
      { id: 'AC-1', statement: 'returns page 2', evidenceRequired: 'node --version exit 0', failureCases: ['page beyond end returns empty'], verify: { command: 'node --version' } },
      { id: 'AC-2', statement: 'page 0 is rejected', evidenceRequired: 'node --version exit 0', failureCases: ['page 0 returns items'], verify: { command: 'node --version' } }
    ]
  }));
  ok(cli('goal', 'draft', '--run', run.runId, '--file', '.ai-engineering-loop/goal-draft.json', '--revision', '0', ...(design ? ['--from-design', 'docs/list.md'] : [])), 'draft');
  ok(cli('goal', 'freeze', '--latest', '--run', run.runId, '--by', 'human'), 'freeze');
  fs.writeFileSync(path.join(repo, 'src/list.js'), 'module.exports = (items, page = 1) => items.slice((page - 1) * 10, page * 10);\n');
  ok(cli('gate', 'maker', '--from-git', '--run', run.runId), 'maker');
  ok(cli('verify', '--run', run.runId, '--cmd', 'node --version'), 'verify');
  fs.writeFileSync(
    path.join(repo, '.ai-engineering-loop/tasks/claimed-vs-reality.md'),
    `| AC | Claimed | Reality from command log |\n|---|---|---|\n${rows.map((id) => `| ${id} | done | node --version exit 0 |`).join('\n')}\n`
  );
  ok(cli('review-pack', '--run', run.runId), 'review-pack');
  const diffHash = JSON.parse(fs.readFileSync(path.join(runDir, 'state.json'), 'utf8')).artifacts.diff.sha256;
  fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify({ schemaVersion: 1, runId: run.runId, diffHash, findings: [] }));
  ok(cli('gate', 'review', '--run', run.runId), 'review');
  ok(cli('gate', 'judge', '--run', run.runId), 'judge');
  git('add', 'src');
  git('-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'paginate');
  const head = git('rev-parse', 'HEAD').trim();
  if (beforeDeliver) beforeDeliver({ cli, runId: run.runId });
  const deliver = JSON.parse(ok(cli('deliver', '--no-follow-ups', 'none in this test', '--run', run.runId, '--destination', 'pr', '--summary', 'paginate', '--approve', '--by', 'human', '--host', 'claude', '--json', ...deliverArgs), 'deliver').stdout);
  const receipt = JSON.parse(fs.readFileSync(path.join(runDir, 'receipt.json'), 'utf8'));
  return { repo, home, cli, git, runId: run.runId, runDir, head, deliver, receipt };
}

function codes(result) {
  return result.problems.map((problem) => problem.code);
}

test('deliver writes a complete receipt, stores its digest, and verify-receipt passes', () => {
  const ctx = deliveredRun({ deliverArgs: ['--evidence', 'AC-1=https://ci.example.com/runs/1/screenshot.png'] });
  const { receipt } = ctx;
  for (const key of SCHEMA.required) assert.ok(Object.hasOwn(receipt, key), `receipt.${key}`);
  assert.match(receipt.digest, /^[a-f0-9]{64}$/);
  assert.strictEqual(receipt.digest, receiptDigest(receipt));
  assert.strictEqual(receipt.head.sha, ctx.head);
  assert.strictEqual(receipt.host.id, 'claude');
  assert.deepStrictEqual(receipt.acceptanceCriteria.map((item) => [item.id, item.status]), [['AC-1', 'PASS'], ['AC-2', 'PASS']]);
  assert.ok(receipt.acceptanceCriteria[0].evidence.some((item) => item.type === 'link' && item.url === 'https://ci.example.com/runs/1/screenshot.png'));
  assert.ok(receipt.acceptanceCriteria[0].evidence.some((item) => item.type === 'command' && item.exitCode === 0 && /^[a-f0-9]{64}$/.test(item.outputSha256)));
  assert.strictEqual(receipt.review.verdict.verdict, 'PASS');
  assert.deepStrictEqual(receipt.artifacts.map((item) => item.name).slice(0, 5), ['goalContract', 'diff', 'verification', 'findings', 'verdict']);
  const delivery = JSON.parse(fs.readFileSync(path.join(ctx.runDir, 'delivery.json'), 'utf8'));
  assert.deepStrictEqual(delivery.receipt, { path: `.ai-engineering-loop/runs/${ctx.runId}/receipt.json`, digest: receipt.digest });
  assert.strictEqual(ctx.deliver.receipt.digest, receipt.digest);
  const markdown = fs.readFileSync(path.join(ctx.runDir, 'receipt.md'), 'utf8');
  assert.match(markdown, /^## Receipt/);
  assert.match(markdown, /- ✅ \*\*AC-1\*\*/);
  assert.match(markdown, /\[evidence\]\(https:\/\/ci\.example\.com/);
  const text = JSON.stringify(receipt) + markdown;
  for (const local of [ctx.repo, ctx.home, os.tmpdir(), os.homedir()]) assert.ok(!text.includes(local), `receipt leaks ${local}`);
  const verified = ok(ctx.cli('verify-receipt', '--run', ctx.runId, '--head', ctx.head, '--json'), 'verify-receipt');
  assert.deepStrictEqual(JSON.parse(verified.stdout).problems, []);
  ok(ctx.cli('verify-receipt', `.ai-engineering-loop/runs/${ctx.runId}/receipt.json`), 'by path, HEAD default');
});

test('verify-receipt detects a tampered artifact, a changed Goal, a head mismatch, and an edited receipt', () => {
  const ctx = deliveredRun();
  const verificationFile = path.join(ctx.runDir, 'verification.json');
  const original = fs.readFileSync(verificationFile, 'utf8');
  fs.writeFileSync(verificationFile, original.replace('"exitCode": 0', '"exitCode": 0 '));
  assert.ok(codes(verifyReceipt(ctx.repo, { runId: ctx.runId, head: ctx.head })).includes('ARTIFACT_TAMPERED'));
  fs.writeFileSync(verificationFile, original);
  assert.deepStrictEqual(codes(verifyReceipt(ctx.repo, { runId: ctx.runId, head: ctx.head })), []);

  const goalFile = path.join(ctx.runDir, 'goal-contract.json');
  const goal = JSON.parse(fs.readFileSync(goalFile, 'utf8'));
  fs.writeFileSync(goalFile, JSON.stringify({ ...goal, objective: 'Something else' }, null, 2));
  assert.ok(codes(verifyReceipt(ctx.repo, { runId: ctx.runId, head: ctx.head })).includes('GOAL_CHANGED'));

  const mismatch = ctx.cli('verify-receipt', '--run', ctx.runId, '--head', 'f'.repeat(40), '--json');
  assert.strictEqual(mismatch.status, 1);
  assert.ok(JSON.parse(mismatch.stdout).problems.some((problem) => problem.code === 'HEAD_MISMATCH'));

  const receiptFile = path.join(ctx.runDir, 'receipt.json');
  const edited = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
  edited.review.verdict.verdict = 'PASS';
  edited.acceptanceCriteria[0].statement = 'edited after delivery';
  fs.writeFileSync(receiptFile, JSON.stringify(edited));
  assert.ok(codes(verifyReceipt(ctx.repo, { runId: ctx.runId, head: ctx.head })).includes('RECEIPT_DIGEST_MISMATCH'));
});

test('an AC without evidence is an explicit ❌ and fails verify-receipt', () => {
  const ctx = deliveredRun({ rows: ['AC-1'] });
  const ac2 = ctx.receipt.acceptanceCriteria.find((item) => item.id === 'AC-2');
  assert.strictEqual(ac2.status, 'MISSING');
  assert.match(ac2.missing.join(), /claimed-vs-reality/);
  assert.deepStrictEqual(ctx.deliver.receipt.missingEvidence, ['AC-2']);
  assert.match(fs.readFileSync(path.join(ctx.runDir, 'receipt.md'), 'utf8'), /- ❌ \*\*AC-2\*\*.*missing/);
  const result = verifyReceipt(ctx.repo, { runId: ctx.runId, head: ctx.head });
  assert.deepStrictEqual(codes(result), ['AC_EVIDENCE_MISSING']);
  assert.match(result.problems[0].detail, /^AC-2/);
});

test('evidence links must be hosted http(s) URLs for a known AC', () => {
  assert.deepStrictEqual(parseEvidenceLinks(['AC-1=https://ci.example/x.png']), { 'AC-1': ['https://ci.example/x.png'] });
  for (const bad of ['AC-1=file:///Users/me/shot.png', 'AC-1=/tmp/shot.png', 'AC-1=https://user:pw@ci.example/x', 'screenshot.png']) {
    assert.throws(() => parseEvidenceLinks([bad]), { code: 'INVALID_EVIDENCE_LINK' }, bad);
  }
  assert.match(renderReceiptMarkdown({
    runId: 'r', goal: { version: 1, contentHash: 'a'.repeat(64) }, base: { sha: null }, head: { sha: 'b'.repeat(40) }, digest: 'c'.repeat(64),
    acceptanceCriteria: [{ id: 'AC-1', statement: 'x | y', status: 'MISSING', missing: ['no recorded verification command'], evidence: [] }],
    review: { findings: { total: 0, valid: 0, blocking: 0 }, verdict: { verdict: 'PASS' } }, impact: null, guard: { warn: 0, block: 0 }
  }), /❌ \*\*AC-1\*\* x \\\| y — \*\*missing:\*\*/);
});

// Issue #98: design drift counts ride in the receipt.
test('a Goal with designRef puts design drift counts in receipt.impact.design', () => {
  const { receipt } = deliveredRun({ design: true });
  assert.deepStrictEqual(receipt.impact.design, { path: 'docs/list.md', docChanged: false, unplanned: 0, untouched: 1 });
});

// The review gate reads the AC column with acIdOf (tolerant of markdown), so
// the receipt must too: "**AC-1**" passed review but showed ❌ in the receipt.
test('receipt finds claimed-vs-reality rows whose AC cell has markdown around the id', () => {
  const { criterionEntry } = require('../lib/receipt.js');
  const { parseClaimedVsReality } = require('../lib/claimed-vs-reality.js');
  const md = [
    '| AC | Claimed | Reality from command log | Layer |',
    '|---|---|---|---|',
    '| **AC-1** | a | node --test exit 0 | L2 |',
    '| AC-2 | b | tsc exit 0 | L1 |',
    '| `AC-3` | c | lint exit 0 | L1 |',
    '| AC-4: batch delete | d | node --test exit 0 | L2 |',
    '| AC-10 | e | node --test exit 0 | L2 |'
  ].join('\n');
  const claims = parseClaimedVsReality(md).rows;
  const commands = [{ type: 'command', command: 'npm test', exitCode: 0, passed: true }];
  for (const id of ['AC-1', 'AC-2', 'AC-3', 'AC-4', 'AC-10']) {
    const entry = criterionEntry({ id, statement: 's', evidenceRequired: 'e' }, { commands, claims, links: {} });
    assert.deepStrictEqual(entry.missing || [], [], `${id} should match its row`);
  }
  const absent = criterionEntry({ id: 'AC-5', statement: 's', evidenceRequired: 'e' }, { commands, claims, links: {} });
  assert.ok((absent.missing || []).includes('no claimed-vs-reality row with a Reality cell'), 'AC-5 has no row');
  const one = criterionEntry({ id: 'AC-1', statement: 's', evidenceRequired: 'e' }, { commands, claims: parseClaimedVsReality('| AC-10 | x | ok | L2 |').rows, links: {} });
  assert.ok((one.missing || []).length, 'AC-10 row must not satisfy AC-1');
});

// #220: the receipt says what the Run cost.
test('receipt carries recorded token usage by role; deliver prints the same line', () => {
  const ctx = deliveredRun({
    beforeDeliver: ({ cli, runId }) => {
      for (const [role, input, output] of [['maker', 100000, 20000], ['reviewer', 40000, 10000], ['judge', 10000, 2000]]) {
        ok(cli('budget', 'record', '--run', runId, '--input', String(input), '--output', String(output), '--model', 'test-model', '--role', role, '--json'), `record ${role}`);
      }
    }
  });
  const { usage } = ctx.receipt;
  assert.deepStrictEqual(usage, { source: 'recorded', input: 150000, output: 32000, total: 182000, byRole: { maker: 120000, reviewer: 50000, judge: 12000 } });
  const markdown = fs.readFileSync(path.join(ctx.runDir, 'receipt.md'), 'utf8');
  assert.match(markdown, /^Tokens: 182k \(maker 120k · reviewer 50k · judge 12k\)$/m);
  assert.strictEqual(ctx.deliver.receipt.tokens, 'Tokens: 182k (maker 120k · reviewer 50k · judge 12k)');
  assert.strictEqual(ctx.receipt.digest, receiptDigest(ctx.receipt));
  // Usage recorded after delivery changes nothing in the stored receipt.
  ok(ctx.cli('budget', 'record', '--run', ctx.runId, '--input', '5', '--output', '5', '--model', 'test-model', '--json'), 'late record');
  ok(ctx.cli('verify-receipt', '--run', ctx.runId, '--head', ctx.head), 'verify after late usage');
});

test('a Run with no usage says not recorded, never zero; receipts without a usage block still verify', () => {
  const ctx = deliveredRun();
  assert.strictEqual(ctx.receipt.usage.source, 'unavailable');
  assert.ok(!Object.hasOwn(ctx.receipt.usage, 'total'));
  const markdown = fs.readFileSync(path.join(ctx.runDir, 'receipt.md'), 'utf8');
  assert.match(markdown, /^Tokens: not recorded \(no usage recorded\)$/m);
  assert.doesNotMatch(markdown, /Tokens: 0/);
  // A receipt written before #220 has no usage block and its own digest.
  const file = path.join(ctx.runDir, 'receipt.json');
  const { usage: _usage, ...older } = ctx.receipt;
  older.digest = receiptDigest(older);
  fs.writeFileSync(file, `${JSON.stringify(older, null, 2)}\n`);
  ok(ctx.cli('verify-receipt', '--run', ctx.runId, '--head', ctx.head), 'pre-#220 receipt verifies');
  assert.doesNotMatch(renderReceiptMarkdown(older), /Tokens:/);
  // Editing the usage block of a new receipt breaks its digest.
  const tampered = { ...ctx.receipt, usage: { source: 'recorded', input: 1, output: 1, total: 2, byRole: {} } };
  fs.writeFileSync(file, `${JSON.stringify(tampered, null, 2)}\n`);
  assert.ok(codes(verifyReceipt(ctx.repo, { runId: ctx.runId, head: ctx.head })).includes('RECEIPT_DIGEST_MISMATCH'));
});

test('usageLine formats transcripts, cache reads, partial reports and unlabeled roles', () => {
  assert.strictEqual(usageLine({ source: 'transcript', input: 900, output: 100, cacheRead: 1500000, total: 1000, byRole: { unlabeled: 1000 } }), 'Tokens: 1k, 1.5M read from cache');
  assert.strictEqual(usageLine({ source: 'recorded', input: 10, output: 2, total: 12, byRole: { judge: 2, maker: 10 }, partial: true }), 'Tokens: 12 (maker 10 · judge 2); some calls not reported');
  assert.strictEqual(usageLine({ source: 'unavailable', reason: 'host did not report usage' }), 'Tokens: not recorded (host did not report usage)');
  assert.strictEqual(usageLine(undefined), 'Tokens: not recorded');
});
