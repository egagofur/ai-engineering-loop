'use strict';

// Read-only access to packaged specs. Host skills cite `ai-engineering-loop docs <name>`
// instead of repository-relative paths such as `core/grill-policy.md`, because
// target repositories never contain the package's core/ or policies/ (issue #27).

const fs = require('fs');
const path = require('path');

// Loop stage references are generated host-neutral copies (issue #35).
const DOC_ROOTS = Object.freeze(['core', 'policies', 'profiles', 'agents', 'adapters', '.agents/skills/ael/references']);

function packageRoot() {
  return path.join(__dirname, '..');
}

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, out);
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(abs);
  }
}

function listDocs(root = packageRoot()) {
  const files = [];
  for (const dir of DOC_ROOTS) walk(path.join(root, dir), files);
  const counts = new Map();
  const docs = files.map((abs) => {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    const base = path.basename(rel, '.md');
    counts.set(base, (counts.get(base) || 0) + 1);
    return { rel, base, bytes: fs.statSync(abs).size };
  });
  return docs
    .map((doc) => ({ ...doc, name: counts.get(doc.base) === 1 && doc.base !== 'SKILL' ? doc.base : doc.rel.replace(/\.md$/, '') }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function resolveDoc(name, root = packageRoot()) {
  const wanted = String(name || '').replace(/\.md$/, '').replace(/\\/g, '/');
  if (!wanted || wanted.includes('..')) return null;
  return listDocs(root).find((doc) => doc.name === wanted || doc.rel.replace(/\.md$/, '') === wanted) || null;
}

function extractSection(markdown, heading) {
  const lines = String(markdown).split('\n');
  const needle = String(heading).trim().toLowerCase();
  const start = lines.findIndex((line) => /^#{1,6}\s/.test(line) && line.replace(/^#{1,6}\s+/, '').trim().toLowerCase().includes(needle));
  if (start === -1) return null;
  const level = lines[start].match(/^#+/)[0].length;
  const out = [lines[start]];
  for (let index = start + 1; index < lines.length; index += 1) {
    const match = lines[index].match(/^(#{1,6})\s/);
    if (match && match[1].length <= level) break;
    out.push(lines[index]);
  }
  return out.join('\n').replace(/\s+$/, '');
}

// Names agents guess from gate errors and config keys, mapped to the doc that
// covers them, so a guess costs one call instead of a `docs list` detour.
const ALIASES = Object.freeze({
  'fail-once': 'proof-ledger',
  fail_once: 'proof-ledger',
  mutation: 'proof-ledger',
  mutate: 'proof-ledger',
  proofs: 'proof-ledger',
  'formal-verification': 'prove',
  formal_tier: 'prove',
  formal_unproven: 'prove',
  goal_formal_missing: 'prove',
  'prove-adapter': 'prove',
  backbone_prove_placement: 'prove',
  formal_incomplete: 'prove',
  ac_binding: 'goal-contract',
  'ac-binding': 'goal-contract',
  AC_UNBOUND: 'goal-contract',
  GOAL_AC_UNBOUND: 'goal-contract',
  contract: 'goal-contract',
  'contract-seal': 'goal-contract',
  CONTRACT_CHANGED: 'goal-contract',
  property: 'verification-loop',
  property_checks: 'verification-loop',
  'property-checks': 'verification-loop'
});

// Up to three doc names that share a word with the unknown one.
function suggestDocs(name, root = packageRoot()) {
  const words = String(name || '').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2);
  if (!words.length) return [];
  return listDocs(root)
    .map((doc) => ({ name: doc.name, score: words.filter((word) => doc.name.toLowerCase().includes(word)).length }))
    .filter((doc) => doc.score > 0)
    .sort((a, b) => b.score - a.score || a.name.length - b.name.length)
    .slice(0, 3)
    .map((doc) => doc.name);
}

function readDoc(name, { section = null, root = packageRoot() } = {}) {
  const alias = ALIASES[String(name || '').replace(/\.md$/, '').toLowerCase()];
  const doc = resolveDoc(name, root) || (alias ? resolveDoc(alias, root) : null);
  if (!doc) {
    const near = suggestDocs(name, root);
    const err = new Error(`Unknown doc "${name}".${near.length ? ` Did you mean: ${near.join(', ')}?` : ''} Run "ai-engineering-loop docs list".`);
    err.code = 'UNKNOWN_DOC';
    throw err;
  }
  const text = fs.readFileSync(path.join(root, doc.rel), 'utf8').replace(/\r\n?/g, '\n');
  if (!section) return { ...doc, text };
  const part = extractSection(text, section);
  if (part == null) {
    const headings = [...text.matchAll(/^#{2,3}\s+(.+)$/gm)].map((match) => match[1].trim());
    const err = new Error(`Section "${section}" not found in ${doc.rel}. Sections: ${headings.join('; ')}`);
    err.code = 'UNKNOWN_SECTION';
    throw err;
  }
  return { ...doc, section, text: part };
}

module.exports = {
  DOC_ROOTS,
  listDocs,
  resolveDoc,
  readDoc,
  extractSection
};
