'use strict';

// Drawings (Excalidraw and diagram images) of a project, gathered in one
// place: files inside the project (Excalidraw anywhere; images only in
// docs/design/diagram-like folders), plus Excalidraw files at the top of the
// folder that holds the project (e.g. work/team/*.excalidraw next to the
// team's repos). Only files from this list can be read.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'vendor', '.next', 'coverage', '.ai-engineering-loop', '.turbo', '.cache']);
const IMAGE = /\.(svg|png|jpe?g|webp|gif)$/i;
const EXCALIDRAW = /\.excalidraw(\.json)?$/i;
const EXPORTED = /\.excalidraw\.(svg|png)$/i;
const IMAGE_DIR = /^(docs?|design|designs|diagrams?|drawings?|architecture|wireframes?|mockups?|excalidraw|specs?|flows?)$/i;
const MAX_FILES = 200;
const MAX_DRAWING = 10 * 1024 * 1024;
const MAX_IMAGE = 15 * 1024 * 1024;
const TYPES = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

function kindOf(name) {
  if (EXCALIDRAW.test(name)) return 'excalidraw';
  const ext = (name.match(IMAGE) || [])[1];
  return ext ? ext.toLowerCase().replace('jpeg', 'jpg') : null;
}

function keyOf(where, rel) {
  return crypto.createHash('sha256').update(`${where}:${rel}`).digest('hex').slice(0, 16);
}

function entry(base, full, where) {
  const stat = fs.statSync(full);
  const rel = path.relative(base, full).split(path.sep).join('/');
  return { key: keyOf(where, rel), name: path.basename(full), path: rel, where, kind: kindOf(full), size: stat.size, modifiedAt: stat.mtime.toISOString(), full };
}

function walk(root, visit, { depth = 6 } = {}) {
  const go = (dir, level, inImageDir) => {
    if (level > depth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (item.isSymbolicLink() || item.name.startsWith('.')) continue;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        if (!SKIP.has(item.name)) go(full, level + 1, inImageDir || IMAGE_DIR.test(item.name));
      } else if (item.isFile() && visit(full, item.name, inImageDir) === false) return;
    }
  };
  go(root, 0, false);
}

// The folder that holds the project, when it is a real workspace folder
// (not the home folder or the file system root).
function workspaceOf(root) {
  const parent = path.dirname(root);
  const home = os.homedir();
  if (!parent || parent === root || parent === path.parse(parent).root || parent === home || parent === path.dirname(home)) return null;
  return parent;
}

function findDrawings(root) {
  const found = [];
  walk(root, (full, name, inImageDir) => {
    if (found.length >= MAX_FILES) return false;
    if (EXCALIDRAW.test(name) || EXPORTED.test(name) || (inImageDir && IMAGE.test(name))) found.push(entry(root, full, 'project'));
    return true;
  });
  const workspace = workspaceOf(root);
  if (workspace) {
    let names = [];
    try {
      names = fs.readdirSync(workspace, { withFileTypes: true }).filter((item) => item.isFile() && (EXCALIDRAW.test(item.name) || EXPORTED.test(item.name))).map((item) => item.name).sort();
    } catch {}
    for (const name of names.slice(0, 50)) found.push(entry(workspace, path.join(workspace, name), 'workspace'));
  }
  return { workspace: workspace ? path.basename(workspace) : null, drawings: found };
}

// An Excalidraw scene trimmed to what Studio draws.
const KEEP = ['id', 'type', 'x', 'y', 'width', 'height', 'angle', 'strokeColor', 'backgroundColor', 'fillStyle', 'strokeWidth', 'strokeStyle', 'roundness', 'opacity', 'points', 'text', 'fontSize', 'fontFamily', 'textAlign', 'verticalAlign', 'lineHeight', 'startArrowhead', 'endArrowhead', 'fileId', 'containerId'];

function readScene(text) {
  let scene;
  try {
    scene = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('This Excalidraw file is not valid JSON'), { code: 'DRAWING_UNREADABLE' });
  }
  const elements = (Array.isArray(scene.elements) ? scene.elements : [])
    .filter((item) => item && !item.isDeleted && typeof item.type === 'string')
    .slice(0, 5000)
    .map((item) => Object.fromEntries(KEEP.filter((key) => item[key] !== undefined).map((key) => [key, item[key]])));
  const used = new Set(elements.map((item) => item.fileId).filter(Boolean));
  const files = {};
  for (const [id, file] of Object.entries(scene.files || {})) {
    if (used.has(id) && file && typeof file.dataURL === 'string' && /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,/.test(file.dataURL)) files[id] = file.dataURL;
  }
  const background = scene.appState && typeof scene.appState.viewBackgroundColor === 'string' ? scene.appState.viewBackgroundColor : '#ffffff';
  return { elements, files, background };
}

function readDrawing(root, key) {
  const item = findDrawings(root).drawings.find((drawing) => drawing.key === key);
  if (!item) return null;
  const stat = fs.lstatSync(item.full);
  if (!stat.isFile()) return null;
  if (item.kind === 'excalidraw') {
    if (stat.size > MAX_DRAWING) throw Object.assign(new Error('The drawing is larger than 10 MB'), { code: 'DRAWING_TOO_LARGE' });
    return { item, scene: readScene(fs.readFileSync(item.full, 'utf8')) };
  }
  if (stat.size > MAX_IMAGE) throw Object.assign(new Error('The image is larger than 15 MB'), { code: 'DRAWING_TOO_LARGE' });
  return { item, bytes: fs.readFileSync(item.full), type: TYPES[item.kind] || 'application/octet-stream' };
}

const publicItem = ({ full, ...rest }) => rest;

module.exports = { findDrawings, readDrawing, readScene, publicItem, workspaceOf, kindOf };
