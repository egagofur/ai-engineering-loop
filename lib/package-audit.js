'use strict';

const fs = require('fs');
const path = require('path');

const TEXT_EXTENSIONS = new Set(['.js', '.json', '.md', '.yml', '.yaml', '.txt']);
const LICENSE_EXTENSIONS = new Set(['', '.sh', '.py', '.lean', '.tla', '.cfg', '.toml', '.mjs', '.cjs', '.ts', '.svelte', '.css', '.html', '.rs']);
const LOCAL_FILE_URL = new RegExp(`file:${'/'.repeat(3)}`, 'i');
const MAC_HOME = /\/Users\/(?!\.\.\.\/|<[^>]+>\/)[a-z0-9._-]+\//i;
const LINUX_HOME = /\/home\/(?!\.\.\.\/|<[^>]+>\/)[a-z0-9._-]+\//i;
const WINDOWS_HOME = /[a-z]:\\Users\\(?!\.\.\.\\|<[^>]+>\\)[^\\\r\n]+\\/i;
const PRIVATE_KEY = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/;

const PRIVACY_PATTERNS = Object.freeze([
  { label: 'local file URL', pattern: LOCAL_FILE_URL },
  { label: 'macOS user home', pattern: MAC_HOME },
  { label: 'Linux user home', pattern: LINUX_HOME },
  { label: 'Windows user home', pattern: WINDOWS_HOME },
  { label: 'private key material', pattern: PRIVATE_KEY }
]);

function walkFiles(rootDir, relativePath, files) {
  const absolute = path.join(rootDir, relativePath);
  if (!fs.existsSync(absolute)) return;
  const stat = fs.lstatSync(absolute);
  if (stat.isSymbolicLink()) return;
  if (stat.isFile()) {
    files.add(relativePath.split(path.sep).join('/'));
    return;
  }
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(absolute)) {
    walkFiles(rootDir, path.join(relativePath, entry), files);
  }
}

function listPackageFiles(rootDir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const files = new Set(['package.json']);
  for (const entry of pkg.files || []) {
    walkFiles(rootDir, entry.replace(/\/$/, ''), files);
  }
  for (const entry of fs.readdirSync(rootDir)) {
    if (/^(?:readme|license|licence|security|support)(?:\.|$)/i.test(entry)) {
      walkFiles(rootDir, entry, files);
    }
  }
  return [...files].sort();
}

function auditText(content, relativePath) {
  const findings = [];
  for (const { label, pattern } of PRIVACY_PATTERNS) {
    if (pattern.test(content)) findings.push({ file: relativePath, reason: label });
  }
  return findings;
}

// AEL is MIT. Formal adapters such as ael-prove (a GPL-3.0 fork of
// agent-formal-verify) stay separate packages that ael runs as a process;
// none of their files may ship in this tarball. A file that carries a GPL
// licence text or an SPDX GPL identifier, or that comes from those projects,
// fails the audit. Prose may still name the licence (docs explain the split).
const GPL_TEXT = /GNU (?:AFFERO |LESSER )?GENERAL PUBLIC LICENSE\s+Version [23]/;
const GPL_SPDX = /SPDX-License-Identifier:\s*\(?\s*(?:A|L)?GPL-[0-9.]+/i;
const GPL_ORIGIN = /(?:^|\/)(?:ael-prove|agent-formal-verify)(?:\/|$)|(?:^|\/)(?:tlc-matrix\.sh|lean-check\.sh|kani-check\.sh|complete\.py|baseline\.py|mutate\.py|trace-check\.py)$/;

function auditLicense(content, relativePath) {
  const findings = [];
  if (GPL_ORIGIN.test(relativePath)) findings.push({ file: relativePath, reason: 'file from a GPL formal adapter (ael-prove / agent-formal-verify)' });
  if (GPL_TEXT.test(content)) findings.push({ file: relativePath, reason: 'GPL licence text' });
  if (GPL_SPDX.test(content)) findings.push({ file: relativePath, reason: 'SPDX GPL licence identifier' });
  return findings;
}

function auditPackage(rootDir) {
  const files = listPackageFiles(rootDir);
  const findings = [];
  for (const relativePath of files) {
    const extension = path.extname(relativePath).toLowerCase();
    // Licence checks read every text-like file, not only the privacy set:
    // a GPL script would be .sh, .py or .lean.
    if (GPL_ORIGIN.test(relativePath)) findings.push({ file: relativePath, reason: 'file from a GPL formal adapter (ael-prove / agent-formal-verify)' });
    const readable = TEXT_EXTENSIONS.has(extension) || LICENSE_EXTENSIONS.has(extension) || /^(?:license|licence|copying)/i.test(path.basename(relativePath));
    if (!readable) continue;
    const content = fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
    if (TEXT_EXTENSIONS.has(extension)) findings.push(...auditText(content, relativePath));
    findings.push(...auditLicense(content, relativePath).filter((finding) => !finding.reason.startsWith('file from')));
  }
  return {
    ok: findings.length === 0,
    filesScanned: files.length,
    findings
  };
}

module.exports = {
  PRIVACY_PATTERNS,
  listPackageFiles,
  auditLicense,
  auditText,
  auditPackage
};
