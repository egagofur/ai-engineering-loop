'use strict';

// C1 (#219): a staged, cached sweep that measures what each part of the
// skill text is worth. Maintainer bench only: it never edits skill-src/ or
// the shipped skill, and its output is advice for a human.
//
// Stages: remove each file; inside files whose removal moved compliance,
// remove each section; inside sections that moved it, each atom. A target
// stops after two repeats that both show no difference. Each (target text,
// scenarios, host, model, AEL version, repeat) result is cached, so a release
// re-runs only what changed.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const atoms = require('./skill-atoms.js');

const LEVELS = Object.freeze(['file', 'section', 'atom']);
const CACHE_FILE = path.join('.ai-engineering-loop', 'bench', 'sweep-cache.json');

const hash = (value) => crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex').slice(0, 16);
const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

function readCache(rootDir) {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(rootDir, CACHE_FILE), 'utf8'));
    return value && typeof value.entries === 'object' ? value : { schemaVersion: 1, entries: {} };
  } catch {
    return { schemaVersion: 1, entries: {} };
  }
}

function writeCache(rootDir, cache) {
  const file = path.join(rootDir, CACHE_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify(cache, null, 2)}\n`, { mode: 0o600 });
}

// Targets of one level under a parent filter. Each carries the hash of the
// exact text it removes, which is the cache key part that changes on edit.
function targetsFor(skillDir, level, { files = [], within = null } = {}) {
  const fileList = files.length ? files.map((name) => atoms.resolveTarget(skillDir, name)) : atoms.skillFiles(skillDir).map((file) => atoms.resolveTarget(skillDir, file.name));
  const out = [];
  for (const file of fileList) {
    const text = fs.readFileSync(path.join(skillDir, file.rel), 'utf8');
    if (level === 'file') {
      out.push({ ...file, textHash: hash(text) });
      continue;
    }
    const parsed = atoms.parseSkill(text, file.file);
    for (const section of parsed.sections.filter((item) => item.level > 0)) {
      if (within && !within.has(`${file.file}#${section.heading}`) && !within.has(file.file)) continue;
      if (level === 'section') {
        const body = parsed.lines.slice(section.start, section.end).join('\n');
        out.push({ ...atoms.resolveTarget(skillDir, `${file.file}#${section.heading}`), textHash: hash(body) });
        continue;
      }
      for (const atom of section.atoms) {
        out.push({ spec: `atom:${atom.id}`, kind: 'atom', file: file.file, rel: file.rel, heading: section.heading, id: atom.id, chars: atom.text.length, textHash: atom.id });
      }
    }
  }
  return out;
}

// One measured cell: compliance and tokens per repeat, from cache or runOne.
function measure(target, { repeat, cache, keyBase, runOne, stats, earlyStop, baseline }) {
  const runs = [];
  let stopped = false;
  for (let index = 0; index < repeat; index += 1) {
    const key = hash({ ...keyBase, target: target ? target.textHash : 'baseline', index });
    let cell = cache.entries[key];
    if (cell) stats.cached += 1;
    else {
      cell = runOne(target ? [target] : [], index);
      cell = { complianceRate: cell?.complianceRate ?? null, tokens: cell?.tokens ?? null };
      cache.entries[key] = cell;
      stats.ran += 1;
    }
    runs.push(cell);
    if (earlyStop && baseline && index === 1 && runs.every((item) => item.complianceRate === baseline.complianceRate)) {
      stopped = index + 1 < repeat;
      break;
    }
  }
  const compliance = runs.map((item) => item.complianceRate).filter((value) => value != null);
  const tokens = runs.map((item) => item.tokens).filter((value) => value != null);
  return { complianceRate: mean(compliance), tokens: mean(tokens), repeats: runs.length, earlyStop: stopped };
}

function verdictOf(row) {
  if (row.deltaCompliance == null) return 'unknown';
  if (row.deltaCompliance < 0) return 'keep';
  if (row.deltaCompliance > 0 || (row.deltaTokens != null && row.deltaTokens < 0)) return 'prune candidate';
  return 'no effect measured';
}

// Prune candidates first (largest token saving), then the rest with the
// most harmful removal first: those are the parts that earn their cost.
function rankRows(rows) {
  const order = (row) => ({ 'prune candidate': 0, 'no effect measured': 1, keep: 2 }[row.verdict] ?? 3);
  return [...rows].sort((a, b) => order(a) - order(b)
    || (order(a) === 0 ? (a.deltaTokens ?? 0) - (b.deltaTokens ?? 0) : 0)
    || (a.deltaCompliance ?? 0) - (b.deltaCompliance ?? 0)
    || b.chars - a.chars
    || a.spec.localeCompare(b.spec));
}

