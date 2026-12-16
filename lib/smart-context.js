'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { readJsonOptional, sha256 } = require('./fsutil.js');
const { atomicWriteJson, getCurrentRun, loadRun, runsDir } = require('./run-state.js');
const { assertBudgetAvailable } = require('./budget.js');
const { ensurePrivateRuntimeIgnores } = require('./runtime-files.js');
const {
  CONTEXT_PROFILE_LIMITS,
  estimateTokens,
  isSensitivePath,
  redactSecrets,
  resolveSafeRepoFile
} = require('./safe-context.js');
const { loadPolicy, normalizeReviewProfile } = require('./runtime-policy.js');

const DIFF_PACK_LIMITS = Object.freeze({
  lean: Object.freeze({ maxFiles: 20, maxHunksPerFile: 8, maxHunkBytes: 4_000, maxTotalBytes: 32_000 }),
  standard: Object.freeze({ maxFiles: 35, maxHunksPerFile: 12, maxHunkBytes: 8_000, maxTotalBytes: 64_000 }),
  thorough: Object.freeze({ maxFiles: 60, maxHunksPerFile: 20, maxHunkBytes: 12_000, maxTotalBytes: 128_000 })
});

const REVIEW_BUDGETS = Object.freeze({
  lean: Object.freeze({ devilAdvocateToolCalls: 8, devilAdvocateMaxFindings: 5, judgeToolCalls: 4, judgeMayReadFullDiff: false }),
  standard: Object.freeze({ devilAdvocateToolCalls: 10, devilAdvocateMaxFindings: 8, judgeToolCalls: 4, judgeMayReadFullDiff: false }),
  thorough: Object.freeze({ devilAdvocateToolCalls: 14, devilAdvocateMaxFindings: 12, judgeToolCalls: 6, judgeMayReadFullDiff: true })
});

const SMALL_TASK_LIMITS = Object.freeze({
  maxFiles: 3,
  maxChangedLines: 180
});

const SMALL_TASK_HIGH_RISK_PATTERNS = Object.freeze([
  /(^|\/)(auth|authorization|permissions?|access-control)(\/|[._-])/i,
  /(^|\/)(payments?|billing|invoices?|ledger)(\/|[._-])/i,
  /(^|\/)(migrations?|schema)(\/|[._-])/i,
  /(^|\/)(infra|terraform|k8s|kubernetes|deploy)(\/|[._-])/i,
  /(^|\/)(crypto|encryption|secrets?)(\/|[._-])/i,
  /(^|\/)(package-lock|pnpm-lock|yarn\.lock)$/i
]);

const DEFAULT_CONTEXT_IGNORE_PATTERNS = Object.freeze([
  '*.css',
  '*.map',
  '*.min.js',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'dist/',
  'build/',
  'coverage/',
  'node_modules/',
  'studio/styles.css',
  'studio/assets/',
  'docs/images/',
  '.ai-engineering-loop/'
]);

function smartContextError(message, code = 'SMART_CONTEXT_ERROR') {
  const err = new Error(message);
  err.code = code;
  return err;
}

function contextRoot(rootDir) {
  return path.join(rootDir, '.ai-engineering-loop', 'context');
}

function summaryCacheDir(rootDir) {
  return path.join(contextRoot(rootDir), 'files');
}

