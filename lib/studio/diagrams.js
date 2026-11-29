'use strict';

// Studio diagrams (W-12), all deterministic:
// - changesOf: what a Run actually changed, from runs/<id>/diff.patch, by
//   area, set against the files the impact map predicted.
// - DBML: tables, columns and references from a project's .dbml files.
// - specbookMap: the shape of a specbook from its index (kinds, folders,
//   cross-links). An agent-written overview is cached by index hash
//   (specbookOverview / saveOverview); Studio only reads it.

const fs = require('fs');
const path = require('path');

const MAX_PATCH = 16 * 1024 * 1024;
const MAX_DBML = 2 * 1024 * 1024;

// --- what a Run changed -------------------------------------------------

function parsePatch(text) {
  const files = [];
  let current = null;
  for (const line of String(text).split('\n')) {
    if (line.startsWith('diff --git ')) {
      const match = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      current = { path: match ? match[2] : line.slice(11), from: match ? match[1] : null, added: 0, removed: 0, status: 'modified', binary: false };
      files.push(current);
    } else if (!current) continue;
    else if (line.startsWith('new file mode')) current.status = 'added';
    else if (line.startsWith('deleted file mode')) current.status = 'deleted';
    else if (line.startsWith('rename from ')) current.status = 'renamed';
    else if (line.startsWith('Binary files ')) current.binary = true;
    else if (line.startsWith('+') && !line.startsWith('+++')) current.added += 1;
    else if (line.startsWith('-') && !line.startsWith('---')) current.removed += 1;
  }
  return files;
}

// "src/billing/invoice.js" -> "src/billing"; "README.md" -> "(root)".
function areaOf(file) {
  const parts = file.split('/');
  if (parts.length === 1) return '(root)';
  return parts.slice(0, Math.min(2, parts.length - 1)).join('/');
}

function changesOf(root, runId) {
  const dir = path.join(root, '.ai-engineering-loop', 'runs', runId);
  const patchFile = path.join(dir, 'diff.patch');
  let text = null;
  try {
    const stat = fs.lstatSync(patchFile);
    if (stat.isFile() && stat.size <= MAX_PATCH) text = fs.readFileSync(patchFile, 'utf8');
  } catch {}
  if (text === null) return null;
  const files = parsePatch(text);
  let predicted = [];
  try {
    const map = JSON.parse(fs.readFileSync(path.join(dir, 'impact-map.json'), 'utf8'));
    predicted = (map.files || []).map((entry) => entry.path).filter(Boolean);
  } catch {}
  const touched = new Set(files.map((file) => file.path));
  const areas = new Map();
  for (const file of files) {
    const name = areaOf(file.path);
    const area = areas.get(name) || { name, files: [], added: 0, removed: 0 };
    area.files.push({ ...file, predicted: predicted.includes(file.path) });
    area.added += file.added;
    area.removed += file.removed;
    areas.set(name, area);
  }
  return {
    runId,
    totals: { files: files.length, added: files.reduce((sum, file) => sum + file.added, 0), removed: files.reduce((sum, file) => sum + file.removed, 0) },
    areas: [...areas.values()].sort((a, b) => (b.added + b.removed) - (a.added + a.removed) || a.name.localeCompare(b.name)),
    impact: predicted.length ? {
      predicted: predicted.length,
      hit: predicted.filter((file) => touched.has(file)).length,
      outside: files.filter((file) => !predicted.includes(file.path)).map((file) => file.path),
      untouched: predicted.filter((file) => !touched.has(file))
    } : null
  };
}

// --- DBML ------------------------------------------------------------------

const unquote = (value) => String(value || '').trim().replace(/^["'`]|["'`]$/g, '');
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'vendor', '.next', 'coverage', '.ai-engineering-loop']);

