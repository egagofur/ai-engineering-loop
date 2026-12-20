'use strict';

// Proof-carrying PR receipt (#70). `deliver` writes RUN_DIR/receipt.json:
// the frozen Goal and its hash, per-AC evidence, the DA/Judge result, base and
// head SHA, the sha256 of every referenced artifact, and an overall digest.
// `verify-receipt` re-checks all of it, so a reviewer (or CI) can trust the
// PR body without re-reading the Run.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sha256: hashBytes } = require('./fsutil.js');
const { getCurrentRun, loadRun, runsDir } = require('./run-state.js');
const { canonicalJson, sha256 } = require('./recipe.js');
const { acIdOf, parseClaimedVsReality } = require('./claimed-vs-reality.js');
const { redactHomePaths, redactSecrets } = require('./safe-context.js');
const { isBlockingFinding } = require('./orchestration.js');

const RECEIPT_FILE = 'receipt.json';
const RECEIPT_MARKDOWN_FILE = 'receipt.md';
const CLAIMED_VS_REALITY = '.ai-engineering-loop/tasks/claimed-vs-reality.md';
const RUN_ARTIFACTS = Object.freeze([
  ['goalContract', 'goal-contract.json', true],
  ['diff', 'diff.patch', true],
  ['verification', 'verification.json', true],
  ['findings', 'findings.json', true],
  ['verdict', 'verdict.json', true],
  ['prove', 'prove.json', false],
  ['impactMap', 'impact-map.json', false],
  ['impactDrift', 'impact-drift.json', false],
  ['guardEvents', 'guard-events.json', false]
]);
const MAX_TEXT = 500;

function receiptError(message, code = 'RECEIPT_FAILED', details = []) {
  const error = new Error(message);
  error.code = code;
  error.details = details;
  return error;
}

function resolveRun(rootDir, runId) {
  if (runId) return loadRun(rootDir, runId);
  const current = getCurrentRun(rootDir);
  if (!current) throw receiptError('No current Run. Pass --run <id>.', 'NO_CURRENT_RUN');
  return current;
}

function repoRelative(rootDir, filePath) {
  return path.relative(rootDir, filePath).split(path.sep).join('/');
}

// Receipts leave the machine: no secrets and no local absolute paths.
function safeText(value) {
  return redactHomePaths(redactSecrets(String(value ?? '')).text)
    .replace(/(?:^|\s)\/(?:tmp|var|private|Users|home)\/\S*/g, ' [REDACTED PATH]')
    .trim()
    .slice(0, MAX_TEXT);
}

function readJson(filePath, label) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (cause) {
    throw receiptError(`${label} is missing or invalid: ${cause.message}`, 'RECEIPT_INPUT_MISSING');
  }
}

function gitHead(rootDir) {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function validateLink(url) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    parsed = null;
  }
  if (!parsed || !['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw receiptError(`Evidence links must be hosted http(s) URLs without credentials: ${safeText(url)}`, 'INVALID_EVIDENCE_LINK');
  }
  return parsed.toString();
}

// `--evidence AC-1=https://ci.example/run/1` (repeatable).
function parseEvidenceLinks(values = []) {
  const links = {};
  for (const value of values) {
    const match = String(value).match(/^(AC-\d+)=(.+)$/);
    if (!match) throw receiptError(`--evidence must be AC-N=<https-url>, received ${safeText(value)}`, 'INVALID_EVIDENCE_LINK');
    (links[match[1]] ||= []).push(validateLink(match[2]));
  }
  return links;
}