function git(rootDir, args) {
  return execFileSync('git', args, {
    cwd: rootDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
}

function normalizeRepoPath(relativePath) {
  return String(relativePath || '').replace(/\\/g, '/').replace(/^\.\/+/, '');
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function globToRegExp(pattern) {
  const parts = String(pattern).split('*').map(escapeRegExp);
  return new RegExp(`^${parts.join('.*')}$`);
}

function readContextIgnorePatterns(rootDir) {
  const ignorePath = path.join(rootDir, '.aelcontextignore');
  if (!fs.existsSync(ignorePath)) return [];
  return fs.readFileSync(ignorePath, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

function matchesContextIgnorePattern(relativePath, pattern) {
  const candidate = normalizeRepoPath(relativePath);
  const normalizedPattern = normalizeRepoPath(pattern);
  if (!normalizedPattern) return false;
  if (normalizedPattern.endsWith('/')) {
    return candidate === normalizedPattern.slice(0, -1) || candidate.startsWith(normalizedPattern);
  }
  if (!normalizedPattern.includes('/')) {
    const basename = path.posix.basename(candidate);
    return normalizedPattern.includes('*')
      ? globToRegExp(normalizedPattern).test(basename)
      : basename === normalizedPattern;
  }
  return normalizedPattern.includes('*')
    ? globToRegExp(normalizedPattern).test(candidate)
    : candidate === normalizedPattern;
}

function contextIgnorePatterns(rootDir) {
  return [...DEFAULT_CONTEXT_IGNORE_PATTERNS, ...readContextIgnorePatterns(rootDir)];
}

function isReviewContextIgnored(rootDir, relativePath, { includeIgnored = false } = {}) {
  if (includeIgnored) return false;
  const candidate = normalizeRepoPath(relativePath);
  return contextIgnorePatterns(rootDir).some((pattern) => matchesContextIgnorePattern(candidate, pattern));
}

// Git submodules (mode 160000) and other gitlinks are directories, not files:
// they are left out so one of them cannot fail the whole index.
const GITLINK_MODE = '160000';

function listTrackedFiles(rootDir, { includeIgnored = false } = {}) {
  return git(rootDir, ['ls-files', '-s', '-z'])
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const tab = entry.indexOf('\t');
      return { mode: entry.slice(0, entry.indexOf(' ')), path: tab >= 0 ? entry.slice(tab + 1) : '' };
    })
    .filter((entry) => entry.path && entry.mode !== GITLINK_MODE)
    .map((entry) => entry.path)
    .filter((relativePath) => !isSensitivePath(relativePath))
    .filter((relativePath) => !isReviewContextIgnored(rootDir, relativePath, { includeIgnored }));
}

function languageFor(relativePath) {
  const extension = path.extname(relativePath).replace(/^\./, '').toLowerCase();
  return extension || 'text';
}

function extractSymbols(relativePath, text) {
  const symbols = [];
  const patterns = [
    /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g,
    /\bclass\s+([A-Za-z_$][\w$]*)\b/g,
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g,
    /\bexports\.([A-Za-z_$][\w$]*)\s*=/g,
    /\bmodule\.exports\.([A-Za-z_$][\w$]*)\s*=/g,
    /^#{1,6}\s+(.+)$/gm
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const symbol = String(match[1] || '').trim();
      if (symbol && !symbols.includes(symbol)) symbols.push(symbol);
      if (symbols.length >= 20) return symbols;
    }
  }
  if (symbols.length === 0 && ['json', 'md', 'txt'].includes(languageFor(relativePath))) {
    const firstLine = text.split('\n').find((line) => line.trim());
    if (firstLine) symbols.push(firstLine.trim().slice(0, 80));
  }
  return symbols;
}

function summarizeFile(rootDir, relativePath) {
  const safe = resolveSafeRepoFile(rootDir, relativePath);
  const raw = fs.readFileSync(safe.absolute);
  const sourceSha = sha256(raw);
  const cached = readCachedSummary(rootDir, sourceSha);
  if (cached) return { ...cached, path: safe.relative, cacheHit: true };
  if (raw.includes(0)) {
    const summary = {
      path: safe.relative,
      binary: true,
      sourceSha256: sourceSha,
      sourceBytes: raw.length,
      language: languageFor(safe.relative),
      lines: null,
      symbols: []
    };
    writeCachedSummary(rootDir, summary);
    return { ...summary, cacheHit: false };
  }
  const text = raw.toString('utf8');
  const summary = {
    path: safe.relative,
    binary: false,
    sourceSha256: sourceSha,
    sourceBytes: raw.length,
    language: languageFor(safe.relative),
    lines: text.length === 0 ? 0 : text.split('\n').length,
    symbols: extractSymbols(safe.relative, text)
  };
  writeCachedSummary(rootDir, summary);
  return { ...summary, cacheHit: false };
}

function readCachedSummary(rootDir, sourceSha) {
  const filePath = path.join(summaryCacheDir(rootDir), `${sourceSha}.json`);
  const cached = readJsonOptional(filePath);
  return cached?.sourceSha256 === sourceSha ? cached : null;
}

function writeCachedSummary(rootDir, summary) {
  const filePath = path.join(summaryCacheDir(rootDir), `${summary.sourceSha256}.json`);
  atomicWriteJson(filePath, {
    path: summary.path,
    binary: summary.binary,
    sourceSha256: summary.sourceSha256,
    sourceBytes: summary.sourceBytes,
    language: summary.language,
    lines: summary.lines,
    symbols: summary.symbols
  });
}

function buildContextIndex(rootDir, { files, includeIgnored = false } = {}) {
  ensurePrivateRuntimeIgnores(rootDir);
  const hasExplicitFiles = files && files.length;
  const candidates = (hasExplicitFiles ? files : listTrackedFiles(rootDir, { includeIgnored }))
    .map((file) => String(file).trim())
    .filter(Boolean)
    .filter((file) => hasExplicitFiles || !isReviewContextIgnored(rootDir, file, { includeIgnored }));
  const summaries = [];
  const skipped = [];
  const cache = { hits: 0, misses: 0 };
  for (const candidate of [...new Set(candidates)]) {
    try {
      const summary = summarizeFile(rootDir, candidate);
      if (summary.cacheHit) cache.hits += 1;
      else cache.misses += 1;
      const { cacheHit: _cacheHit, ...publicSummary } = summary;
      summaries.push(publicSummary);
    } catch (cause) {
      if (cause.code === 'CONTEXT_FILE_MISSING') continue;
      // A file the caller named must be readable. A tracked entry that is not a
      // safe regular file (a directory, an escaping symlink) is skipped and
      // reported, so one entry never empties the whole index.
      if (hasExplicitFiles || cause.code !== 'UNSAFE_CONTEXT') throw cause;
      skipped.push({ path: candidate, reason: cause.message });
    }
  }
  const index = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    cache,
    ...(skipped.length ? { skipped } : {}),
    files: summaries.sort((left, right) => left.path.localeCompare(right.path))
  };
  const indexPath = path.join(contextRoot(rootDir), 'index.json');
  atomicWriteJson(indexPath, index);
  return {
    index,
    path: path.relative(rootDir, indexPath).split(path.sep).join('/')
  };
}

function readOrBuildContextIndex(rootDir) {
  const indexPath = path.join(contextRoot(rootDir), 'index.json');
  if (fs.existsSync(indexPath)) {
    try {
      const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      if (index?.schemaVersion === 1 && Array.isArray(index.files)) {
        return {
          index,
          path: path.relative(rootDir, indexPath).split(path.sep).join('/'),
          cacheStatus: 'existing'
        };
      }
    } catch {
      // Optional cache corruption should not make metadata-only context queries fail.
    }
  }
  return { ...buildContextIndex(rootDir), cacheStatus: 'rebuilt' };
}

function queryContextIndex(rootDir, { query, limit = 10 } = {}) {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) throw smartContextError('Context query requires a non-empty search term', 'EMPTY_CONTEXT_QUERY');
  const result = readOrBuildContextIndex(rootDir);
  const matches = result.index.files
    .map((file) => {
      const pathScore = file.path.toLowerCase().includes(needle) ? 2 : 0;
      const matchedSymbols = (file.symbols || []).filter((symbol) => String(symbol).toLowerCase().includes(needle));
      const symbolScore = matchedSymbols.length ? 3 : 0;
      return {
        path: file.path,
        language: file.language,
        lines: file.lines,
        sourceBytes: file.sourceBytes,
        symbols: matchedSymbols.slice(0, 8),
        score: pathScore + symbolScore
      };
    })
    .filter((match) => match.score > 0)
    .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path))
    .slice(0, Number(limit) || 10)
    .map(({ score: _score, ...match }) => match);
  return {
    schemaVersion: 1,
    query: needle,
    indexPath: result.path,
    cacheStatus: result.cacheStatus,
    matches
  };
}

