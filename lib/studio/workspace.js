'use strict';

// Studio's few writes, all behind a preview the human confirms:
// - GitLab card actions (comment, move column, assign me, link MR), audited;
// - adding a project: scan for git repos, then `ael init` in the background.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { readUserConfig, userStateDir } = require('../user-state.js');
const { labelKey } = require('./gitlab.js');

const ACTIONS = ['comment', 'move', 'assign', 'link'];
const MAX_COMMENT = 4000;
const CONFIRM_TTL_MS = 10 * 60_000;
const SCAN_DEPTH = 3;
const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', '.next', '.cache', 'Library', 'tmp', '.Trash']);

function workspaceError(message, code, fix) {
  return Object.assign(new Error(message), { code, fix });
}

function auditFile(home) {
  return path.join(userStateDir(home), 'studio', 'audit.jsonl');
}

function appendAudit(home, entry) {
  const file = auditFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
}

function readAudit(home, { limit = 200 } = {}) {
  let text;
  try {
    text = fs.readFileSync(auditFile(home), 'utf8');
  } catch {
    return [];
  }
  return text.split('\n').filter(Boolean).slice(-limit).reverse().map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return null;
    }
  }).filter(Boolean);
}

function normalizeAction(input, card) {
  const action = String(input && input.action || '');
  if (!ACTIONS.includes(action)) throw workspaceError(`Unknown card action: ${action || '(none)'}`, 'INVALID_ACTION', `Use one of ${ACTIONS.join(', ')}`);
  if (action === 'comment') {
    const text = String(input.text || '').trim();
    if (!text) throw workspaceError('A comment needs text', 'INVALID_ACTION', 'Type the comment, then preview it again');
    if (text.length > MAX_COMMENT) throw workspaceError(`A comment is at most ${MAX_COMMENT} characters`, 'INVALID_ACTION', 'Shorten the comment');
    return { action, text };
  }
  if (action === 'move') {
    const to = String(input.to || '').trim();
    if (!to) throw workspaceError('Moving a card needs a target column', 'INVALID_ACTION', 'Pick the column to move to');
    if (to.includes(',')) throw workspaceError('A card moves to one column at a time', 'INVALID_ACTION', 'Pick a single column');
    if (Array.isArray(card.columns) && card.columns.length && !card.columns.includes(to)) {
      throw workspaceError(`"${to}" is not one of this project's columns`, 'INVALID_ACTION', `Pick one of: ${card.columns.join(', ')}`);
    }
    // Remove the label exactly as the card carries it ("Ready to review" for
    // the "Ready to Review" list).
    const from = card.column ? ((card.labels || []).find((label) => labelKey(label) === labelKey(card.column)) || card.column) : null;
    return { action, to, from };
  }
  if (action === 'link') {
    const mr = Number(String(input.mr || '').replace(/^!/, ''));
    if (!Number.isInteger(mr) || mr < 1) throw workspaceError('Linking needs a merge request number', 'INVALID_ACTION', 'Enter the MR number, for example 268');
    return { action, mr };
  }
  return { action };
}

function describe(card, payload) {
  const where = `${card.project}#${card.iid} "${card.title}"`;
  if (payload.action === 'comment') return { summary: `Comment on ${where}`, sends: payload.text };
  if (payload.action === 'move') return { summary: `Move ${where} ${payload.from ? `from ${payload.from} ` : ''}to ${payload.to}`, sends: `labels: +${payload.to}${payload.from ? ` -${payload.from}` : ''}` };
  if (payload.action === 'assign') return { summary: `Assign yourself to ${where}`, sends: 'assignees: current assignees + you' };
  return { summary: `Link merge request !${payload.mr} to ${where}`, sends: `Related to !${payload.mr}` };
}

