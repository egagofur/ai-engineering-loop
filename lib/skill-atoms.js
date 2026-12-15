'use strict';

// C1 (#219): split the host skill into atoms so a maintainer bench can
// measure what each part of the skill text is worth. A file splits into
// sections (one per Markdown heading, plus the text before the first one),
// and a section into atoms (a list item with its continuation lines, a
// paragraph, or a fenced block). An atom id is a hash of its text with the
// whitespace collapsed, so reflowing a line keeps the id and changing a word
// changes it. Nothing here writes skill-src/ or the shipped skill: removal
// returns new text for a bench sandbox copy only.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SKILL_DIR = path.join('.claude', 'skills', 'ael');

const normalize = (text) => String(text || '').replace(/\s+/g, ' ').trim();
const atomId = (text) => `a${crypto.createHash('sha256').update(normalize(text)).digest('hex').slice(0, 10)}`;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+/;
const FENCE = /^\s*(```|~~~)/;

// Frontmatter (--- ... --- at the top) is metadata, never an atom.
function frontmatterEnd(lines) {
  if (lines[0] !== '---') return 0;
  const close = lines.indexOf('---', 1);
  return close > 0 ? close + 1 : 0;
}

function parseSkill(text, file = '') {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const start = frontmatterEnd(lines);
  const sections = [];
  let current = { heading: '(top)', level: 0, start, end: start, atoms: [] };
  let block = null;
  let fence = null;
  const close = (end) => {
    if (!block) return;
    block.end = end;
    block.text = lines.slice(block.start, end).join('\n').replace(/\s+$/, '');
    // A bare HTML comment (the "generated, do not edit" marker) is not an
    // instruction to the model, so it is never measured.
    if (normalize(block.text) && !/^<!--[\s\S]*-->$/.test(block.text.trim())) current.atoms.push({ id: atomId(block.text), kind: block.kind, start: block.start, end, text: block.text });
    block = null;
  };
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index];
    if (fence) {
      if (FENCE.test(line) && line.trim().startsWith(fence)) {
        fence = null;
        close(index + 1);
      }
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      close(index);
      current.end = index;
      sections.push(current);
      current = { heading: heading[2], level: heading[1].length, start: index, end: index, atoms: [] };
      continue;
    }
    if (FENCE.test(line)) {
      close(index);
      fence = line.trim().slice(0, 3);
      block = { kind: 'code', start: index };
      continue;
    }
    if (!line.trim()) {
      close(index);
      continue;
    }
    const item = line.match(ITEM);
    if (item && item[1].length === 0) {
      close(index);
      block = { kind: 'item', start: index };
      continue;
    }
    if (!block) block = { kind: 'paragraph', start: index };
  }
  close(lines.length);
  current.end = lines.length;
  sections.push(current);
  return {
    file,
    lines,
    sections: sections.filter((section) => section.level > 0 || section.atoms.length)
  };
}

// The skill files a bench can address: SKILL.md and references/*.md, keyed by
// a short name ("SKILL", "loop-maker").
function skillFiles(skillDir) {
  const files = [];
  if (fs.existsSync(path.join(skillDir, 'SKILL.md'))) files.push({ name: 'SKILL', rel: 'SKILL.md' });
  const refs = path.join(skillDir, 'references');
  if (fs.existsSync(refs)) {
    for (const entry of fs.readdirSync(refs).filter((file) => file.endsWith('.md')).sort()) {
      files.push({ name: entry.replace(/\.md$/, ''), rel: `references/${entry}` });
    }
  }
  return files;
}

function fileByName(skillDir, name) {
  const clean = String(name || '').replace(/^references\//, '').replace(/\.md$/, '');
  return skillFiles(skillDir).find((file) => file.name.toLowerCase() === clean.toLowerCase()) || null;
}

function listAtoms(skillDir, { files = [] } = {}) {
  const wanted = files.length ? files.map((name) => fileByName(skillDir, name)) : skillFiles(skillDir);
  const missing = files.filter((name, index) => !wanted[index]);
  if (missing.length) throw usageError(`Unknown skill file(s): ${missing.join(', ')}`, skillFiles(skillDir).map((file) => file.name));
  return wanted.map((file) => {
    const parsed = parseSkill(fs.readFileSync(path.join(skillDir, file.rel), 'utf8'), file.name);
    return {
      file: file.name,
      rel: file.rel,
      sections: parsed.sections.map((section) => ({
        heading: section.heading,
        atoms: section.atoms.map((atom) => ({ id: atom.id, kind: atom.kind, chars: atom.text.length, preview: normalize(atom.text).slice(0, 80) }))
      }))
    };
  });
}

function usageError(message, options) {
  return Object.assign(new Error(`${message}. Known: ${options.join(', ')}`), { code: 'BENCH_USAGE', why: 'A removal must name a part of the skill that exists, or the bench measures nothing.', fix: 'ael bench --list-atoms [--files <name>] lists files, headings and atom ids.' });
}

// One removal target: "<file>" (the whole file), "<file>#<heading>", or
// "atom:<id>". Resolved against the canonical skill so an unknown name fails
// before any host run.
function resolveTarget(skillDir, spec) {
  const value = String(spec || '').trim();
  if (/^atom:a[0-9a-f]{10}$/.test(value)) {
    const id = value.slice(5);
    for (const file of skillFiles(skillDir)) {
      const parsed = parseSkill(fs.readFileSync(path.join(skillDir, file.rel), 'utf8'), file.name);
      for (const section of parsed.sections) {
        const atom = section.atoms.find((item) => item.id === id);
        if (atom) return { spec: value, kind: 'atom', file: file.name, rel: file.rel, heading: section.heading, id, chars: atom.text.length };
      }
    }
    throw Object.assign(new Error(`Unknown atom ${id}`), { code: 'BENCH_USAGE', why: 'Atom ids change when their text changes.', fix: 'ael bench --list-atoms lists the current ids.' });
  }
  const [name, ...rest] = value.split('#');
  const file = fileByName(skillDir, name);
  if (!file) throw usageError(`Unknown skill file "${name}"`, skillFiles(skillDir).map((item) => item.name));
  const text = fs.readFileSync(path.join(skillDir, file.rel), 'utf8');
  if (!rest.length) return { spec: value, kind: 'file', file: file.name, rel: file.rel, chars: text.length };
  const heading = rest.join('#').trim();
  const parsed = parseSkill(text, file.name);
  const section = parsed.sections.find((item) => item.heading.toLowerCase() === heading.toLowerCase());
  if (!section) throw usageError(`No heading "${heading}" in ${file.name}`, parsed.sections.map((item) => item.heading));
  return { spec: value, kind: 'section', file: file.name, rel: file.rel, heading: section.heading, chars: parsed.lines.slice(section.start, section.end).join('\n').length };
}

// Text of one file with the targets that point at it removed. A section keeps
// nothing (its heading goes too); an atom drops its lines.
function removeFromText(text, targets) {
  const parsed = parseSkill(text);
  const drop = new Set();
  for (const target of targets) {
    if (target.kind === 'file') return '';
    for (const section of parsed.sections) {
      if (target.kind === 'section' && section.heading.toLowerCase() === String(target.heading).toLowerCase()) {
        for (let line = section.start; line < section.end; line += 1) drop.add(line);
      }
      if (target.kind === 'atom') {
        for (const atom of section.atoms.filter((item) => item.id === target.id)) {
          for (let line = atom.start; line < atom.end; line += 1) drop.add(line);
        }
      }
    }
  }
  return parsed.lines.filter((_, index) => !drop.has(index)).join('\n').replace(/\n{3,}/g, '\n\n');
}

// Apply resolved targets to an installed skill tree (a bench sandbox copy).
// A removed file is left empty, so links to it still resolve.
function applyRemovals(installedDir, targets) {
  const byFile = new Map();
  for (const target of targets) byFile.set(target.rel, [...(byFile.get(target.rel) || []), target]);
  const changed = [];
  for (const [rel, list] of byFile) {
    const file = path.join(installedDir, rel);
    if (!fs.existsSync(file)) continue;
    const before = fs.readFileSync(file, 'utf8');
    const after = removeFromText(before, list);
    fs.writeFileSync(file, after);
    changed.push({ rel, removedChars: before.length - after.length });
  }
  return changed;
}

function skillTreeHash(skillDir) {
  const hash = crypto.createHash('sha256');
  for (const file of skillFiles(skillDir)) hash.update(`${file.rel}\n${fs.readFileSync(path.join(skillDir, file.rel), 'utf8')}\n`);
  return hash.digest('hex').slice(0, 16);
}

module.exports = { SKILL_DIR, normalize, atomId, parseSkill, skillFiles, listAtoms, resolveTarget, removeFromText, applyRemovals, skillTreeHash };