function pathTokens(relativePath) {
  return new Set(String(relativePath || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3));
}

function relatedContextIndex(rootDir, { file, limit = 10 } = {}) {
  const target = String(file || '').trim();
  if (!target) throw smartContextError('Related context requires a repository-relative file path', 'EMPTY_RELATED_FILE');
  const result = readOrBuildContextIndex(rootDir);
  const source = result.index.files.find((entry) => entry.path === target);
  if (!source) throw smartContextError(`File is not present in the context index: ${target}`, 'FILE_NOT_INDEXED');
  const sourceTokens = pathTokens(source.path);
  const sourceSymbols = new Set((source.symbols || []).map((symbol) => String(symbol).toLowerCase()));
  const matches = result.index.files
    .filter((entry) => entry.path !== source.path)
    .map((entry) => {
      const tokens = pathTokens(entry.path);
      const tokenOverlap = [...tokens].filter((token) => sourceTokens.has(token)).length;
      const symbolOverlap = (entry.symbols || []).filter((symbol) => sourceSymbols.has(String(symbol).toLowerCase())).length;
      const sameLanguage = entry.language === source.language ? 1 : 0;
      return {
        path: entry.path,
        language: entry.language,
        lines: entry.lines,
        sourceBytes: entry.sourceBytes,
        symbols: (entry.symbols || []).slice(0, 8),
        score: tokenOverlap * 3 + symbolOverlap * 2 + sameLanguage
      };
    })
    .filter((match) => match.score > 0)
    .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path))
    .slice(0, Number(limit) || 10)
    .map(({ score: _score, ...match }) => match);
  return {
    schemaVersion: 1,
    file: source.path,
    indexPath: result.path,
    cacheStatus: result.cacheStatus,
    matches
  };
}