function createCardActions({ home, gitlab, secret, inbox, actor = () => null, now = () => Date.now() }) {
  const sign = (body) => crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const used = new Map();
  const prune = () => {
    for (const [nonce, expires] of used) if (expires < now()) used.delete(nonce);
  };

  function cardOrThrow(key) {
    const card = inbox.card(String(key || ''));
    if (!card) throw workspaceError('Studio does not know this card', 'CARD_NOT_FOUND', 'Wait for the next GitLab poll, or check that the card is assigned to you');
    return card;
  }

  function preview(input) {
    const card = cardOrThrow(input && input.key);
    const payload = normalizeAction(input, card);
    const expires = now() + CONFIRM_TTL_MS;
    const nonce = crypto.randomBytes(12).toString('base64url');
    const body = JSON.stringify({ key: card.key, host: card.host, payload, expires, nonce });
    return { ...describe(card, payload), key: card.key, payload, confirm: `${Buffer.from(body).toString('base64url')}.${sign(body)}` };
  }

  async function perform(confirm) {
    const [encoded, signature] = String(confirm || '').split('.');
    const body = encoded ? Buffer.from(encoded, 'base64url').toString('utf8') : '';
    const expected = body ? sign(body) : '';
    if (!signature || signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
      throw workspaceError('This action was not previewed in Studio', 'CONFIRM_REQUIRED', 'Open the card, preview the action and confirm it');
    }
    const { key, host, payload, expires, nonce } = JSON.parse(body);
    if (now() > expires) throw workspaceError('The preview expired', 'CONFIRM_EXPIRED', 'Preview the action again, then confirm');
    prune();
    if (!nonce || used.has(nonce)) throw workspaceError('This action was already sent', 'CONFIRM_USED', 'Preview the action again if you want to send it once more');
    const card = cardOrThrow(key);
    if (card.host !== host) throw workspaceError('The card changed since the preview', 'CONFIRM_EXPIRED', 'Preview the action again, then confirm');
    used.set(nonce, expires);
    const entry = { at: new Date(now()).toISOString(), actor: actor(), key, project: card.project, iid: card.iid, ...describe(card, payload), payload };
    try {
      if (payload.action === 'comment') await gitlab.comment(card.host, card.project, card.iid, payload.text);
      else if (payload.action === 'move') await gitlab.moveColumn(card.host, card.project, card.iid, payload);
      else if (payload.action === 'assign') await gitlab.assignSelf(card.host, card.project, card.iid);
      else await gitlab.linkMr(card.host, card.project, card.iid, payload.mr);
    } catch (error) {
      appendAudit(home, { ...entry, ok: false, error: error.message });
      throw error;
    }
    let audited = true;
    try {
      appendAudit(home, { ...entry, ok: true });
    } catch {
      audited = false;
    }
    return { ok: true, summary: entry.summary, audited };
  }

  return { preview, perform };
}

function scanRoots(home) {
  const studio = readUserConfig(home).studio;
  const roots = studio && Array.isArray(studio.scanRoots) ? studio.scanRoots.filter((root) => typeof root === 'string') : [];
  return (roots.length ? roots : [path.join(home, 'Development')]).map((root) => root.replace(/^~(?=$|\/)/, home));
}

function scanProjects(home, { registered = new Set(), depth = SCAN_DEPTH } = {}) {
  const found = [];
  const walk = (dir, level) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((entry) => entry.name === '.git')) {
      const real = fs.realpathSync(dir);
      const initialized = entries.some((entry) => entry.name === '.ai-engineering-loop' && entry.isDirectory());
      if (!registered.has(real)) found.push({ path: real, name: path.basename(real), initialized });
      return;
    }
    if (level >= depth) return;
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name), level + 1);
    }
  };
  for (const root of scanRoots(home)) walk(root, 0);
  return found.sort((a, b) => a.path.localeCompare(b.path));
}

function checkInitPath(target) {
  const text = String(target || '').trim().replace(/^~(?=$|\/)/, os.homedir());
  if (!text || !path.isAbsolute(text)) throw workspaceError('Give the full path of the project folder', 'INVALID_PATH', 'For example ~/Development/my-app');
  let real;
  try {
    real = fs.realpathSync(text);
  } catch {
    throw workspaceError(`Folder not found: ${text}`, 'INVALID_PATH', 'Check the path and try again');
  }
  if (!fs.statSync(real).isDirectory() || !fs.existsSync(path.join(real, '.git'))) {
    throw workspaceError('AEL works in git repositories; this folder has no .git', 'INVALID_PATH', 'Pick the repository root, or run `git init` there first');
  }
  return real;
}

function createInitJobs({ home, cli = process.argv[1], node = process.execPath, run = spawn, now = () => Date.now() }) {
  const jobs = new Map();
  function start(target) {
    const root = checkInitPath(target);
    const running = [...jobs.values()].find((job) => job.path === root && job.status === 'running');
    if (running) return running;
    const logFile = path.join(userStateDir(home), 'studio', 'init', `${crypto.createHash('sha1').update(root).digest('hex').slice(0, 12)}.log`);
    fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
    const out = fs.openSync(logFile, 'w', 0o600);
    const job = { id: crypto.randomBytes(6).toString('hex'), path: root, name: path.basename(root), status: 'running', startedAt: new Date(now()).toISOString(), endedAt: null, exitCode: null, log: logFile };
    jobs.set(job.id, job);
    const child = run(node, [cli, 'init'], { cwd: root, stdio: ['ignore', out, out], env: { ...process.env, AEL_NONINTERACTIVE: '1', CI: process.env.CI || '' } });
    const finish = (code) => {
      job.status = code === 0 ? 'done' : 'failed';
      job.exitCode = code;
      job.endedAt = new Date(now()).toISOString();
      try {
        fs.closeSync(out);
      } catch {}
    };
    child.on('exit', (code) => finish(code));
    child.on('error', () => finish(-1));
    return job;
  }
  function list() {
    return [...jobs.values()].map((job) => {
      let tail = '';
      try {
        tail = fs.readFileSync(job.log, 'utf8').split('\n').slice(-8).join('\n');
      } catch {}
      return { ...job, tail };
    });
  }
  return { start, list };
}

module.exports = { ACTIONS, createCardActions, readAudit, appendAudit, auditFile, scanProjects, scanRoots, checkInitPath, createInitJobs };