function artifactEntries(rootDir, run) {
  const directory = path.join(runsDir(rootDir), run.runId);
  const entries = [];
  for (const [name, file, required] of RUN_ARTIFACTS) {
    const filePath = path.join(directory, file);
    if (!fs.existsSync(filePath)) {
      if (required) throw receiptError(`Receipt needs ${file}; finish the gates first`, 'RECEIPT_INPUT_MISSING');
      continue;
    }
    entries.push({ name, path: repoRelative(rootDir, filePath), sha256: hashBytes(fs.readFileSync(filePath)) });
  }
  const claimed = path.join(rootDir, CLAIMED_VS_REALITY);
  if (fs.existsSync(claimed)) {
    entries.push({ name: 'claimedVsReality', path: CLAIMED_VS_REALITY, sha256: hashBytes(fs.readFileSync(claimed)) });
  }
  return entries;
}

function commandEvidence(command) {
  return {
    type: 'command',
    command: safeText(command.command),
    exitCode: command.exitCode,
    timeoutStatus: command.timeoutStatus,
    outputSha256: sha256(`${command.stdout || ''}\n${command.stderr || ''}`),
    passed: command.exitCode === 0 && command.timeoutStatus === 'COMPLETED'
  };
}

// Optional coverage numbers from verification.json (e.g. { lines: 91.2,
// linesDelta: 0.4 }); only finite numbers are kept, never paths or text.
function coverageSummary(coverage) {
  if (!coverage || typeof coverage !== 'object' || Array.isArray(coverage)) return null;
  const numbers = Object.entries(coverage).filter(([key, value]) => /^[A-Za-z0-9_-]{1,40}$/.test(key) && Number.isFinite(value));
  return numbers.length ? Object.fromEntries(numbers.sort(([a], [b]) => a.localeCompare(b))) : null;
}

// C-21: ACs whose proof is visual or crosses components need an artifact
// (video, screenshot, diagram) a reviewer can look at instead of the diff.
function needsArtifact(criterion) {
  return criterion.crossComponent === true || (Array.isArray(criterion.rubric) && criterion.rubric.length > 0);
}

// Receipt preview (shown at Judge PASS): the ACs that need --evidence at
// deliver, so the links are ready before delivery instead of after it.
function artifactNeeds(goal) {
  return (goal?.acceptanceCriteria || []).filter(needsArtifact).map((criterion) => criterion.id);
}

function artifactKind(url) {
  const value = String(url).toLowerCase();
  if (/\.(mp4|webm|mov|gif)(\?|$)|loom\.com|youtu/.test(value)) return 'video';
  if (/\.(png|jpe?g|webp)(\?|$)/.test(value)) return 'screenshot';
  if (/\.(svg|drawio)(\?|$)|mermaid|excalidraw|figma\.com/.test(value)) return 'diagram';
  return 'link';
}

function criterionEntry(criterion, { commands, claims, links, formal = null }) {
  const claim = claims.find((row) => acIdOf(row.ac) === criterion.id);
  const evidence = [];
  const missing = [];
  if (needsArtifact(criterion) && !(links[criterion.id] || []).length) {
    missing.push('no verification artifact (video, screenshot or diagram); pass --evidence ' + criterion.id + '=<https-url>');
  }
  if (claim && String(claim.reality || '').trim()) {
    evidence.push({ type: 'claim', claimed: safeText(claim.claimed), reality: safeText(claim.reality) });
  } else {
    missing.push('no claimed-vs-reality row with a Reality cell');
  }
  if (!commands.length) missing.push('no recorded verification command');
  else if (commands.some((item) => !item.passed)) missing.push('a verification command did not pass');
  evidence.push(...commands);
  const proven = formalEvidence(criterion, formal);
  if (proven) {
    evidence.push(...proven.evidence);
    missing.push(...proven.missing);
  }
  for (const url of links[criterion.id] || []) evidence.push({ type: 'link', kind: artifactKind(url), url });
  return {
    id: criterion.id,
    statement: safeText(criterion.statement),
    evidenceRequired: safeText(criterion.evidenceRequired),
    status: missing.length ? 'MISSING' : 'PASS',
    ...(missing.length ? { missing } : {}),
    evidence
  };
}