function parseDiff(diff) {
  const files = [];
  let currentFile = null;
  let currentHunk = null;
  for (const line of String(diff || '').split('\n')) {
    const fileMatch = line.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (fileMatch) {
      currentFile = {
        path: fileMatch[2],
        oldPath: fileMatch[1],
        hunks: []
      };
      files.push(currentFile);
      currentHunk = null;
      continue;
    }
    if (!currentFile) continue;
    if (line.startsWith('@@ ')) {
      currentHunk = { header: line, lines: [line] };
      currentFile.hunks.push(currentHunk);
      continue;
    }
    if (currentHunk) currentHunk.lines.push(line);
  }
  return files.filter((file) => file.hunks.length > 0);
}

function compactFinding(finding) {
  return {
    id: finding.id,
    axis: finding.axis,
    severity: finding.severity,
    validity: finding.validity,
    disposition: finding.disposition,
    location: finding.location,
    acceptanceCriteria: finding.acceptanceCriteria
  };
}

function pathFromFindingLocation(location) {
  const value = String(location || '').split('#')[0].trim();
  return value || null;
}

function unresolvedFindings(rootDir, runId) {
  const filePath = path.join(runsDir(rootDir), runId, 'findings.json');
  if (!fs.existsSync(filePath)) return [];
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (cause) {
    throw smartContextError(`Unable to read findings.json: ${cause.message}`, 'INVALID_FINDINGS');
  }
  return (parsed.findings || [])
    .filter((finding) => finding.validity === 'VALID')
    .filter((finding) => ['BLOCKER', 'HIGH'].includes(finding.severity) || finding.disposition === 'STRONG')
    .map(compactFinding)
    .slice(0, 20);
}

function resolveRun(rootDir, runId) {
  if (runId) return loadRun(rootDir, runId);
  const current = getCurrentRun(rootDir);
  if (!current) throw smartContextError('No current run. Pass --run <id>.', 'NO_CURRENT_RUN');
  return current;
}

function summarizeChangedFile(rootDir, relativePath) {
  try {
    return summarizeFile(rootDir, relativePath);
  } catch (cause) {
    if (cause.code === 'CONTEXT_FILE_MISSING') {
      return {
        path: relativePath,
        deleted: true,
        binary: false,
        sourceSha256: null,
        sourceBytes: 0,
        language: languageFor(relativePath),
        lines: null,
        symbols: []
      };
    }
    throw cause;
  }
}

function boundedHunks(file, limits, remainingBytes) {
  const hunks = [];
  let includedBytes = 0;
  let truncated = file.hunks.length > limits.maxHunksPerFile;
  for (const hunk of file.hunks.slice(0, limits.maxHunksPerFile)) {
    if (remainingBytes - includedBytes <= 0) {
      truncated = true;
      break;
    }
    const rawContent = hunk.lines.join('\n');
    const redacted = redactSecrets(rawContent);
    const allowed = Math.min(Buffer.byteLength(redacted.text), limits.maxHunkBytes, remainingBytes - includedBytes);
    const content = Buffer.from(redacted.text).subarray(0, allowed).toString('utf8');
    if (allowed < Buffer.byteLength(redacted.text)) truncated = true;
    includedBytes += allowed;
    hunks.push({
      header: hunk.header,
      content,
      redactions: redacted.categories,
      truncated: allowed < Buffer.byteLength(redacted.text)
    });
  }
  return { hunks, includedBytes, truncated };
}

// Blast-radius drift from verify (#71): the Devil's Advocate sees which
// changed files were outside the impact map.
function impactDriftSummary(rootDir, runId) {
  const drift = require('./impact-map.js').loadImpactDrift(rootDir, runId);
  if (!drift) return null;
  const summary = { mapStatus: drift.mapStatus, outOfMap: (drift.outOfMap || []).slice(0, 50) };
  // Design drift (#98): two short lines for the Devil's Advocate, not the lists.
  if (drift.design) {
    const d = drift.design;
    summary.design = [
      `Design ${d.path}${d.docChanged ? ' changed after the Goal was drafted' : ''}: ${d.unplanned.length} changed file(s) outside its plan${d.unplanned.length ? ` (${d.unplanned.slice(0, 3).join(', ')}${d.unplanned.length > 3 ? ', ...' : ''})` : ''}.`,
      `${d.untouched.length} planned file(s) untouched${d.untouched.length ? ` (${d.untouched.slice(0, 3).join(', ')}${d.untouched.length > 3 ? ', ...' : ''})` : ''}; check whether the plan or the diff is wrong.`
    ];
  }
  return summary;
}

