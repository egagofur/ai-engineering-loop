'use strict';

// R-04: stray stage-like files are flagged; templates go at delivery.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { strayArtifacts, removeLeftoverTemplates } = require('../lib/run-dir-hygiene.js');

test('invented stage artifact names are flagged with the real name; CLI names are not', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-hygiene-'));
  const dir = path.join(root, '.ai-engineering-loop', 'runs', 'R1');
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ['state.json', 'findings.json', 'goal-contract.json', 'goal-contract.v1.json', 'verdict.json', 'da-iter2.json', 'da-findings.json', 'judge-notes.md', 'delivery.template.json', 'notes.txt']) {
    fs.writeFileSync(path.join(dir, name), '{}');
  }
  const stray = strayArtifacts(root, 'R1');
  assert.deepStrictEqual(stray.map((item) => item.file).sort(), ['da-findings.json', 'da-iter2.json', 'delivery.template.json', 'judge-notes.md']);
  assert.match(stray.find((item) => item.file === 'da-iter2.json').warning, /review ingest/);
  assert.match(stray.find((item) => item.file === 'judge-notes.md').warning, /verdict\.json/);
  assert.strictEqual(stray.find((item) => item.file === 'delivery.template.json').template, true);
  assert.deepStrictEqual(removeLeftoverTemplates(root, 'R1'), ['delivery.template.json']);
  assert.ok(!fs.existsSync(path.join(dir, 'delivery.template.json')));
  assert.ok(fs.existsSync(path.join(dir, 'findings.json')));
});
