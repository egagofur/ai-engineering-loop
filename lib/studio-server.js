'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const { URL, URLSearchParams } = require('url');
const { freezeGoal, humanFreezeActor } = require('./goal-runtime.js');
const { assertRunId } = require('./run-state.js');
const { closeFreezeQuestions } = require('./run-interactions.js');
const { homeDir, readUserConfig, writeUserConfig } = require('./user-state.js');
const { discoverProjects, resolveRoot, contextPath } = require('./studio/projects.js');
const { registryPath } = require('./project-registry.js');
const { summarizeProject, runDetail, runHistory, goalDiagram } = require('./studio/summary.js');
const { VIEWS } = require('./flow.js');
const { createWaitTracker } = require('./studio/notify.js');
const { createRunLog } = require('./studio/run-log.js');
const { createGitlab, remoteOf } = require('./studio/gitlab.js');
const { createInbox, POLL_MS: INBOX_POLL_MS } = require('./studio/inbox.js');
const { createCardActions, readAudit, appendAudit, scanProjects, createInitJobs } = require('./studio/workspace.js');
const specbooks = require('./studio/specbook.js');
const { studioDiners } = require('./studio/diners.js');
const { readUsage, summarizeUsage, DAY_MS } = require('./studio/usage.js');
const PACKAGE_VERSION = require('../package.json').version;

const MAX_BODY = 16 * 1024;
// Project discovery and the inbox's Run list are reused for this long.
const SCAN_TTL_MS = 1500;

function goalNodeOf(root, runId) {
  try {
    const { loadWorkflow } = require('./workflow-runtime.js');
    return loadWorkflow(root, runId).plan.nodes.find((node) => node.legacyGate === 'goal') || null;
  } catch {
    return null;
  }
}

function recordStudioFreeze(root, runId, actor) {
  const goalNode = goalNodeOf(root, runId);
  try {
    require('./run-lifecycle.js').appendRunLifecycle(root, runId, {
      type: goalNode ? 'NODE_COMPLETED' : 'GOAL_FROZEN',
      ...(goalNode ? { nodeId: goalNode.id } : {}),
      phase: 'goal',
      actor,
      message: 'Goal Contract frozen in Studio'
    });
  } catch {}
  try {
    const impactMap = require('./impact-map.js');
    if (!impactMap.loadImpactMap(root, runId)) impactMap.generateImpactMap(root, { runId });
  } catch {}
}
const PING_MS = 15_000;
const ASSET_DIR = path.join(__dirname, '..', 'studio');
const APP_DIR = 'app';
const HASHED_ASSET = /^\/assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.(?:js|css|woff2)$/;

function appAssets(dir = path.join(ASSET_DIR, APP_DIR)) {
  const assets = new Map([
    ['/', `${APP_DIR}/index.html`],
    ['/index.html', `${APP_DIR}/index.html`],
    ['/diners.json', 'diners.json']
  ]);
  let files = [];
  try {
    files = fs.readdirSync(path.join(dir, 'assets'), { withFileTypes: true });
  } catch {
    return assets;
  }
  for (const file of files) {
    const route = `/assets/${file.name}`;
    if (file.isFile() && HASHED_ASSET.test(route)) assets.set(route, `${APP_DIR}${route}`);
  }
  return assets;
}

let STATIC_ASSETS = appAssets();
const CONTENT_TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', woff2: 'font/woff2' };
const CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const DIAGRAM_POLICY = ["default-src 'none'", "img-src data:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'", 'sandbox'];
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const STATUS_BY_CODE = {
  NOT_FOUND: 404,
  PROJECT_NOT_FOUND: 404,
  RUN_NOT_FOUND: 404,
  GOAL_DIAGRAM_NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  PATH_OUTSIDE_SCOPE: 403,
  GOAL_FREEZE_NOT_HUMAN: 403,
  GOAL_DRAFT_CONFLICT: 409,
  BODY_TOO_LARGE: 413,
  SPECBOOK_NOT_FOUND: 404,
  SPECBOOK_DOC_NOT_FOUND: 404,
  CARD_NOT_FOUND: 404,
  CONFIRM_REQUIRED: 403,
  CONFIRM_EXPIRED: 409,
  CONFIRM_USED: 409,
  GLAB_MISSING: 503,
  GLAB_AUTH: 502,
  GITLAB_FAILED: 502,
  GITLAB_NOT_FOUND: 502,
  RUN_LIVE: 409,
  RUN_ALREADY_FINISHED: 409,
  UNATTENDED_REQUIRES_HUMAN: 403,
  INVALID_ABANDON_REASON: 400,
  INVALID_RUN_ACTOR: 403,
  DBML_NOT_FOUND: 404,
  DBML_TOO_LARGE: 413,
  DRAWING_NOT_FOUND: 404,
  DRAWING_TOO_LARGE: 413,
  DRAWING_UNREADABLE: 422
};