// Prove stage: what each formal target came to, from RUN_DIR/prove.json. The
// file itself is hashed with the other artifacts; this block is the part a
// reviewer reads. A formal AC is PASS only when every model it binds is complete.
function formalSummary(prove, verification) {
  if (!prove || !Array.isArray(prove.targets)) return null;
  const targets = prove.targets.map((target) => ({
    model: safeText(target.model),
    engine: safeText(target.engine),
    status: target.status,
    modelHash: target.modelHash || null,
    acs: (target.acs || []).map(safeText),
    properties: (target.result?.properties || []).filter((item) => (target.properties || []).includes(item.name)).map((item) => ({ name: safeText(item.name), status: item.status })),
    checks: Object.fromEntries(Object.entries(target.result?.checks || {}).map(([name, check]) => [name, check.status])),
    approximations: (target.result?.approximations || []).filter((item) => item.class !== 'exact').length,
    problems: (target.problems || []).map((problem) => problem.code)
  }));
  return {
    diffHash: prove.diffHash || null,
    bound: Boolean(prove.diffHash) && prove.diffHash === verification.diffHash,
    status: targets.length && targets.every((target) => target.status === 'complete') ? 'complete' : targets.some((target) => target.status === 'incomplete') ? 'incomplete' : 'unavailable',
    targets
  };
}

function formalEvidence(criterion, formal) {
  if (!criterion.verify?.formal) return null;
  const targets = (formal?.targets || []).filter((target) => target.acs.includes(criterion.id));
  return {
    evidence: targets.map((target) => ({ type: 'formal', model: target.model, engine: target.engine, status: target.status })),
    missing: !targets.length ? ['no Prove result for its formal model (ael prove run)'] : targets.filter((target) => target.status !== 'complete' || !formal.bound).map((target) => `${target.model} is ${formal.bound ? target.status : 'not bound to the gated diff'}`)
  };
}

function receiptDigest(receipt) {
  const { digest: _digest, ...body } = receipt;
  return sha256(canonicalJson(body));
}

function acceptedDrift(rootDir, runId, drift) {
  try {
    const impact = require('./impact-map.js');
    const map = impact.loadImpactMap(rootDir, runId);
    if (!map || map.status !== 'CONFIRMED') return [];
    const allowed = map.scope?.allowedPaths || [];
    return (drift.outOfMap || []).filter((file) => impact.matchesAnyGlob(file, allowed)).map((file) => ({ file: safeText(file), by: safeText(map.confirmedBy || ''), at: map.confirmedAt || null }));
  } catch {
    return [];
  }
}

// #220: what the Run cost, from the usage ledger (`budget record`, including
// `--from-transcript`). Missing data is `unavailable`, never zero, and a
// broken ledger never blocks delivery. The digest covers this block as it
// stood at delivery; usage recorded afterwards does not change the receipt.
function usageSummary(rootDir, runId) {
  const budget = require('./budget.js');
  let entries;
  let unavailable;
  try {
    entries = budget.readAllUsage(rootDir).filter((entry) => entry.runId === runId);
    unavailable = budget.readUnavailableUsage(rootDir).some((entry) => entry.runId === runId);
  } catch {
    return { source: 'unavailable', reason: 'usage ledger unreadable' };
  }
  if (!entries.length) return { source: 'unavailable', reason: unavailable ? 'host did not report usage' : 'no usage recorded' };
  const sum = (key) => entries.reduce((total, entry) => total + (Number.isSafeInteger(entry[key]) ? entry[key] : 0), 0);
  const byRole = {};
  for (const entry of entries) {
    const role = entry.role || 'unlabeled';
    byRole[role] = (byRole[role] || 0) + entry.totalTokens;
  }
  return {
    source: entries.some((entry) => entry.source === 'transcript') ? 'transcript' : 'recorded',
    input: sum('inputTokens'),
    output: sum('outputTokens'),
    ...(entries.some((entry) => Number.isSafeInteger(entry.cacheReadTokens)) ? { cacheRead: sum('cacheReadTokens') } : {}),
    total: sum('totalTokens'),
    byRole,
    ...(unavailable ? { partial: true } : {})
  };
}

