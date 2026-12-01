'use strict';

// R-09: skills on demand. AEL installs only the loop skill and its generators.
// Every other skill it ships stays in the package and is served here, like
// `ael docs`: `skills list`, `skills find --paths --task`, `skills show`.
// Triggers are data in adapters/skills-catalog.json, so a cheap model is told
// which skill fits from the Run's paths, task words and adapter instead of
// having to think of it. Read-only: nothing is installed or written.

const fs = require('fs');
const path = require('path');
const { matchesGlob } = require('./impact-map.js');
const { extractSection } = require('./docs.js');

const CATALOG_FILE = 'adapters/skills-catalog.json';

function packageRoot() {
  return path.join(__dirname, '..');
}

function skillsError(message, code, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function frontmatterField(text, field) {
  const match = /^---\n([\s\S]*?)\n---/.exec(String(text || '').replace(/\r\n?/g, '\n'));
  if (!match) return null;
  const line = match[1].split('\n').find((row) => row.startsWith(`${field}:`));
  return line ? line.slice(field.length + 1).trim().replace(/^["']|["']$/g, '') : null;
}

function loadCatalog(root = packageRoot()) {
  const raw = JSON.parse(fs.readFileSync(path.join(root, CATALOG_FILE), 'utf8'));
  return (raw.skills || []).map((skill) => {
    let description = null;
    try {
      description = frontmatterField(fs.readFileSync(path.join(root, skill.src, 'SKILL.md'), 'utf8'), 'description');
    } catch {
      description = null;
    }
    return {
      name: skill.name,
      pack: skill.pack,
      src: skill.src,
      files: skill.files || ['SKILL.md'],
      description,
      triggers: { globs: [], keywords: [], adapters: [], ...(skill.triggers || {}) }
    };
  });
}

function listSkills(root = packageRoot()) {
  return loadCatalog(root).map(({ name, pack, description, files, triggers }) => ({ name, pack, description, files, triggers }));
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Whole-word, case-insensitive: "api" must not match "rapid".
function keywordHit(text, keyword) {
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(String(keyword).toLowerCase())}($|[^a-z0-9])`).test(text);
}

function findSkills({ paths = [], task = '', adapter = null, limit = 3, root = packageRoot() } = {}) {
  const text = String(task || '').toLowerCase();
  const repoPaths = paths.map((item) => String(item).replace(/\\/g, '/').replace(/^\.\/+/, '')).filter(Boolean);
  const matches = [];
  for (const skill of loadCatalog(root)) {
    const reasons = [];
    let score = 0;
    if (adapter && skill.triggers.adapters.includes(adapter)) {
      score += 3;
      reasons.push(`adapter ${adapter}`);
    }
    const globHits = skill.triggers.globs.filter((glob) => repoPaths.some((file) => matchesGlob(file, glob)));
    if (globHits.length) {
      score += 2;
      reasons.push(`paths ${globHits.join(', ')}`);
    }
    const words = skill.triggers.keywords.filter((keyword) => keywordHit(text, keyword));
    if (words.length) {
      score += words.length;
      reasons.push(`task words ${words.join(', ')}`);
    }
    if (score > 0) {
      matches.push({ name: skill.name, pack: skill.pack, score, reasons, show: `ai-engineering-loop skills show ${skill.name}` });
    }
  }
  matches.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return Number.isInteger(limit) && limit > 0 ? matches.slice(0, limit) : matches;
}

function showSkill(name, { file = 'SKILL.md', section = null, root = packageRoot() } = {}) {
  const skill = loadCatalog(root).find((item) => item.name === name);
  if (!skill) {
    throw skillsError(`Unknown skill "${name}".`, 'UNKNOWN_SKILL', {
      why: 'Only skills listed in the AEL skill catalog can be shown.',
      fix: 'ai-engineering-loop skills list'
    });
  }
  if (!skill.files.includes(file)) {
    throw skillsError(`Skill "${name}" has no file "${file}". Files: ${skill.files.join(', ')}`, 'UNKNOWN_SKILL_FILE', {
      why: 'A skill shows only the files it ships.',
      fix: `ai-engineering-loop skills show ${name} --file ${skill.files[0]}`
    });
  }
  const text = fs.readFileSync(path.join(root, skill.src, file), 'utf8').replace(/\r\n?/g, '\n');
  const more = skill.files.filter((item) => item !== file);
  const result = { name, pack: skill.pack, file, files: skill.files, more };
  if (!section) return { ...result, text };
  const part = extractSection(text, section);
  if (part == null) {
    const headings = [...text.matchAll(/^#{2,3}\s+(.+)$/gm)].map((match) => match[1].trim());
    throw skillsError(`Section "${section}" not found in ${name}/${file}. Sections: ${headings.join('; ')}`, 'UNKNOWN_SECTION', {
      why: 'Sections are the ## and ### headings of the file.',
      fix: `ai-engineering-loop skills show ${name} --file ${file}`
    });
  }
  return { ...result, section, text: part };
}

// adapter_type from .ai-engineering-loop/adapter.md, or null.
function projectAdapter(rootDir) {
  try {
    const text = fs.readFileSync(path.join(rootDir, '.ai-engineering-loop', 'adapter.md'), 'utf8');
    const match = text.match(/adapter_type\*\*:\s*"?([a-z0-9-]+)/i) || text.match(/adapter_type:\s*"?([a-z0-9-]+)/i);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

// The `skills` field other commands add to their JSON: matches for this
// project's adapter plus the given paths and task text. Never throws.
function suggestSkills(rootDir, { paths = [], task = '' } = {}) {
  try {
    return findSkills({ paths, task, adapter: projectAdapter(rootDir) });
  } catch {
    return [];
  }
}

module.exports = { projectAdapter, suggestSkills, CATALOG_FILE, loadCatalog, listSkills, findSkills, showSkill, frontmatterField };
