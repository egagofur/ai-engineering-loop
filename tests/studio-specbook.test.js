'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const specbook = require('../lib/studio/specbook.js');

const CLI = path.join(__dirname, '..', 'bin', 'ai-engineering-loop.js');
const tempDir = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

function fixture() {
  const home = tempDir('ael-spec-home-');
  fs.mkdirSync(path.join(home, '.ai-engineering-loop'), { recursive: true });
  fs.writeFileSync(path.join(home, '.ai-engineering-loop', 'config.json'), '{}');
  const root = tempDir('ael-spec-');
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  write('specs/fsd/transactions/revenue-line.md', '# Revenue Line\n\nStatus: Draft\n\n## 1. Overview\n\nRevenue Line shows billing.\n\n## 4. Halaman\n\n### 4.1 Daftar Revenue Line\n\n- **Feature ID:** RVL-001\n- Route `/transactions/revenue-lines`\n\nSee specs/fsd/gap-review.md.\n');
  write('specs/fsd/gap-review.md', '# Gap Review\n\n## Revenue Line\n\nGAP-012 open. Source: specs/fsd/transactions/revenue-line.md\n');
  write('specs/requirement/petty-cash-line.md', '# Master Data Petty Cash Line\n\n## List Data\n\nColumns.\n');
  write('specs/test-scenarios/transactions/revenue-line.md', '# Test Scenario: Revenue Line\n\n### TS-01: Melihat daftar\n\nFSD: specs/fsd/transactions/revenue-line.md\n');
  write('node_modules/x/README.md', '# ignored\n');
  return { home, root, write };
}

test('a specbook is indexed from file text: kinds, titles, headings, ids, routes, links; cached until a file changes', () => {
  const { home, root, write } = fixture();
  const entry = specbook.addSpecbook(home, root, { name: 'DLTX specs' });
  assert.equal(entry.id, 'dltx-specs');
  const index = specbook.buildIndex(home, entry);
  assert.deepEqual(index.counts, { fsd: 2, requirement: 1, test: 1 });
  const doc = index.docs.find((item) => item.path === 'specs/fsd/transactions/revenue-line.md');
  assert.equal(doc.title, 'Revenue Line');
  assert.equal(doc.status, 'Draft');
  assert.deepEqual(doc.headings.map((heading) => heading.text), ['1. Overview', '4. Halaman', '4.1 Daftar Revenue Line']);
  assert.deepEqual(doc.features, ['RVL-001']);
  assert.deepEqual(doc.routes, ['/transactions/revenue-lines']);
  assert.ok(doc.links.includes('specs/fsd/gap-review.md'));
  assert.ok(!index.docs.some((item) => item.path.includes('node_modules')), 'dependency folders are skipped');
  assert.equal(specbook.buildIndex(home, entry).builtAt, index.builtAt, 'unchanged files reuse the cached index');
  write('specs/requirement/new.md', '# New requirement\n');
  const rebuilt = specbook.buildIndex(home, entry);
  assert.notEqual(rebuilt.hash, index.hash);
  assert.equal(rebuilt.docs.length, 5);
  assert.equal((fs.statSync(specbook.indexFile(home, entry.id)).mode & 0o777), 0o600);
});

test('search and card linking are deterministic: ids win, then title and path words; real specs outrank loose notes', () => {
  const { home, root } = fixture();
  const index = specbook.buildIndex(home, specbook.addSpecbook(home, root));
  assert.equal(specbook.search(index, 'RVL-001')[0].path, 'specs/fsd/transactions/revenue-line.md');
  assert.equal(specbook.search(index, 'TS-01')[0].path, 'specs/test-scenarios/transactions/revenue-line.md');
  const related = specbook.relatedSpecs(index, '[BE] [Transactions] Revenue Line: Terima Urutan Kolom');
  assert.deepEqual(related.map((hit) => hit.path).sort(), ['specs/fsd/transactions/revenue-line.md', 'specs/test-scenarios/transactions/revenue-line.md']);
  assert.deepEqual(specbook.relatedSpecs(index, '[BE] Fix deploy pipeline'), [], 'weak matches are not shown');
  assert.deepEqual(specbook.backlinks(index, 'specs/fsd/transactions/revenue-line.md').map((link) => link.path).sort(), ['specs/fsd/gap-review.md', 'specs/test-scenarios/transactions/revenue-line.md']);
});

test('documents are read only by their indexed path; anything else is refused', () => {
  const { home, root } = fixture();
  const entry = specbook.addSpecbook(home, root);
  const index = specbook.buildIndex(home, entry);
  assert.match(specbook.readDoc(entry, index, 'specs/fsd/gap-review.md').markdown, /GAP-012/);
  for (const bad of ['../../etc/passwd', '/etc/passwd', 'specs/../../outside.md', 'node_modules/x/README.md']) {
    assert.throws(() => specbook.readDoc(entry, index, bad), (error) => error.code === 'SPECBOOK_DOC_NOT_FOUND', bad);
  }
});

test('the CLI gives agents small answers: find returns paths and headings, show returns one section', () => {
  const { home, root } = fixture();
  const env = { ...process.env, AEL_HOME: home };
  const run = (...args) => JSON.parse(spawnSync(process.execPath, [CLI, 'specbook', ...args, '--json'], { env, encoding: 'utf8' }).stdout.trim().split('\n').pop());
  assert.equal(run('add', root, '--name', 'specs').ok, true);
  const found = run('find', 'revenue', 'line');
  assert.equal(found.hits[0].path.endsWith('revenue-line.md'), true);
  assert.ok(!('markdown' in found.hits[0]), 'find never returns whole documents');
  const section = run('show', 'specs/fsd/transactions/revenue-line.md', '--section', 'Overview');
  assert.equal(section.markdown, '## 1. Overview\n\nRevenue Line shows billing.\n');
  const missing = run('show', 'specs/fsd/transactions/revenue-line.md', '--section', 'Nope');
  assert.equal(missing.code, 'SPECBOOK_SECTION_NOT_FOUND');
  assert.equal(run('list').specbooks.length, 1);
});

test('the document view renders tables, quotes and anchored headings, escaping everything', async () => {
  const { renderDocument } = await import(pathToFileURL(path.join(__dirname, '..', 'studio', 'js', 'markdown.js')).href);
  const { html, toc } = renderDocument('# Doc\n\n## 1. Overview\n\n| A | <b>B</b> |\n| --- | --- |\n| `x` | y |\n\n> note <script>\n\n---\n\n## 1. Overview');
  assert.match(html, /<h2 id="doc">Doc<\/h2><h3 id="1-overview">1\. Overview<\/h3>/);
  assert.match(html, /<th>&lt;b&gt;B&lt;\/b&gt;<\/th>/);
  assert.match(html, /<blockquote>note &lt;script&gt;<\/blockquote><hr>/);
  assert.match(html, /id="1-overview-2"/, 'repeated headings get unique anchors');
  assert.deepEqual(toc.map((item) => item.id), ['doc', '1-overview', '1-overview-2']);
});