function createDiffHunkPack(rootDir, { runId, base = 'HEAD', profile, includeIgnored = false } = {}) {
  const run = resolveRun(rootDir, runId);
  const policy = loadPolicy(rootDir);
  const reviewProfile = normalizeReviewProfile(profile || policy.reviewProfile);
  const limits = DIFF_PACK_LIMITS[reviewProfile];
  const contextLimits = CONTEXT_PROFILE_LIMITS[reviewProfile]['devil-advocate'];
  const diff = git(rootDir, ['diff', '--no-ext-diff', '--unified=3', base, '--']);
  const parsedDiffFiles = parseDiff(diff).filter((file) => !isSensitivePath(file.path));
  const ignoredPaths = parsedDiffFiles
    .filter((file) => isReviewContextIgnored(rootDir, file.path, { includeIgnored }))
    .map((file) => file.path);
  const allParsedFiles = parsedDiffFiles
    .filter((file) => !isReviewContextIgnored(rootDir, file.path, { includeIgnored }));
  const parsedFiles = allParsedFiles.slice(0, limits.maxFiles);
  const totalFilesTruncated = allParsedFiles.length > parsedFiles.length;
  const unresolved = unresolvedFindings(rootDir, run.runId);
  const changedPaths = allParsedFiles.map((file) => file.path);
  const focusPaths = [...new Set(unresolved
    .map((finding) => pathFromFindingLocation(finding.location))
    .filter((location) => location && changedPaths.includes(location)))];
  const files = [];
  let totalBytes = 0;
  let estimatedTokens = 0;
  for (const file of parsedFiles) {
    const remaining = limits.maxTotalBytes - totalBytes;
    if (remaining <= 0) break;
    const bounded = boundedHunks(file, limits, remaining);
    totalBytes += bounded.includedBytes;
    estimatedTokens += estimateTokens(bounded.hunks.map((hunk) => hunk.content).join('\n'));
    files.push({
      path: file.path,
      oldPath: file.oldPath === file.path ? null : file.oldPath,
      summary: summarizeChangedFile(rootDir, file.path),
      includedBytes: bounded.includedBytes,
      truncated: bounded.truncated,
      hunks: bounded.hunks
    });
  }
  if (estimatedTokens > contextLimits.maxEstimatedTokens) {
    throw smartContextError(`${reviewProfile} diff hunk pack exceeds devil-advocate token budget`, 'DIFF_PACK_TOKEN_LIMIT');
  }
  // Project learnings (#61) the Devil's Advocate should not have to rediscover.
  const { LEARNINGS_BUDGET_SHARE, selectLearnings } = require('./learn.js');
  const learned = selectLearnings(rootDir, {
    files: changedPaths,
    budgetTokens: Math.min(
      contextLimits.maxEstimatedTokens * LEARNINGS_BUDGET_SHARE,
      contextLimits.maxEstimatedTokens - estimatedTokens
    )
  });
  estimatedTokens += learned.estimatedTokens;
  assertBudgetAvailable(rootDir, { runId: run.runId, estimatedTokens });
  const pack = {
    schemaVersion: 1,
    runId: run.runId,
    reviewProfile,
    base,
    createdAt: new Date().toISOString(),
    mode: 'diff-hunks',
    limits,
    reviewBudget: REVIEW_BUDGETS[reviewProfile],
    totalBytes,
    estimatedTokens,
    truncated: totalFilesTruncated || files.some((file) => file.truncated),
    reviewDelta: {
      previousDiffHash: run.artifacts?.diff?.sha256 || null,
      currentDiffHash: sha256(diff),
      changedPaths,
      ignoredPaths,
      unresolvedFindingIds: unresolved.map((finding) => finding.id),
      focusPaths
    },
    unresolvedFindings: unresolved,
    impactDrift: impactDriftSummary(rootDir, run.runId),
    learnings: learned.learnings,
    files
  };
  const packPath = path.join(runsDir(rootDir), run.runId, 'context', 'diff-hunks.json');
  atomicWriteJson(packPath, pack);
  return {
    pack,
    path: path.relative(rootDir, packPath).split(path.sep).join('/')
  };
}

