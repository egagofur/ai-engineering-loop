'use strict';

// Specbooks: folders of Markdown specs (requirements, FSDs, test scenarios)
// registered once per machine and used as the source of truth by Studio and
// by agents. Everything here is deterministic: the index is built from file
// text (titles, headings, ids, routes, cross-links), never by a model, and is
// rebuilt only when a file changes. Agents read the compact index and search
// results instead of whole specs, which keeps their context small.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { readUserConfig, writeUserConfig, userStateDir } = require('../user-state.js');
const { writePrivateJson } = require('../fsutil.js');

const MAX_FILES = 2000;
const MAX_FILE_BYTES = 1024 * 1024;
const SKIP = new Set(['.git', 'node_modules', '.ai-engineering-loop', 'dist', 'build', '.next']);
const KINDS = [
  ['requirement', /(^|\/)(requirements?|req|prd|brd)(\/|$)/i],
  ['fsd', /(^|\/)(fsd|functional|design|spec)(\/|$)/i],
  ['test', /(^|\/)(test-?scenarios?|tests?|qa|uat)(\/|$)/i],
  ['decision', /(^|\/)(adr|decisions?)(\/|$)/i]
];
const FEATURE_ID = /\*\*Feature ID:\*\*\s*`?([A-Z][A-Z0-9-]{1,40})`?/g;
const CODE_ID = /\b([A-Z]{2,8}(?:-[A-Z]{2,8})?-\d{2,4})\b/g;
const TEST_ID = /\bTS-\d{1,4}\b/g;
const GAP_ID = /\bGAP-\d{1,4}\b/g;
const ROUTE = /`(\/[a-z0-9][a-z0-9\-/[\]{}:._]*)`/gi;
const DOC_LINK = /([A-Za-z0-9_.\-/]+\.md)\b/g;
const STOP = new Set('the a an and or of for to in on at by with from is are be as this that dan atau yang di ke dari untuk pada dengan ini itu be fe bug fix add update master data'.split(' '));

function specError(message, code, fix) {
  return Object.assign(new Error(message), { code, fix });
}

function slugId(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'specbook';
}

function registry(home) {
  const studio = readUserConfig(home).studio;
  const list = studio && Array.isArray(studio.specbooks) ? studio.specbooks : [];
  return list.filter((entry) => entry && typeof entry.path === 'string' && typeof entry.id === 'string');
}

function addSpecbook(home, target, { name = null, projects = [] } = {}) {
  const real = (() => {
    try {
      return fs.realpathSync(String(target || '').replace(/^~(?=$|\/)/, require('os').homedir()));
    } catch {
      throw specError(`Folder not found: ${target}`, 'SPECBOOK_NOT_FOUND', 'Give the full path of the specbook folder');
    }
  })();
  if (!fs.statSync(real).isDirectory()) throw specError('A specbook is a folder of Markdown files', 'SPECBOOK_NOT_FOUND', 'Pick the folder that holds the specs');
  const list = registry(home);
  const existing = list.find((entry) => entry.path === real);
  const base = slugId(name || path.basename(real));
  let id = existing ? existing.id : base;
  for (let n = 2; !existing && list.some((entry) => entry.id === id); n += 1) id = `${base}-${n}`;
  const entry = { id, name: name || (existing && existing.name) || path.basename(real), path: real, projects: [...new Set([...(existing ? existing.projects || [] : []), ...projects.map(projectKey)])] };
  const next = [...list.filter((item) => item.path !== real), entry];
  const config = readUserConfig(home);
  writeUserConfig({ studio: { ...(config.studio || {}), specbooks: next } }, home);
  return entry;
}

// Link or unlink a project (by its path) to a registered specbook.
// Projects are stored as absolute real paths, so "backend" can never match
// an unrelated ~/old/backend.
function projectKey(value) {
  const raw = String(value || '').replace(/^~(?=$|\/)/, require('os').homedir());
  const full = path.resolve(raw);
  try {
    return fs.realpathSync(full);
  } catch {
    return full;
  }
}

function linkProject(home, id, projectPath, link = true) {
  const list = registry(home);
  const entry = list.find((item) => item.id === id);
  if (!entry) throw specError(`No specbook with id ${id}`, 'SPECBOOK_NOT_FOUND', 'ael specbook list');
  const key = projectKey(projectPath);
  const projects = new Set(entry.projects || []);
  const unlinked = new Set(entry.unlinked || []);
  // Unlinking also overrides "the specbook sits inside this project".
  if (link) {
    projects.add(key);
    unlinked.delete(key);
  } else {
    projects.delete(key);
    unlinked.add(key);
  }
  const next = list.map((item) => (item.id === id ? { ...item, projects: [...projects], unlinked: [...unlinked] } : item));
  const config = readUserConfig(home);
  writeUserConfig({ studio: { ...(config.studio || {}), specbooks: next } }, home);
  return next.find((item) => item.id === id);
}