function compactTokens(value) {
  if (value >= 1e6) return `${Math.round(value / 1e5) / 10}M`;
  if (value >= 1e3) return `${Math.round(value / 100) / 10}k`;
  return String(value);
}

// One line for the receipt and `deliver`: "Tokens: 182k (maker 120k · ...)".
function usageLine(usage) {
  if (!usage || usage.source === 'unavailable') return `Tokens: not recorded${usage?.reason ? ` (${usage.reason})` : ''}`;
  const order = ['maker', 'reviewer', 'judge', 'verification', 'gather', 'other', 'unlabeled'];
  const roles = Object.entries(usage.byRole || {}).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
  const parts = roles.length > 1 || (roles[0] && roles[0][0] !== 'unlabeled') ? ` (${roles.map(([role, value]) => `${role} ${compactTokens(value)}`).join(' · ')})` : '';
  return `Tokens: ${compactTokens(usage.total)}${parts}${usage.cacheRead ? `, ${compactTokens(usage.cacheRead)} read from cache` : ''}${usage.partial ? '; some calls not reported' : ''}`;
}

function buildReceipt(rootDir, { runId, host, model, head, evidenceLinks = [], aelVersion, now = new Date() } = {}) {
  const run = resolveRun(rootDir, runId);
  const directory = path.join(runsDir(rootDir), run.runId);
  const artifacts = artifactEntries(rootDir, run);
  const goalFile = path.join(directory, 'goal-contract.json');
  const goal = readJson(goalFile, 'goal-contract.json');
  const verification = readJson(path.join(directory, 'verification.json'), 'verification.json');
  const findings = readJson(path.join(directory, 'findings.json'), 'findings.json');
  const verdict = readJson(path.join(directory, 'verdict.json'), 'verdict.json');
  const claimedFile = path.join(rootDir, CLAIMED_VS_REALITY);
  const claims = fs.existsSync(claimedFile) ? parseClaimedVsReality(fs.readFileSync(claimedFile, 'utf8')).rows : [];
  const commands = (verification.commands || []).map(commandEvidence);
  const links = parseEvidenceLinks(evidenceLinks);
  const unknownLinks = Object.keys(links).filter((id) => !(goal.acceptanceCriteria || []).some((item) => item.id === id));
  if (unknownLinks.length) throw receiptError(`--evidence names unknown AC: ${unknownLinks.join(', ')}`, 'INVALID_EVIDENCE_LINK');
  const ledger = Array.isArray(findings.findings) ? findings.findings : [];
  const drift = artifacts.some((item) => item.name === 'impactDrift')
    ? readJson(path.join(directory, 'impact-drift.json'), 'impact-drift.json')
    : null;
  const guardEvents = artifacts.some((item) => item.name === 'guardEvents')
    ? (readJson(path.join(directory, 'guard-events.json'), 'guard-events.json').events || [])
    : [];
  const prove = artifacts.some((item) => item.name === 'prove') ? readJson(path.join(directory, 'prove.json'), 'prove.json') : null;
  const formal = formalSummary(prove, verification);
  const bySeverity = {};
  for (const finding of ledger) bySeverity[finding.severity] = (bySeverity[finding.severity] || 0) + 1;
  const receipt = {
    schemaVersion: 1,
    runId: run.runId,
    generatedAt: now.toISOString(),
    aelVersion: aelVersion || null,
    host: { id: safeText(host || 'unspecified'), model: model ? safeText(model) : (verdict.model ? safeText(verdict.model) : null) },
    base: { sha: run.startedRevision || null },
    head: { sha: head || gitHead(rootDir) },
    goal: {
      path: repoRelative(rootDir, goalFile),
      sha256: hashBytes(fs.readFileSync(goalFile)),
      contentHash: sha256(goal),
      version: run.goal?.version || 1,
      objective: safeText(goal.objective),
      ...(Array.isArray(goal.flow) && goal.flow.length ? { flow: goal.flow.map((step) => ({ from: safeText(step.from), event: safeText(step.event), to: safeText(step.to) })) } : {})
    },
    acceptanceCriteria: (goal.acceptanceCriteria || []).map((criterion) => criterionEntry(criterion, { commands, claims, links, formal })),
    verification: {
      diffHash: verification.diffHash,
      gitRevision: verification.gitRevision,
      commands,
      coverage: coverageSummary(verification.coverage)
    },
    ...(formal ? { formal } : {}),
    review: {
      findings: {
        total: ledger.length,
        valid: ledger.filter((item) => item.validity === 'VALID').length,
        blocking: ledger.filter(isBlockingFinding).length,
        bySeverity
      },
      verdict: {
        verdict: verdict.verdict,
        modelTier: verdict.modelTier || null,
        decidedBy: safeText(verdict.decidedBy || 'judge'),
        reason: safeText(verdict.reason)
      }
    },
    impact: drift ? {
      mapStatus: drift.mapStatus,
      outOfMap: (drift.outOfMap || []).map(safeText),
      // R-06 (JF-03): which out-of-map files a human accepted, by whom, when.
      ...(() => {
        const accepted = acceptedDrift(rootDir, runId, drift);
        return accepted.length ? { driftAccepted: accepted } : {};
      })(),
      ...(drift.design ? {
        design: {
          path: safeText(drift.design.path),
          docChanged: drift.design.docChanged === true,
          unplanned: (drift.design.unplanned || []).length,
          untouched: (drift.design.untouched || []).length
        }
      } : {})
    } : null,
    guard: {
      warn: guardEvents.filter((event) => event.decision === 'warn').length,
      block: guardEvents.filter((event) => event.decision === 'block').length
    },
    artifacts,
    usage: usageSummary(rootDir, run.runId),
    unconfirmed: (require('./provenance.js').loadProvenance(rootDir, runId) || { unconfirmed: [] }).unconfirmed
  };
  receipt.digest = receiptDigest(receipt);
  return receipt;
}

