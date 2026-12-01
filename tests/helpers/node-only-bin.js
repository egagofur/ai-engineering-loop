'use strict';

// Node's own bin dir often holds globally installed agent CLIs (`npm i -g
// opencode`), which host detection would find on PATH. Tests that need a
// host-free PATH use this dir instead: it exposes only `node`.

const fs = require('fs');
const os = require('os');
const path = require('path');

let cached = null;

function nodeOnlyBin() {
  if (cached) return cached;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-node-bin-'));
  const name = process.platform === 'win32' ? 'node.exe' : 'node';
  try {
    fs.symlinkSync(process.execPath, path.join(dir, name));
  } catch {
    fs.copyFileSync(process.execPath, path.join(dir, name));
  }
  cached = dir;
  return dir;
}

module.exports = { nodeOnlyBin };