function studioError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function pathSegment(encoded) {
  try {
    return decodeURIComponent(encoded);
  } catch {
    throw studioError('INVALID_PATH', 'Request path is not valid percent-encoding');
  }
}

function json(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(value));
}

function sendError(response, error) {
  const code = error.code || 'STUDIO_ERROR';
  json(response, STATUS_BY_CODE[code] || (error.code ? 400 : 500), {
    ok: false,
    code,
    error: error.message,
    ...(error.why ? { why: error.why } : {}),
    ...(error.fix ? { fix: error.fix } : {})
  });
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let text = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      text += chunk;
      if (Buffer.byteLength(text) > MAX_BODY) {
        reject(studioError('BODY_TOO_LARGE', 'Request body exceeds 16 KiB'));
        request.destroy();
      }
    });
    request.on('end', () => {
      try {
        const value = text ? JSON.parse(text) : {};
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
        resolve(value);
      } catch {
        reject(studioError('INVALID_JSON', 'Request body must be a JSON object'));
      }
    });
    request.on('error', reject);
  });
}

function constantTimeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function localHostname(hostHeader) {
  try {
    return new URL(`http://${hostHeader}`).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return '';
  }
}

function requestUrl(request, hostHeader) {
  try {
    return new URL(request.url, `http://${hostHeader}`);
  } catch {
    return null;
  }
}

function sessionCookie(request) {
  return String(request.headers.cookie || '').split(';').map((item) => item.trim())
    .find((item) => item.startsWith('ael_studio='))?.slice('ael_studio='.length);
}

function mutationRejection(request, hostHeader, token) {
  const contentType = String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    return { status: 415, message: 'Studio mutations require content-type application/json' };
  }
  if (constantTimeEqual(request.headers['x-ael-studio-token'], token)) return null;
  const origin = request.headers.origin;
  if (origin && origin === `http://${hostHeader}`) return null;
  return { status: 403, message: 'Cross-origin Studio mutation rejected' };
}

function gitUserName(home) {
  try {
    return execFileSync('git', ['config', '--global', 'user.name'], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home },
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2_000
    }).trim();
  } catch {
    return '';
  }
}

function osUserName() {
  try {
    return os.userInfo().username;
  } catch {
    return '';
  }
}

function isHumanActor(actor) {
  try {
    humanFreezeActor(actor, 'studio');
    return true;
  } catch {
    return false;
  }
}

function answerFreezeQuestions(root, runId, actor) {
  try {
    closeFreezeQuestions(root, runId, actor);
  } catch {
    return;
  }
}

function diagramPolicy(html) {
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)]
    .map((match) => `'sha256-${crypto.createHash('sha256').update(match[1]).digest('base64')}'`);
  return [...DIAGRAM_POLICY.slice(0, 1), `style-src ${styles.length ? styles.join(' ') : "'none'"}`, ...DIAGRAM_POLICY.slice(1)].join('; ');
}

const DIAGRAM_CACHE = 'private, max-age=3600, immutable';

function sendDiagram(response, html, { cacheable = false } = {}) {
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': cacheable ? DIAGRAM_CACHE : 'no-store',
    'content-security-policy': diagramPolicy(html),
    'cross-origin-resource-policy': 'same-origin'
  });
  response.end(html);
}

const ASSET_CACHE = new Map();
const COMPRESS_MIN = 1024;
const BROTLI = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } };

function loadAsset(asset) {
  const file = path.join(ASSET_DIR, asset);
  const stat = fs.statSync(file);
  const stamp = `${stat.size}:${stat.mtimeMs}`;
  const cached = ASSET_CACHE.get(asset);
  if (cached && cached.stamp === stamp) return cached;
  const body = fs.readFileSync(file);
  const entry = {
    stamp,
    body,
    etag: `"${crypto.createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`,
    type: asset.endsWith('.woff2') ? CONTENT_TYPES.woff2 : `${CONTENT_TYPES[asset.split('.').at(-1)]}; charset=utf-8`,
    encoded: new Map()
  };
  ASSET_CACHE.set(asset, entry);
  return entry;
}

function preferredEncoding(request, size) {
  if (size < COMPRESS_MIN) return null;
  const accepted = String(request.headers['accept-encoding'] || '').toLowerCase();
  if (/\bbr\b/.test(accepted)) return 'br';
  if (/\bgzip\b/.test(accepted)) return 'gzip';
  return null;
}

function encodedBody(entry, encoding) {
  if (!encoding) return entry.body;
  if (!entry.encoded.has(encoding)) {
    entry.encoded.set(encoding, encoding === 'br' ? zlib.brotliCompressSync(entry.body, BROTLI) : zlib.gzipSync(entry.body, { level: 9 }));
  }
  return entry.encoded.get(encoding);
}