function markdownCell(value) {
  return String(value ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

function short(sha, length = 12) {
  return sha ? String(sha).slice(0, length) : 'unknown';
}

function renderReceiptMarkdown(receipt) {
  const lines = [
    '## Receipt',
    '',
    `Run \`${receipt.runId}\` · Goal v${receipt.goal.version} \`${short(receipt.goal.contentHash)}\` · base \`${short(receipt.base.sha, 7)}\` → head \`${short(receipt.head.sha, 7)}\` · digest \`${short(receipt.digest)}\``,
    ''
  ];
  // C-21: review artifacts first (talk 09:26: review shrinks to looking at
  // videos, screenshots and diagrams), then the intended flow, then the rest.
  const artifacts = receipt.acceptanceCriteria.flatMap((criterion) => criterion.evidence
    .filter((item) => item.type === 'link')
    .map((item) => `- **${criterion.id}** ${item.kind || 'link'}: [${item.kind || 'evidence'}](${item.url})`));
  if (artifacts.length) lines.push('### Verification artifacts', '', ...artifacts, '');
  if (receipt.goal.flow) {
    const flowLib = require('./flow.js');
    lines.push('### Intended flow', '', '```mermaid', flowLib.renderMermaid(receipt.goal.flow), '```', '', flowLib.renderFlow(receipt.goal.flow), '');
  }
  lines.push('### Acceptance criteria', '');
  for (const criterion of receipt.acceptanceCriteria) {
    const parts = [];
    for (const item of criterion.evidence) {
      if (item.type === 'command') parts.push(`\`${markdownCell(item.command)}\` exit ${item.exitCode}`);
      if (item.type === 'claim') parts.push(`reality: ${markdownCell(item.reality)}`);
      if (item.type === 'link') parts.push(`[evidence](${item.url})`);
      if (item.type === 'formal') parts.push(`${item.engine} \`${markdownCell(item.model)}\` ${item.status}`);
    }
    const missing = criterion.missing ? ` — **missing:** ${criterion.missing.join('; ')}` : '';
    lines.push(`- ${criterion.status === 'PASS' ? '✅' : '❌'} **${criterion.id}** ${markdownCell(criterion.statement)}${parts.length ? ` — ${parts.join(', ')}` : ''}${missing}`);
  }
  if (receipt.formal) {
    lines.push('', '### Formal verification', '');
    if (!receipt.formal.bound) lines.push('- ❌ prove.json is not bound to the gated diff');
    for (const target of receipt.formal.targets) {
      const failing = Object.entries(target.checks).filter(([, status]) => !['pass', 'not_required'].includes(status)).map(([name]) => name);
      lines.push(`- ${target.status === 'complete' ? '✅' : '❌'} ${target.engine} \`${markdownCell(target.model)}\` ${target.status}: ${target.properties.map((item) => `${markdownCell(item.name)} ${item.status}`).join(', ') || 'no properties'}${failing.length ? `; checks not passing: ${failing.join(', ')}` : ''}${target.approximations ? `; ${target.approximations} non-exact approximation(s)` : ''}`);
    }
  }
  const { findings, verdict } = receipt.review;
  if (receipt.unconfirmed && receipt.unconfirmed.length) lines.push('', '### Unconfirmed assumptions', '', ...receipt.unconfirmed.map((text) => `- ${markdownCell(text)}`));
  lines.push('');
  lines.push(`Judge: **${verdict.verdict}**${verdict.modelTier ? ` (${verdict.modelTier})` : ''} · Findings: ${findings.total} (${findings.valid} valid, ${findings.blocking} blocking)` +
    `${receipt.impact ? ` · Impact map: ${receipt.impact.mapStatus}, ${receipt.impact.outOfMap.length} file(s) outside${receipt.impact.driftAccepted?.length ? ` (${receipt.impact.driftAccepted.length} accepted by ${[...new Set(receipt.impact.driftAccepted.map((item) => item.by))].join(', ')})` : ''}` : ''}` +
    ` · Guard: ${receipt.guard.block} blocked, ${receipt.guard.warn} warned`);
  if (receipt.usage) lines.push('', usageLine(receipt.usage));
  lines.push('');
  lines.push(`Check: \`npx ai-engineering-loop verify-receipt --run ${receipt.runId} --head ${short(receipt.head.sha, 40)}\``);
  return `${lines.join('\n')}\n`;
}

function writeReceipt(rootDir, options = {}) {
  const receipt = buildReceipt(rootDir, options);
  const directory = path.join(runsDir(rootDir), receipt.runId);
  const jsonPath = path.join(directory, RECEIPT_FILE);
  const markdownPath = path.join(directory, RECEIPT_MARKDOWN_FILE);
  fs.writeFileSync(jsonPath, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
  fs.writeFileSync(markdownPath, renderReceiptMarkdown(receipt), { mode: 0o600 });
  return {
    receipt,
    path: repoRelative(rootDir, jsonPath),
    markdownPath: repoRelative(rootDir, markdownPath),
    missing: receipt.acceptanceCriteria.filter((item) => item.status !== 'PASS').map((item) => item.id)
  };
}

function insideRepo(rootDir, relativePath) {
  const absolute = path.resolve(rootDir, relativePath);
  const relative = path.relative(rootDir, absolute);
  if (!relativePath || path.isAbsolute(relativePath) || relative === '..' || relative.startsWith(`..${path.sep}`)) return null;
  return absolute;
}

function verifyReceipt(rootDir, { runId, receiptPath, head } = {}) {
  let file;
  if (receiptPath) {
    file = insideRepo(rootDir, receiptPath);
    if (!file) throw receiptError('Receipt path must be repository-relative', 'UNSAFE_RECEIPT_PATH');
  } else {
    file = path.join(runsDir(rootDir), resolveRun(rootDir, runId).runId, RECEIPT_FILE);
  }
  const receipt = readJson(file, 'receipt.json');
  const problems = [];
  const fail = (code, detail) => problems.push({ code, detail });
  if (receipt.schemaVersion !== 1 || !receipt.runId) fail('RECEIPT_INVALID', 'schemaVersion 1 and runId are required');
  if (receiptDigest(receipt) !== receipt.digest) fail('RECEIPT_DIGEST_MISMATCH', 'receipt content does not match its digest');

  for (const artifact of receipt.artifacts || []) {
    const absolute = insideRepo(rootDir, artifact.path);
    if (!absolute || !fs.existsSync(absolute)) {
      fail('ARTIFACT_MISSING', `${artifact.path} is missing`);
    } else if (hashBytes(fs.readFileSync(absolute)) !== artifact.sha256) {
      fail('ARTIFACT_TAMPERED', `${artifact.path} changed after the receipt`);
    }
  }

  const goalFile = receipt.goal?.path && insideRepo(rootDir, receipt.goal.path);
  let goal = null;
  if (!goalFile || !fs.existsSync(goalFile)) {
    fail('GOAL_CHANGED', 'the frozen Goal is missing');
  } else {
    goal = JSON.parse(fs.readFileSync(goalFile, 'utf8'));
    if (hashBytes(fs.readFileSync(goalFile)) !== receipt.goal.sha256 || sha256(goal) !== receipt.goal.contentHash) {
      fail('GOAL_CHANGED', 'the frozen Goal differs from the one in the receipt');
    }
  }
  const listed = new Map((receipt.acceptanceCriteria || []).map((item) => [item.id, item]));
  for (const criterion of goal?.acceptanceCriteria || []) {
    const entry = listed.get(criterion.id);
    if (!entry) fail('AC_NOT_IN_RECEIPT', `${criterion.id} is not in the receipt`);
    else if (entry.status !== 'PASS' || !(entry.evidence || []).length) {
      fail('AC_EVIDENCE_MISSING', `${criterion.id}: ${(entry.missing || ['no evidence']).join('; ')}`);
    }
  }
  if (receipt.formal) {
    if (!receipt.formal.bound || receipt.formal.diffHash !== receipt.verification?.diffHash) fail('FORMAL_STALE', 'prove.json is not bound to the verified diff');
    const open = (receipt.formal.targets || []).filter((target) => target.status !== 'complete');
    if (open.length) fail('FORMAL_INCOMPLETE', open.map((target) => `${target.model} is ${target.status}`).join('; '));
  }
  if (receipt.review?.verdict?.verdict !== 'PASS') fail('VERDICT_NOT_PASS', `Judge verdict is ${receipt.review?.verdict?.verdict || 'missing'}`);
  if (receipt.review?.findings?.blocking) fail('BLOCKING_FINDINGS', `${receipt.review.findings.blocking} blocking finding(s)`);
  const expectedHead = head || gitHead(rootDir);
  if (!receipt.head?.sha || !expectedHead || receipt.head.sha !== expectedHead) {
    fail('HEAD_MISMATCH', `receipt head ${short(receipt.head?.sha, 7)} vs ${head ? '--head' : 'HEAD'} ${short(expectedHead, 7)}`);
  }
  return {
    ok: problems.length === 0,
    runId: receipt.runId,
    digest: receipt.digest,
    path: repoRelative(rootDir, file),
    problems
  };
}

module.exports = {
  usageSummary,
  usageLine,
  artifactNeeds,
  acceptedDrift,
  criterionEntry,
  formalSummary,
  needsArtifact,
  RECEIPT_FILE,
  RECEIPT_MARKDOWN_FILE,
  buildReceipt,
  writeReceipt,
  verifyReceipt,
  renderReceiptMarkdown,
  receiptDigest,
  parseEvidenceLinks
};