function stripComments(text) {
  return String(text).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

// Finds `{ ... }` bodies with a depth counter (linear, no nested regex).
function blocks(text, keyword) {
  const out = [];
  const pattern = new RegExp(`(^|\\n)\\s*${keyword}\\s+([^{\\n]+)\\{`, 'gi');
  let match;
  while ((match = pattern.exec(text))) {
    let depth = 1;
    let at = pattern.lastIndex;
    const start = at;
    while (at < text.length && depth) {
      if (text[at] === '{') depth += 1;
      else if (text[at] === '}') depth -= 1;
      at += 1;
    }
    out.push({ head: match[2].trim(), body: text.slice(start, at - 1) });
    pattern.lastIndex = at;
  }
  return out;
}

function refEnds(text) {
  const match = String(text).match(/([\w."`]+)\.([\w"`]+)\s*([<>-]|<>)\s*([\w."`]+)\.([\w"`]+)/);
  if (!match) return null;
  const table = (value) => unquote(value.split('.').pop());
  return { from: { table: table(match[1]), column: unquote(match[2]) }, kind: match[3], to: { table: table(match[4]), column: unquote(match[5]) } };
}

function parseDbml(source) {
  const text = stripComments(source);
  const tables = [];
  const refs = [];
  for (const block of blocks(text, 'Table')) {
    const head = block.head.replace(/\[[^\]]*\]$/, '').trim();
    const alias = (head.match(/\bas\s+([\w"`]+)/i) || [])[1];
    const name = unquote(head.replace(/\s+as\s+[\w"`]+/i, '').split('.').pop());
    const columns = [];
    for (const raw of block.body.split('\n')) {
      const line = raw.trim();
      if (!line || /^(indexes|note|Note)\b/.test(line) || line.startsWith('}') || line.startsWith('(')) continue;
      const match = line.match(/^("[^"]+"|`[^`]+`|[\w]+)\s+("[^"]+"|[\w.()[\]",\s]+?)(?:\s*\[(.*)\])?\s*$/);
      if (!match) continue;
      const settings = (match[3] || '').toLowerCase();
      const column = { name: unquote(match[1]), type: unquote(match[2]).replace(/\s+/g, ''), pk: /\bpk\b|primary key/.test(settings), notNull: /not null/.test(settings), unique: /\bunique\b/.test(settings) };
      const inline = (match[3] || '').match(/ref:\s*([<>-]|<>)\s*([\w."`]+)\.([\w"`]+)/i);
      if (inline) refs.push({ from: { table: name, column: column.name }, kind: inline[1], to: { table: unquote(inline[2].split('.').pop()), column: unquote(inline[3]) } });
      columns.push(column);
    }
    if (block.body.match(/indexes\s*\{/i)) {
      // composite primary keys: (a, b) [pk]
      for (const pk of block.body.matchAll(/\(([^)]+)\)\s*\[[^\]]*\bpk\b[^\]]*\]/gi)) {
        for (const columnName of pk[1].split(',').map(unquote)) {
          const column = columns.find((item) => item.name === columnName);
          if (column) column.pk = true;
        }
      }
    }
    tables.push({ name, alias: alias ? unquote(alias) : null, columns });
  }
  for (const match of text.matchAll(/(^|\n)\s*Ref\b[^:{\n]*:\s*([^\n]+)/gi)) {
    const ref = refEnds(match[2]);
    if (ref) refs.push(ref);
  }
  for (const block of blocks(text, 'Ref')) {
    for (const line of block.body.split('\n')) {
      const ref = refEnds(line);
      if (ref) refs.push(ref);
    }
  }
  const byAlias = new Map(tables.filter((table) => table.alias).map((table) => [table.alias, table.name]));
  const known = new Set(tables.map((table) => table.name));
  const resolved = refs
    .map((ref) => ({ ...ref, from: { ...ref.from, table: byAlias.get(ref.from.table) || ref.from.table }, to: { ...ref.to, table: byAlias.get(ref.to.table) || ref.to.table } }))
    .filter((ref) => known.has(ref.from.table) && known.has(ref.to.table));
  for (const ref of resolved) {
    // The many side holds the foreign key.
    const fkSide = ref.kind === '<' ? ref.to : ref.from;
    const table = tables.find((item) => item.name === fkSide.table);
    const column = table && table.columns.find((item) => item.name === fkSide.column);
    if (column) column.fk = true;
  }
  return { tables, refs: resolved };
}

function findDbml(root, { depth = 4, limit = 20 } = {}) {
  const found = [];
  const walk = (dir, level) => {
    if (level > depth || found.length >= limit) return;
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
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) walk(full, level + 1);
      } else if (entry.isFile() && /\.dbml$/i.test(entry.name)) found.push(path.relative(root, full).split(path.sep).join('/'));
      if (found.length >= limit) return;
    }
  };
  walk(root, 0);
  return found;
}

function readDbml(root, rel) {
  const files = findDbml(root);
  if (!files.includes(rel)) return null;
  const full = path.join(root, rel);
  const stat = fs.statSync(full);
  if (stat.size > MAX_DBML) throw Object.assign(new Error('The .dbml file is larger than 2 MB'), { code: 'DBML_TOO_LARGE' });
  return parseDbml(fs.readFileSync(full, 'utf8'));
}

// --- specbook map and cached overview -------------------------------------

function specbookMap(index) {
  const folders = new Map();
  for (const doc of index.docs) {
    const folder = doc.path.includes('/') ? doc.path.split('/').slice(0, -1).join('/') : '(root)';
    const item = folders.get(folder) || { folder, kinds: {}, docs: 0, features: 0 };
    item.docs += 1;
    item.kinds[doc.kind] = (item.kinds[doc.kind] || 0) + 1;
    item.features += doc.features.length;
    folders.set(folder, item);
  }
  const names = new Set(index.docs.map((doc) => doc.path));
  const folderOf = (rel) => (rel.includes('/') ? rel.split('/').slice(0, -1).join('/') : '(root)');
  const links = new Map();
  for (const doc of index.docs) {
    for (const link of doc.links) {
      const target = [...names].find((name) => name === link || name.endsWith(`/${link}`));
      if (!target || target === doc.path) continue;
      const key = `${folderOf(doc.path)}→${folderOf(target)}`;
      if (folderOf(doc.path) !== folderOf(target)) links.set(key, (links.get(key) || 0) + 1);
    }
  }
  return {
    counts: index.counts,
    folders: [...folders.values()].sort((a, b) => b.docs - a.docs),
    links: [...links.entries()].map(([key, count]) => ({ from: key.split('→')[0], to: key.split('→')[1], count })).sort((a, b) => b.count - a.count).slice(0, 40)
  };
}

const overviewFile = (home, id) => path.join(home, '.ai-engineering-loop', 'specbooks', id, 'overview.json');

// A compact brief for an agent writing the overview: folders, titles and
// ids only, capped, so the agent reads ~2k tokens instead of whole specs.
function overviewBrief(index, { maxChars = 8000 } = {}) {
  const lines = [`Specbook with ${index.docs.length} documents (${Object.entries(index.counts).map(([kind, n]) => `${n} ${kind}`).join(', ')}).`, ''];
  for (const folder of specbookMap(index).folders) {
    lines.push(`## ${folder.folder}`);
    for (const doc of index.docs.filter((item) => (item.path.includes('/') ? item.path.split('/').slice(0, -1).join('/') : '(root)') === folder.folder)) {
      lines.push(`- ${doc.title}${doc.features.length ? ` [${doc.features.slice(0, 3).join(', ')}]` : ''}${doc.status ? ` (${doc.status})` : ''}`);
    }
  }
  const text = lines.join('\n');
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n… (cut at ${maxChars} characters)` : text;
}

function saveOverview(home, id, index, markdown, { by = null } = {}) {
  const body = String(markdown || '').trim();
  if (!body) throw Object.assign(new Error('The overview is empty'), { code: 'OVERVIEW_EMPTY' });
  if (body.length > 40_000) throw Object.assign(new Error('The overview is longer than 40,000 characters'), { code: 'OVERVIEW_TOO_LONG' });
  const file = overviewFile(home, id);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const record = { schemaVersion: 1, hash: index.hash, writtenAt: new Date().toISOString(), by, markdown: body };
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  return record;
}

function specbookOverview(home, id, index) {
  try {
    const record = JSON.parse(fs.readFileSync(overviewFile(home, id), 'utf8'));
    return { ...record, stale: record.hash !== index.hash };
  } catch {
    return null;
  }
}

module.exports = { parsePatch, areaOf, changesOf, parseDbml, findDbml, readDbml, specbookMap, overviewBrief, saveOverview, specbookOverview, overviewFile };