function runSweep({ rootDir, skillDir, files = [], level = 'section', repeat = 3, runOne, key = {}, earlyStop = true }) {
  if (!LEVELS.includes(level)) throw Object.assign(new Error(`--level must be ${LEVELS.join('|')}`), { code: 'BENCH_USAGE' });
  if (typeof runOne !== 'function') throw new Error('runSweep needs runOne');
  const cache = readCache(rootDir);
  const keyBase = { ...key, skill: atoms.skillTreeHash(skillDir) };
  const stats = { ran: 0, cached: 0 };
  const baseline = measure(null, { repeat, cache, keyBase, runOne, stats, earlyStop: false });
  const rows = [];
  const stage = (stageLevel, within) => {
    const moved = new Set();
    for (const target of targetsFor(skillDir, stageLevel, { files, within })) {
      const result = measure(target, { repeat, cache, keyBase: { ...keyBase, skill: undefined }, runOne, stats, earlyStop, baseline });
      const row = {
        spec: target.spec,
        level: stageLevel,
        file: target.file,
        ...(target.heading ? { heading: target.heading } : {}),
        chars: target.chars,
        deltaCompliance: result.complianceRate == null || baseline.complianceRate == null ? null : result.complianceRate - baseline.complianceRate,
        deltaTokens: result.tokens == null || baseline.tokens == null ? null : result.tokens - baseline.tokens,
        repeats: result.repeats,
        earlyStop: result.earlyStop
      };
      row.verdict = verdictOf(row);
      rows.push(row);
      if (row.deltaCompliance != null && row.deltaCompliance !== 0) moved.add(stageLevel === 'file' ? target.file : `${target.file}#${target.heading}`);
    }
    return moved;
  };
  let within = null;
  for (const stageLevel of LEVELS.slice(0, LEVELS.indexOf(level) + 1)) {
    if (within && !within.size) break;
    within = stage(stageLevel, within);
  }
  writeCache(rootDir, cache);
  return { baseline, rows: rankRows(rows), stats, level, repeat };
}

function formatSweep(result) {
  const pctPoints = (value) => (value == null ? '?' : `${value >= 0 ? '+' : ''}${Math.round(value * 1000) / 10} pp`);
  const tok = (value) => (value == null ? '?' : `${value >= 0 ? '+' : ''}${Math.round(value)}`);
  const lines = [
    `Baseline: compliance ${result.baseline.complianceRate == null ? '?' : `${Math.round(result.baseline.complianceRate * 1000) / 10}%`}, tokens ${result.baseline.tokens == null ? '?' : Math.round(result.baseline.tokens)}`,
    `Runs: ${result.stats.ran} new, ${result.stats.cached} cached`,
    '',
    '| Removing | Δ compliance | Δ tokens | chars | repeats | verdict |',
    '|---|---|---|---|---|---|',
    ...result.rows.map((row) => `| \`${row.spec}\`${row.kind === 'atom' || row.level === 'atom' ? ` (${row.file} § ${row.heading})` : ''} | ${pctPoints(row.deltaCompliance)} | ${tok(row.deltaTokens)} | ${row.chars} | ${row.repeats}${row.earlyStop ? ' (early stop)' : ''} | ${row.verdict} |`),
    '',
    'Advisory only: edit skill-src/ by hand after reading the scenarios a removal touched.'
  ];
  return `${lines.join('\n')}\n`;
}

// Zero-token pre-filter: atoms in sections that no recorded bench violation
// names, largest first. Sections a violation names carry an instruction
// someone needed.
function auditStatic(rootDir, skillDir) {
  const named = new Set();
  const root = path.join(rootDir, '.ai-engineering-loop', 'bench');
  let benches = 0;
  for (const entry of fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }) : []) {
    if (!entry.isDirectory()) continue;
    try {
      const result = JSON.parse(fs.readFileSync(path.join(root, entry.name, 'results.json'), 'utf8'));
      benches += 1;
      for (const item of result.instructionViolations || []) {
        const file = path.basename(String(item.skill || '')).replace(/\.template\.md$|\.md$/, '');
        named.add(`${file}#${String(item.heading || '').toLowerCase()}`);
      }
    } catch {
      // Not a bench result.
    }
  }
  const candidates = [];
  for (const file of atoms.listAtoms(skillDir)) {
    for (const section of file.sections) {
      if (named.has(`${file.file}#${section.heading.toLowerCase()}`)) continue;
      for (const atom of section.atoms) candidates.push({ spec: `atom:${atom.id}`, file: file.file, heading: section.heading, chars: atom.chars, preview: atom.preview });
    }
  }
  candidates.sort((a, b) => b.chars - a.chars || a.spec.localeCompare(b.spec));
  return { benches, namedSections: [...named].sort(), candidates };
}

module.exports = { LEVELS, CACHE_FILE, targetsFor, runSweep, rankRows, formatSweep, auditStatic, verdictOf };