function removeSpecbook(home, id) {
  const list = registry(home);
  if (!list.some((entry) => entry.id === id)) throw specError(`No specbook with id ${id}`, 'SPECBOOK_NOT_FOUND', 'ael specbook list');
  const config = readUserConfig(home);
  writeUserConfig({ studio: { ...(config.studio || {}), specbooks: list.filter((entry) => entry.id !== id) } }, home);
}

const MAX_DIRS = 4000;

function markdownFiles(root) {
  const out = [];
  let dirs = 0;
  const walk = (dir) => {
    if (out.length >= MAX_FILES || dirs >= MAX_DIRS) return;
    dirs += 1;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name) && !entry.name.startsWith('.')) walk(full);
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        out.push(full);
      }
      if (out.length >= MAX_FILES) return;
    }
  };
  walk(root);
  return out;
}

const uniq = (list, cap = 200) => [...new Set(list)].slice(0, cap);
const all = (text, pattern, group = 0) => [...text.matchAll(pattern)].map((match) => match[group]);

function kindOf(rel) {
  for (const [kind, pattern] of KINDS) if (pattern.test(rel)) return kind;
  return 'other';
}

function describe(root, file) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  const stat = fs.statSync(file);
  const text = stat.size > MAX_FILE_BYTES ? fs.readFileSync(file, 'utf8').slice(0, MAX_FILE_BYTES) : fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  const titleLine = lines.find((line) => /^#\s+/.test(line));
  const headings = lines.filter((line) => /^#{2,3}\s+/.test(line)).map((line) => ({ level: line.match(/^#+/)[0].length, text: line.replace(/^#+\s+/, '').replace(/[*_`]/g, '').trim() })).slice(0, 80);
  const status = (text.match(/^Status:\s*(.+)$/im) || [])[1] || null;
  const links = uniq(all(text, DOC_LINK, 1).map((link) => link.replace(/^\.?\//, '')).filter((link) => link !== rel), 60);
  return {
    path: rel,
    kind: kindOf(rel),
    title: titleLine ? titleLine.replace(/^#\s+/, '').replace(/[*_`]/g, '').trim() : path.basename(rel, '.md'),
    status,
    headings,
    features: uniq([...all(text, FEATURE_ID, 1), ...all(text, CODE_ID, 1).filter((id) => !/^(TS|GAP)-/.test(id))]),
    tests: uniq(all(text, TEST_ID)),
    gaps: uniq(all(text, GAP_ID)),
    routes: uniq(all(text, ROUTE, 1), 60),
    links,
    words: text.split(/\s+/).filter(Boolean).length,
    bytes: stat.size,
    mtimeMs: stat.mtimeMs,
    sha: crypto.createHash('sha1').update(text).digest('hex')
  };
}

function indexFile(home, id) {
  return path.join(userStateDir(home), 'specbooks', slugId(id), 'index.json');
}

function stampOf(files) {
  return crypto.createHash('sha1').update(files.map((file) => {
    const stat = fs.statSync(file);
    return `${file}:${stat.size}:${stat.mtimeMs}`;
  }).join('\n')).digest('hex');
}

// Returns the index, rebuilding it only when a file was added, removed or changed.
function buildIndex(home, entry, { force = false } = {}) {
  if (!fs.existsSync(entry.path)) throw specError(`Specbook folder is missing: ${entry.path}`, 'SPECBOOK_NOT_FOUND', `ael specbook remove ${entry.id}`);
  const files = markdownFiles(entry.path);
  const stamp = stampOf(files);
  const file = indexFile(home, entry.id);
  if (!force) {
    try {
      const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (cached.stamp === stamp && cached.schemaVersion === 1) return cached;
    } catch {}
  }
  const docs = files.map((one) => describe(entry.path, one));
  const index = {
    schemaVersion: 1,
    id: entry.id,
    name: entry.name,
    path: entry.path,
    stamp,
    hash: crypto.createHash('sha256').update(docs.map((doc) => `${doc.path}:${doc.sha}`).join('\n')).digest('hex'),
    builtAt: new Date().toISOString(),
    counts: docs.reduce((acc, doc) => ({ ...acc, [doc.kind]: (acc[doc.kind] || 0) + 1 }), {}),
    docs
  };
  writePrivateJson(file, index);
  return index;
}

function words(text) {
  return String(text || '').toLowerCase().replace(/\[[^\]]*\]/g, ' ').split(/[^a-z0-9À-ɏ]+/).filter((word) => word.length > 2 && !STOP.has(word));
}

function scoreDoc(doc, query, tokens) {
  let score = 0;
  const upper = query.toUpperCase();
  for (const id of [...doc.features, ...doc.tests, ...doc.gaps]) if (upper.includes(id)) score += 12;
  const title = new Set(words(doc.title));
  const pathWords = new Set(words(doc.path.replace(/\.md$/, '').replace(/[/-]/g, ' ')));
  const heads = new Set(doc.headings.flatMap((heading) => words(heading.text)));
  for (const token of tokens) {
    if (title.has(token)) score += 4;
    if (pathWords.has(token)) score += 3;
    if (heads.has(token)) score += 1;
  }
  if (tokens.length && words(doc.title).join(' ').includes(tokens.join(' '))) score += 6;
  if (score && doc.kind !== 'other') score += 3;
  return score;
}

function search(index, query, { limit = 8, kind = null } = {}) {
  const tokens = uniq(words(query));
  if (!tokens.length && !/[A-Z]+-\d+/.test(query)) return [];
  return index.docs
    .filter((doc) => !kind || doc.kind === kind)
    .map((doc) => ({ doc, score: scoreDoc(doc, query, tokens) }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.doc.path.localeCompare(b.doc.path))
    .slice(0, limit)
    .map(({ doc, score }) => ({ path: doc.path, kind: doc.kind, title: doc.title, score, headings: doc.headings.slice(0, 6).map((heading) => heading.text) }));
}

// A card is linked to the specs that share its words or ids strongly enough.
function relatedSpecs(index, title, { limit = 3, minimum = 7, relative = 0.6 } = {}) {
  const hits = search(index, title, { limit: limit * 3 });
  const top = hits.length ? hits[0].score : 0;
  return hits.filter((hit) => hit.score >= Math.max(minimum, top * relative)).slice(0, limit);
}

function readDoc(entry, index, rel) {
  const doc = index.docs.find((item) => item.path === rel);
  if (!doc) throw specError('That file is not part of this specbook', 'SPECBOOK_DOC_NOT_FOUND', 'Pick a document from the specbook list');
  const full = path.join(entry.path, ...doc.path.split('/'));
  const real = fs.realpathSync(full);
  if (!real.startsWith(fs.realpathSync(entry.path) + path.sep)) throw specError('That file is outside the specbook', 'PATH_OUTSIDE_SCOPE', 'Pick a document from the specbook list');
  const text = fs.readFileSync(real, 'utf8');
  return { ...doc, markdown: text.length > MAX_FILE_BYTES ? text.slice(0, MAX_FILE_BYTES) : text };
}

function backlinks(index, rel) {
  const name = rel.split('/').pop();
  return index.docs.filter((doc) => doc.path !== rel && doc.links.some((link) => link === rel || link.endsWith(`/${rel}`) || link.endsWith(name))).map((doc) => ({ path: doc.path, title: doc.title, kind: doc.kind }));
}

// Specbooks of a project: the ones linked to it, plus the ones inside its
// folder when no other registered project sits deeper around that folder
// (a home folder registered as a project does not own every spec below it).
function specbookFor(home, projectPath, allProjects = [projectPath]) {
  const inside = (folder, root) => folder.startsWith(root + path.sep);
  const key = projectKey(projectPath);
  return registry(home).filter((entry) => {
    if ((entry.unlinked || []).includes(key)) return false;
    for (const item of entry.projects || []) {
      if (path.isAbsolute(item) ? projectKey(item) === key : legacyMatch(item, projectPath, allProjects)) return true;
    }
    if (!inside(entry.path, projectPath)) return false;
    return !allProjects.some((other) => other !== projectPath && other.length > projectPath.length && inside(entry.path, other));
  });
}

// Older configs stored a bare name ("backend"). It still counts, but only
// when exactly one registered project ends with that name.
function legacyMatch(item, projectPath, allProjects) {
  const ends = (candidate) => candidate === item || candidate.endsWith(`${path.sep}${item}`) || candidate.endsWith(`/${item}`);
  return ends(projectPath) && allProjects.filter(ends).length === 1;
}

// Candidate specbook folders inside registered projects (for "Add specbook").
function candidates(home, projectPaths) {
  const known = new Set(registry(home).map((entry) => entry.path));
  const found = [];
  for (const root of projectPaths) {
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !/spec/i.test(entry.name) || entry.name.startsWith('.')) continue;
      const full = fs.realpathSync(path.join(root, entry.name));
      if (known.has(full)) continue;
      const count = markdownFiles(full).length;
      if (count >= 3) found.push({ key: crypto.createHash('sha256').update(full).digest('hex').slice(0, 16), path: full, name: entry.name, files: count, project: root, label: `${path.basename(root)}/${entry.name}` });
    }
  }
  return found;
}

module.exports = { registry, addSpecbook, linkProject, removeSpecbook, buildIndex, indexFile, search, relatedSpecs, readDoc, backlinks, specbookFor, candidates, markdownFiles, kindOf };