function changedLineCount(diff) {
  let count = 0;
  for (const line of String(diff || '').split('\n')) {
    if ((line.startsWith('+') && !line.startsWith('+++')) || (line.startsWith('-') && !line.startsWith('---'))) count += 1;
  }
  return count;
}

function assessSmallTaskFastPath(rootDir, { base = 'HEAD', includeIgnored = false } = {}) {
  const diff = git(rootDir, ['diff', '--no-ext-diff', '--unified=0', base, '--']);
  const parsedFiles = parseDiff(diff).filter((file) => !isSensitivePath(file.path));
  const ignoredDiffPaths = parsedFiles
    .filter((file) => isReviewContextIgnored(rootDir, file.path, { includeIgnored }))
    .map((file) => file.path);
  const files = parsedFiles
    .filter((file) => !isReviewContextIgnored(rootDir, file.path, { includeIgnored }));
  const allUntrackedPaths = git(rootDir, ['ls-files', '--others', '--exclude-standard'])
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((filePath) => !filePath.startsWith('.ai-engineering-loop/'))
    .filter((filePath) => !isSensitivePath(filePath));
  const ignoredUntrackedPaths = allUntrackedPaths
    .filter((filePath) => isReviewContextIgnored(rootDir, filePath, { includeIgnored }));
  const untrackedPaths = allUntrackedPaths
    .filter((filePath) => !isReviewContextIgnored(rootDir, filePath, { includeIgnored }));
  const changedPaths = [...new Set([...files.map((file) => file.path), ...untrackedPaths])];
  const ignoredPaths = [...new Set([...ignoredDiffPaths, ...ignoredUntrackedPaths])];
  const untrackedLines = untrackedPaths.reduce((sum, filePath) => {
    try {
      const file = resolveSafeRepoFile(rootDir, filePath);
      const raw = fs.readFileSync(file.absolute);
      if (raw.includes(0)) return sum + SMALL_TASK_LIMITS.maxChangedLines + 1;
      return sum + raw.toString('utf8').split('\n').length;
    } catch {
      return sum;
    }
  }, 0);
  const changedLines = changedLineCount(diff) + untrackedLines;
  const riskyPaths = changedPaths.filter((filePath) => SMALL_TASK_HIGH_RISK_PATTERNS.some((pattern) => pattern.test(filePath)));
  const reasons = [];
  if (changedPaths.length === 0) reasons.push('NO_DIFF');
  if (changedPaths.length > SMALL_TASK_LIMITS.maxFiles) reasons.push('TOO_MANY_FILES');
  if (changedLines > SMALL_TASK_LIMITS.maxChangedLines) reasons.push('TOO_MANY_CHANGED_LINES');
  if (riskyPaths.length) reasons.push('HIGH_RISK_PATH');
  return {
    schemaVersion: 1,
    eligible: reasons.length === 0,
    recommendedProfile: reasons.length === 0 ? 'lean' : 'standard',
    limits: SMALL_TASK_LIMITS,
    changedPaths,
    ignoredPaths,
    changedLines,
    riskyPaths,
    reasons
  };
}

function smartContextSummary(result) {
  if (result.pack) {
    return {
      schemaVersion: result.pack.schemaVersion,
      runId: result.pack.runId,
      reviewProfile: result.pack.reviewProfile,
      path: result.path,
      files: result.pack.files.length,
      totalBytes: result.pack.totalBytes,
      estimatedTokens: result.pack.estimatedTokens,
      truncated: result.pack.truncated,
      unresolvedFindings: result.pack.unresolvedFindings.length,
      ignoredPaths: result.pack.reviewDelta?.ignoredPaths?.length || 0,
      impactDrift: result.pack.impactDrift || null,
      reviewBudget: result.pack.reviewBudget
    };
  }
  return {
    schemaVersion: result.index.schemaVersion,
    path: result.path,
    files: result.index.files.length
  };
}

module.exports = {
  DIFF_PACK_LIMITS,
  DEFAULT_CONTEXT_IGNORE_PATTERNS,
  REVIEW_BUDGETS,
  SMALL_TASK_LIMITS,
  assessSmallTaskFastPath,
  buildContextIndex,
  createDiffHunkPack,
  isReviewContextIgnored,
  queryContextIndex,
  relatedContextIndex,
  parseDiff,
  smartContextSummary
};