function etagMatches(header, etag) {
  return String(header || '').split(',').some((value) => {
    const tag = value.trim();
    return tag === '*' || tag.replace(/^W\//, '') === etag;
  });
}

function serveAsset(request, response, pathname) {
  let asset = STATIC_ASSETS.get(pathname);
  if (!asset && HASHED_ASSET.test(pathname)) {
    STATIC_ASSETS = appAssets();
    asset = STATIC_ASSETS.get(pathname);
  }
  let entry;
  try {
    entry = asset && loadAsset(asset);
  } catch {
    entry = null;
  }
  if (!entry) {
    response.writeHead(404, { 'cache-control': 'no-store' }).end('Not found');
    return;
  }
  const cacheControl = HASHED_ASSET.test(pathname) ? 'private, max-age=31536000, immutable' : 'no-cache';
  const headers = { 'cache-control': cacheControl, etag: entry.etag, vary: 'accept-encoding' };
  if (etagMatches(request.headers['if-none-match'], entry.etag)) {
    response.writeHead(304, headers).end();
    return;
  }
  const encoding = pathname.endsWith('.woff2') ? null : preferredEncoding(request, entry.body.length);
  const body = encodedBody(entry, encoding);
  response.writeHead(200, {
    ...headers,
    'content-type': entry.type,
    'content-length': body.length,
    ...(encoding ? { 'content-encoding': encoding } : {})
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

function loginRedirect(url) {
  const rest = new URLSearchParams(url.searchParams);
  rest.delete('token');
  const query = rest.toString();
  return query ? `/?${query}` : '/';
}

function changeSignature(summaries) {
  return JSON.stringify(summaries, (key, value) => (key === 'elapsedMs' ? undefined : value));
}

function createStudioServer({
  home = homeDir(),
  token = crypto.randomBytes(24).toString('base64url'),
  notifier,
  pollMs = 2000,
  gitlab = createGitlab(),
  inboxPollMs = INBOX_POLL_MS,
  remote = remoteOf,
  initJobs = null
} = {}) {
  const notify = notifier || (() => {});
  const serverStartedAt = Date.now();
  const waits = createWaitTracker({ notify });
  const runLog = createRunLog();
  const remotes = new Map();
  const remoteFor = (root) => {
    if (!remotes.has(root)) remotes.set(root, remote(root));
    return remotes.get(root);
  };
  // Discovery reads the registry and every project's worktree list. One scan
  // serves a poll tick and the requests around it; a registry write (init,
  // add) or a Studio mutation starts a new one.
  let projectScan = null;
  let runScan = null;
  function registryStamp() {
    try {
      const stat = fs.statSync(registryPath(home));
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return 'none';
    }
  }
  function projects({ fresh = false } = {}) {
    const stamp = registryStamp();
    if (!fresh && projectScan && projectScan.stamp === stamp && Date.now() - projectScan.at < SCAN_TTL_MS) return projectScan.list;
    projectScan = { at: Date.now(), stamp, list: discoverProjects({ home }) };
    runScan = null;
    return projectScan.list;
  }
  function invalidateScans() {
    projectScan = null;
    runScan = null;
  }
  const inbox = createInbox({ home, gitlab, notify, projects: () => projects(), remote: remoteFor });
  const cardActions = createCardActions({ home, gitlab, secret: token, inbox, actor: () => currentActor() });
  const jobs = initJobs || createInitJobs({ home });
  const streams = new Set();
  const sockets = new Set();
  let latest = [];
  let signature = null;

  function summarizeAll() {
    const now = Date.now();
    return projects().map((project) => summarizeProject(project, { now }));
  }

  function writeProjects(stream) {
    stream.write(`event: projects\ndata: ${JSON.stringify({ projects: latest })}\n\n`);
  }

  function poll() {
    try {
      projects({ fresh: true });
      latest = summarizeAll();
    } catch {
      return;
    }
    const next = changeSignature(latest);
    if (next !== signature) {
      signature = next;
      for (const stream of streams) writeProjects(stream);
    }
    try {
      waits.update(latest);
    } catch {
      return;
    }
  }

  function ping() {
    for (const stream of streams) stream.write('event: ping\ndata: {}\n\n');
  }

  function currentActor() {
    const configured = readUserConfig(home).studioActor;
    if (typeof configured === 'string' && configured.trim()) return configured.trim();
    return gitUserName(home) || osUserName();
  }

  function targetFor(encodedId) {
    const target = resolveRoot(projects(), pathSegment(encodedId));
    if (!target || target.project.missing) throw studioError('PROJECT_NOT_FOUND', 'Studio does not know this project');
    return target;
  }

  function existingRunId(target, encodedRunId) {
    const runId = assertRunId(pathSegment(encodedRunId));
    if (!fs.existsSync(contextPath(target.root, 'runs', runId, 'state.json'))) {
      throw studioError('RUN_NOT_FOUND', `Run ${runId} does not exist in this project`);
    }
    return runId;
  }

  function projectRoots() {
    return projects()
      .filter((project) => !project.missing)
      .flatMap((project) => [
        { root: project.path, project },
        ...(project.worktrees || []).map((worktree) => ({ root: worktree.path, project }))
      ]);
  }

  function allRuns({ projectId = null, limit = 300 } = {}) {
    const records = [];
    for (const { root, project } of projectRoots()) {
      if (projectId && project.id !== projectId) continue;
      const source = remoteFor(project.path);
      for (const record of runLog.recordsFor(root, { limit })) {
        const card = record.card ? { ...record.card, key: `${record.card.project || (source && source.project) || project.name}#${record.card.iid}` } : null;
        records.push({ ...record, card, projectId: project.id, projectName: project.name });
      }
    }
    const seen = new Set();
    return records
      .filter((record) => (seen.has(`${record.projectId}:${record.runId}`) ? false : seen.add(`${record.projectId}:${record.runId}`)))
      .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
      .slice(0, limit);
  }

  const specCache = new Map();
  // Specbook trees are walked at most every 30 s, not on every inbox push.
  let indexCache = null;
  function indexes() {
    if (indexCache && Date.now() - indexCache.at < 30_000) return indexCache.list;
    indexCache = { at: Date.now(), list: scanIndexes() };
    return indexCache.list;
  }

  function scanIndexes() {
    const out = [];
    for (const entry of specbooks.registry(home)) {
      try {
        out.push({ entry, index: specbooks.buildIndex(home, entry) });
      } catch {}
    }
    return out;
  }

  function specsForTitle(title, books) {
    const key = `${books.map(({ index }) => index.hash).join(',')}\0${title}`;
    if (!specCache.has(key)) {
      if (specCache.size > 2000) specCache.clear();
      specCache.set(key, books.flatMap(({ entry, index }) => specbooks.relatedSpecs(index, title).map((hit) => ({ specbook: entry.id, path: hit.path, title: hit.title, kind: hit.kind }))).slice(0, 4));
    }
    return specCache.get(key);
  }

  // The inbox is fetched often; its Run list is reused like the project scan.
  function inboxRuns() {
    projects();
    if (runScan && Date.now() - runScan.at < SCAN_TTL_MS) return runScan.list;
    runScan = { at: Date.now(), list: allRuns() };
    return runScan.list;
  }

  function inboxView() {
    const snapshot = inbox.snapshot();
    const books = indexes();
    const byCard = new Map();
    for (const record of inboxRuns()) {
      if (!record.card) continue;
      const list = byCard.get(record.card.key) || [];
      list.push({ runId: record.runId, projectId: record.projectId, outcome: record.outcome, startedAt: record.startedAt, source: record.card.source });
      byCard.set(record.card.key, list);
    }
    return { ...snapshot, cards: snapshot.cards.map((card) => ({ ...card, runs: byCard.get(card.key) || [], specs: specsForTitle(card.title, books) })) };
  }

  function openEventStream(request, response) {
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no'
    });
    if (typeof response.flushHeaders === 'function') response.flushHeaders();
    streams.add(response);
    writeProjects(response);
    request.on('close', () => streams.delete(response));
  }

  async function route(request, response, url) {
    const method = request.method;
    const pathname = url.pathname;
    if (pathname === '/api/projects') {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      json(response, 200, { ok: true, projects: summarizeAll() });
      return;
    }
    if (pathname === '/api/events') {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      openEventStream(request, response);
      return;
    }
    if (pathname === '/api/me') {
      if (method === 'GET') {
        const actor = currentActor();
        json(response, 200, { ok: true, actor, actorValid: isHumanActor(actor), ...studioDiners(readUserConfig(home)) });
        return;
      }
      if (method !== 'PUT') throw studioError('METHOD_NOT_ALLOWED', 'Use GET or PUT');
      const body = await readBody(request);
      const actor = humanFreezeActor(body.actor, 'studio');
      writeUserConfig({ studioActor: actor }, home);
      json(response, 200, { ok: true, actor, actorValid: true, ...studioDiners(readUserConfig(home)) });
      return;
    }
    if (pathname === '/api/pins') {
      // Pinned projects (ids), kept in the user config; pages list them first.
      const known = new Set(projects().map((project) => project.id));
      const current = () => {
        const studioConfig = readUserConfig(home).studio;
        const list = studioConfig && Array.isArray(studioConfig.pinned) ? studioConfig.pinned : [];
        return list.filter((id) => typeof id === 'string' && known.has(id));
      };
      if (method === 'GET') {
        json(response, 200, { ok: true, pinned: current() });
        return;
      }
      if (method !== 'POST') throw studioError('METHOD_NOT_ALLOWED', 'Use GET or POST');
      const body = await readBody(request);
      const id = String(body.projectId || '');
      if (!known.has(id)) throw studioError('PROJECT_NOT_FOUND', 'Studio does not know this project');
      const next = current().filter((item) => item !== id);
      if (body.pinned !== false) next.unshift(id);
      const config = readUserConfig(home);
      writeUserConfig({ studio: { ...(config.studio || {}), pinned: next.slice(0, 50) } }, home);
      json(response, 200, { ok: true, pinned: next.slice(0, 50) });
      return;
    }
    if (pathname === '/api/runs') {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 300));
      json(response, 200, { ok: true, runs: allRuns({ projectId: url.searchParams.get('project'), limit }) });
      return;
    }
    if (pathname === '/api/usage') {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const days = [7, 30, 90].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30;
      const projectId = url.searchParams.get('project');
      const now = Date.now();
      const entries = [];
      for (const { root, project } of projectRoots()) {
        if (projectId && project.id !== projectId) continue;
        for (const entry of readUsage(root, { since: now - days * DAY_MS })) entries.push({ ...entry, projectId: project.id, projectName: project.name });
      }
      json(response, 200, { ok: true, usage: summarizeUsage(entries, { days, now }) });
      return;
    }
    if (pathname === '/api/health') {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const list = projects();
      const snapshot = inbox.snapshot();
      json(response, 200, { ok: true, health: {
        studio: { version: PACKAGE_VERSION, node: process.version, pid: process.pid, startedAt: new Date(serverStartedAt).toISOString(), uptimeMs: Date.now() - serverStartedAt, tabs: streams.size, pollMs },
        projects: { watched: list.length, missing: list.filter((project) => project.missing).length, worktrees: list.reduce((sum, project) => sum + (project.worktrees || []).length, 0) },
        gitlab: { polledAt: snapshot.polledAt ? new Date(snapshot.polledAt).toISOString() : null, errors: (snapshot.errors || []).length, cards: (snapshot.cards || []).length },
        notifications: { on: Boolean(notifier) }
      } });
      return;
    }
    if (pathname === '/api/inbox') {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      json(response, 200, { ok: true, inbox: inboxView() });
      return;
    }
    if (pathname === '/api/inbox/refresh') {
      if (method !== 'POST') throw studioError('METHOD_NOT_ALLOWED', 'Use POST');
      await inbox.poll();
      json(response, 200, { ok: true, inbox: inboxView() });
      return;
    }
    if (pathname === '/api/inbox/read') {
      if (method !== 'POST') throw studioError('METHOD_NOT_ALLOWED', 'Use POST');
      const body = await readBody(request);
      inbox.markRead(Array.isArray(body.ids) ? body.ids : null);
      json(response, 200, { ok: true, inbox: inboxView() });
      return;
    }
    if (pathname === '/api/cards/preview') {
      if (method !== 'POST') throw studioError('METHOD_NOT_ALLOWED', 'Use POST');
      json(response, 200, { ok: true, preview: cardActions.preview(await readBody(request)) });
      return;
    }
    if (pathname === '/api/cards/action') {
      if (method !== 'POST') throw studioError('METHOD_NOT_ALLOWED', 'Use POST');
      const body = await readBody(request);
      const result = await cardActions.perform(body.confirm);
      inbox.poll().catch(() => {});
      json(response, 200, { ok: true, ...result });
      return;
    }
    if (pathname === '/api/specbooks') {
      if (method === 'POST') {
        const body = await readBody(request);
        // A suggested folder is sent back by its key; only a typed path is a path.
        let folder = body.path;
        if (typeof body.candidate === 'string') {
          const found = specbooks.candidates(home, projects().filter((project) => !project.missing).map((project) => project.path)).find((item) => item.key === body.candidate);
          if (!found) throw studioError('SPECBOOK_NOT_FOUND', 'That suggestion is gone. Reload the page');
          folder = found.path;
        }
        const entry = specbooks.addSpecbook(home, folder, { name: typeof body.name === 'string' ? body.name : null });
        indexCache = null;
        json(response, 200, { ok: true, specbook: { id: entry.id, name: entry.name }, counts: specbooks.buildIndex(home, entry, { force: true }).counts });
        return;
      }
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET or POST');
      const known = projects().filter((project) => !project.missing);
      const paths = known.map((project) => project.path);
      const linked = (entry) => known.filter((project) => specbooks.specbookFor(home, project.path, paths).some((item) => item.id === entry.id)).map((project) => project.id);
      json(response, 200, {
        ok: true,
        specbooks: indexes().map(({ entry, index }) => ({ id: entry.id, name: entry.name, projects: linked(entry), hash: index.hash, builtAt: index.builtAt, counts: index.counts, docs: index.docs.map((doc) => ({ path: doc.path, kind: doc.kind, title: doc.title, status: doc.status, features: doc.features.length, tests: doc.tests.length, words: doc.words })) }))
      });
      return;
    }
    if (pathname === '/api/specbooks/candidates') {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      json(response, 200, { ok: true, candidates: specbooks.candidates(home, projects().filter((project) => !project.missing).map((project) => project.path)).map(({ key, name, files, label }) => ({ key, name, files, label })) });
      return;
    }
    const specOverview = pathname.match(/^\/api\/specbooks\/([^/]+)\/overview$/);
    if (specOverview) {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const diagrams = require('./studio/diagrams.js');
      const found = indexes().find(({ entry }) => entry.id === pathSegment(specOverview[1]));
      if (!found) throw studioError('SPECBOOK_NOT_FOUND', 'Studio does not know this specbook');
      json(response, 200, { ok: true, map: diagrams.specbookMap(found.index), overview: diagrams.specbookOverview(home, found.entry.id, found.index) });
      return;
    }
    const specLink = pathname.match(/^\/api\/specbooks\/([^/]+)\/projects$/);
    if (specLink) {
      if (method !== 'POST') throw studioError('METHOD_NOT_ALLOWED', 'Use POST');
      const body = await readBody(request);
      const target = targetFor(String(body.projectId || ''));
      specbooks.linkProject(home, pathSegment(specLink[1]), target.project.path, body.link !== false);
      indexCache = null;
      json(response, 200, { ok: true });
      return;
    }
    const specRoute = pathname.match(/^\/api\/specbooks\/([^/]+)\/(doc|search)$/);
    if (specRoute) {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const id = pathSegment(specRoute[1]);
      const found = indexes().find(({ entry }) => entry.id === id);
      if (!found) throw studioError('SPECBOOK_NOT_FOUND', 'Studio does not know this specbook');
      if (specRoute[2] === 'search') {
        json(response, 200, { ok: true, hits: specbooks.search(found.index, String(url.searchParams.get('q') || '').slice(0, 300), { limit: 20 }) });
        return;
      }
      const doc = specbooks.readDoc(found.entry, found.index, String(url.searchParams.get('path') || ''));
      const cards = inbox.snapshot().cards.filter((card) => specsForTitle(card.title, [found]).some((spec) => spec.path === doc.path)).map((card) => ({ key: card.key, iid: card.iid, title: card.title, projectName: card.projectName }));
      json(response, 200, { ok: true, doc: { ...doc, backlinks: specbooks.backlinks(found.index, doc.path), cards } });
      return;
    }
    if (pathname === '/api/timeline') {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const timelines = require('./timeline.js');
      const known = projects().filter((project) => !project.missing);
      const withPlan = known.filter((project) => fs.existsSync(timelines.timelinePath(project.path)));
      const wanted = url.searchParams.get('project');
      const project = wanted ? withPlan.find((item) => item.id === wanted) : withPlan[0];
      const plan = project ? timelines.loadTimeline(project.path) : null;
      json(response, 200, {
        ok: true,
        projects: withPlan.map((item) => ({ id: item.id, name: item.name })),
        project: project ? project.id : null,
        timeline: plan ? timelines.withActuals(plan, allRuns({ projectId: project.id, limit: 5000 }), { now: Date.now() }) : null
      });
      return;
    }
    if (pathname === '/api/reports' || pathname === '/api/reports/export') {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const reports = require('./studio/reports.js');
      const project = url.searchParams.get('project') || null;
      const weeks = Math.min(26, Math.max(2, Math.floor(Number(url.searchParams.get('weeks'))) || 8));
      const report = reports.buildReport({ runs: allRuns({ projectId: project, limit: 5000 }), cards: inbox.snapshot().cards, now: Date.now(), weeks, project });
      if (pathname === '/api/reports') {
        json(response, 200, { ok: true, report: { ...report, metrics: report.metrics.map((metric) => ({ ...metric, text: reports.sentence(metric) })) } });
        return;
      }
      const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'md';
      const projectName = project ? ((projects().find((item) => item.id === project) || {}).name || null) : null;
      const body = format === 'csv' ? reports.toCsv(report) : reports.toMarkdown(report, { projectName });
      const name = `ael-report-${reports.localDate(report.generatedAt)}.${format}`;
      response.writeHead(200, {
        'content-type': format === 'csv' ? 'text/csv; charset=utf-8' : 'text/markdown; charset=utf-8',
        'content-disposition': `attachment; filename="${name}"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      });
      response.end(body);
      return;
    }
    if (pathname === '/api/audit') {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      json(response, 200, { ok: true, entries: readAudit(home) });
      return;
    }
    if (pathname === '/api/projects/candidates') {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const registered = new Set(projects().map((project) => project.path));
      json(response, 200, { ok: true, candidates: scanProjects(home, { registered }) });
      return;
    }
    if (pathname === '/api/projects/init') {
      if (method === 'GET') {
        json(response, 200, { ok: true, jobs: jobs.list() });
        return;
      }
      if (method !== 'POST') throw studioError('METHOD_NOT_ALLOWED', 'Use GET or POST');
      const body = await readBody(request);
      const job = jobs.start(body.path);
      invalidateScans();
      json(response, 200, { ok: true, job });
      return;
    }
    const freeze = pathname.match(/^\/api\/projects\/([^/]+)\/runs\/([^/]+)\/goal\/freeze$/);
    if (freeze) {
      if (method !== 'POST') throw studioError('METHOD_NOT_ALLOWED', 'Use POST');
      const body = await readBody(request);
      if (typeof body.expectedHash !== 'string' || !body.expectedHash) {
        throw studioError('EXPECTED_HASH_REQUIRED', 'Freeze needs the expectedHash of the Goal draft you reviewed');
      }
      const target = targetFor(freeze[1]);
      const runId = existingRunId(target, freeze[2]);
      const actor = currentActor();
      const { alreadyFrozen = false, ...run } = freezeGoal(target.root, runId, {
        actor,
        expectedHash: body.expectedHash,
        studioSession: true
      });
      const human = humanFreezeActor(actor, runId);
      if (!alreadyFrozen) recordStudioFreeze(target.root, runId, human);
      answerFreezeQuestions(target.root, runId, human);
      invalidateScans();
      json(response, 200, { ok: true, run, alreadyFrozen });
      return;
    }
    const cancel = pathname.match(/^\/api\/projects\/([^/]+)\/runs\/([^/]+)\/cancel$/);
    if (cancel) {
      if (method !== 'POST') throw studioError('METHOD_NOT_ALLOWED', 'Use POST');
      const body = await readBody(request);
      const target = targetFor(cancel[1]);
      const runId = existingRunId(target, cancel[2]);
      const runAbandon = require('./run-abandon.js');
      let human;
      try {
        human = humanFreezeActor(currentActor(), runId);
      } catch {
        throw studioError('INVALID_RUN_ACTOR', 'Cancelling a Run records who did it. Set your name in Studio first');
      }
      const { TERMINAL_STATES, loadRun } = require('./run-state.js');
      const existing = loadRun(target.root, runId);
      if (TERMINAL_STATES.has(existing.state)) {
        // A finished Run can still hold an unanswered question (the agent
        // asked after delivery, or never closed it). Cancel then closes that
        // wait instead of abandoning the Run.
        const reason = String(body.reason || '').trim();
        if (!reason || reason.length > 500) throw studioError('INVALID_ABANDON_REASON', 'Say why you are cancelling (1-500 characters)');
        const { listRunInteractions, appendRunAnswer } = require('./run-interactions.js');
        const pending = listRunInteractions(target.root, runId).pending;
        if (!pending.length) throw studioError('RUN_ALREADY_FINISHED', `Run ${runId} is already finished (${existing.state}) and waits for nothing`);
        // A question answered meanwhile (agent or another tab) is skipped, not an error.
        let closedCount = 0;
        for (const question of pending) {
          try {
            appendRunAnswer(target.root, runId, question.questionId, { message: `Dismissed in Studio: ${reason}`, actor: human });
            closedCount += 1;
          } catch (error) {
            if (error.code !== 'QUESTION_ALREADY_ANSWERED') throw error;
          }
        }
        const at = new Date().toISOString();
        let audited = true;
        try {
          appendAudit(home, { at, actor: human, action: 'dismiss-wait', project: target.project.name || cancel[1], runId, from: existing.state, reason, closed: closedCount, ok: true });
        } catch {
          audited = false;
        }
        invalidateScans();
        json(response, 200, { ok: true, result: { runId, state: existing.state, dismissed: closedCount, by: human, at }, audited });
        return;
      }
      const plan = runAbandon.planAbandon(target.root, { runId, reason: body.reason, by: human });
      runAbandon.guardAbandon(target.root, plan.run, { forceLive: body.forceLive === true });
      const result = runAbandon.abandonRun(target.root, { runId, reason: plan.reason, by: plan.actor });
      const entry = { at: result.at, actor: human, action: 'cancel-run', project: target.project.name || cancel[1], runId, from: result.from, reason: plan.reason, ok: true };
      let audited = true;
      try {
        appendAudit(home, entry);
      } catch {
        audited = false;
      }
      invalidateScans();
      json(response, 200, { ok: true, result, audited });
      return;
    }
    const diagram = pathname.match(/^\/api\/projects\/([^/]+)\/runs\/([^/]+)\/goal\/diagram$/);
    if (diagram) {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const view = url.searchParams.get('view');
      if (!VIEWS.includes(view)) throw studioError('INVALID_VIEW', 'Unknown diagram view: use state, storyboard or lanes');
      const target = targetFor(diagram[1]);
      const runId = existingRunId(target, diagram[2]);
      const result = goalDiagram(target, runId, view);
      if (!result.html) throw studioError('GOAL_DIAGRAM_NOT_FOUND', result.missing);
      const rev = url.searchParams.get('rev');
      sendDiagram(response, result.html, { cacheable: Boolean(rev && result.hash && rev === result.hash) });
      return;
    }
    const changes = pathname.match(/^\/api\/projects\/([^/]+)\/runs\/([^/]+)\/changes$/);
    if (changes) {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const target = targetFor(changes[1]);
      const runId = existingRunId(target, changes[2]);
      json(response, 200, { ok: true, changes: require('./studio/diagrams.js').changesOf(target.root, runId) });
      return;
    }
    const drawingsRoute = pathname.match(/^\/api\/projects\/([^/]+)\/drawings(\/file)?$/);
    if (drawingsRoute) {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const drawings = require('./studio/drawings.js');
      const target = targetFor(drawingsRoute[1]);
      if (!drawingsRoute[2]) {
        const found = drawings.findDrawings(target.root);
        json(response, 200, { ok: true, workspace: found.workspace, drawings: found.drawings.map(drawings.publicItem) });
        return;
      }
      const result = drawings.readDrawing(target.root, String(url.searchParams.get('key') || ''));
      if (!result) throw studioError('DRAWING_NOT_FOUND', 'That drawing is not in this project');
      if (result.scene) {
        json(response, 200, { ok: true, drawing: drawings.publicItem(result.item), scene: result.scene });
        return;
      }
      // Images open in <img>, which never runs an SVG's scripts; the policy
      // also stops them if the file is opened directly.
      response.writeHead(200, {
        'content-type': result.type,
        'content-length': result.bytes.length,
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store'
      });
      response.end(result.bytes);
      return;
    }
    const erd = pathname.match(/^\/api\/projects\/([^/]+)\/erd$/);
    if (erd) {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const diagrams = require('./studio/diagrams.js');
      const target = targetFor(erd[1]);
      const files = diagrams.findDbml(target.root);
      const wanted = url.searchParams.get('file') || files[0] || null;
      const schema = wanted ? diagrams.readDbml(target.root, wanted) : null;
      if (wanted && !schema) throw studioError('DBML_NOT_FOUND', 'That .dbml file is not in this project');
      json(response, 200, { ok: true, files, file: schema ? wanted : null, schema });
      return;
    }
    const history = pathname.match(/^\/api\/projects\/([^/]+)\/runs$/);
    if (history) {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      json(response, 200, { ok: true, runs: runHistory(targetFor(history[1]), { now: Date.now() }) });
      return;
    }
    const detail = pathname.match(/^\/api\/projects\/([^/]+)\/runs\/([^/]+)$/);
    if (detail) {
      if (method !== 'GET') throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
      const target = targetFor(detail[1]);
      const runId = existingRunId(target, detail[2]);
      json(response, 200, { ok: true, detail: runDetail(target, runId, { now: Date.now() }) });
      return;
    }
    if (pathname.startsWith('/api/')) throw studioError('NOT_FOUND', 'Unknown Studio endpoint');
    if (!['GET', 'HEAD'].includes(method)) throw studioError('METHOD_NOT_ALLOWED', 'Use GET');
    serveAsset(request, response, pathname);
  }

  const server = http.createServer(async (request, response) => {
    const hostHeader = String(request.headers.host || '');
    if (!LOCAL_HOSTS.has(localHostname(hostHeader))) {
      response.writeHead(403).end('Forbidden host');
      return;
    }
    const url = requestUrl(request, hostHeader);
    if (!url) {
      response.writeHead(400, { 'cache-control': 'no-store' }).end('Bad request');
      return;
    }
    if (url.pathname === '/healthz' && request.method === 'GET') {
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify({ app: 'ael-studio', pid: process.pid }));
      return;
    }
    if (url.pathname === '/' && constantTimeEqual(url.searchParams.get('token'), token)) {
      response.writeHead(302, {
        location: loginRedirect(url),
        'set-cookie': `ael_studio=${token}; HttpOnly; SameSite=Strict; Path=/`,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer'
      }).end();
      return;
    }
    if (!constantTimeEqual(request.headers['x-ael-studio-token'] || sessionCookie(request), token)) {
      response.writeHead(401).end('Studio session required');
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      const rejection = mutationRejection(request, hostHeader, token);
      if (rejection) {
        response.writeHead(rejection.status).end(rejection.message);
        return;
      }
    }
    response.setHeader('content-security-policy', CONTENT_SECURITY_POLICY);
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('referrer-policy', 'no-referrer');
    try {
      await route(request, response, url);
    } catch (error) {
      if (!response.headersSent) sendError(response, error);
      else response.end();
    }
  });

  poll();
  const pollTimer = setInterval(poll, pollMs);
  const pingTimer = setInterval(ping, PING_MS);
  pollTimer.unref();
  pingTimer.unref();
  const pollInbox = () => {
    inbox.poll().then(({ events }) => {
      if (!events.length) return;
      for (const stream of streams) stream.write(`event: inbox\ndata: ${JSON.stringify({ unread: inbox.snapshot().unread })}\n\n`);
    }).catch(() => {});
  };
  let inboxTimer = null;
  if (inboxPollMs > 0) {
    setImmediate(pollInbox);
    inboxTimer = setInterval(pollInbox, inboxPollMs);
    inboxTimer.unref();
  }

  function stopTimers() {
    clearInterval(pollTimer);
    clearInterval(pingTimer);
    if (inboxTimer) clearInterval(inboxTimer);
  }

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('close', stopTimers);

  function close() {
    stopTimers();
    for (const stream of streams) stream.end();
    streams.clear();
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    return new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });
  }

  return { server, token, close };
}

module.exports = { createStudioServer, appAssets };
