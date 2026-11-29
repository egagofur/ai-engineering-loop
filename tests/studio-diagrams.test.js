'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const diagrams = require('../lib/studio/diagrams.js');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ael-dia-')));

test('W-12: a Run\'s changes come from diff.patch, grouped by area and set against the impact map', () => {
  const root = tmp();
  const dir = path.join(root, '.ai-engineering-loop', 'runs', 'run-1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'diff.patch'), [
    'diff --git a/src/billing/invoice.js b/src/billing/invoice.js', '--- a/src/billing/invoice.js', '+++ b/src/billing/invoice.js', '@@ -1,2 +1,3 @@', '-old', '+new', '+more',
    'diff --git a/src/billing/export.test.js b/src/billing/export.test.js', 'new file mode 100644', '--- /dev/null', '+++ b/src/billing/export.test.js', '@@ -0,0 +1,2 @@', '+a', '+b',
    'diff --git a/README.md b/README.md', 'deleted file mode 100644', '--- a/README.md', '+++ /dev/null', '@@ -1 +0,0 @@', '-gone',
    ''
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'impact-map.json'), JSON.stringify({ files: [{ path: 'src/billing/invoice.js' }, { path: 'src/billing/api.js' }] }));
  const changes = diagrams.changesOf(root, 'run-1');
  assert.deepEqual(changes.totals, { files: 3, added: 4, removed: 2 });
  assert.deepEqual(changes.areas.map((area) => [area.name, area.files.length, area.added, area.removed]), [['src/billing', 2, 4, 1], ['(root)', 1, 0, 1]]);
  assert.deepEqual(changes.areas[0].files.map((file) => [file.path, file.status, file.predicted]), [['src/billing/invoice.js', 'modified', true], ['src/billing/export.test.js', 'added', false]]);
  assert.deepEqual(changes.impact, { predicted: 2, hit: 1, outside: ['src/billing/export.test.js', 'README.md'], untouched: ['src/billing/api.js'] });
  assert.equal(diagrams.changesOf(root, 'missing'), null);
});

test('W-12: DBML tables, columns, keys and references (inline, short and long Ref forms)', () => {
  const dbml = `
// shop schema
Table users as U {
  id integer [pk, increment]
  email varchar [unique, not null]
  "created at" timestamp
}
Table orders {
  id int [pk]
  user_id int [ref: > users.id, not null]
  status order_status
  Note: 'orders placed'
}
Table order_items {
  order_id int
  product_id int
  qty int
  indexes {
    (order_id, product_id) [pk]
  }
}
Table products { id int [pk]
  name varchar(120) }
Ref: order_items.order_id > orders.id
Ref items_product {
  order_items.product_id > products.id
}
Ref: ghosts.id > users.id
Enum order_status { open
 paid }
`;
  const erd = diagrams.parseDbml(dbml);
  assert.deepEqual(erd.tables.map((table) => [table.name, table.columns.length]), [['users', 3], ['orders', 3], ['order_items', 3], ['products', 2]]);
  const users = erd.tables[0];
  assert.deepEqual(users.columns.map((column) => [column.name, column.type, column.pk, column.notNull, column.unique]), [['id', 'integer', true, false, false], ['email', 'varchar', false, true, true], ['created at', 'timestamp', false, false, false]]);
  assert.deepEqual(erd.refs.map((ref) => `${ref.from.table}.${ref.from.column}${ref.kind}${ref.to.table}.${ref.to.column}`), ['orders.user_id>users.id', 'order_items.order_id>orders.id', 'order_items.product_id>products.id'], 'a ref to an unknown table is dropped');
  const items = erd.tables[2];
  assert.deepEqual(items.columns.filter((column) => column.pk).map((column) => column.name), ['order_id', 'product_id'], 'composite primary key from indexes');
  assert.equal(erd.tables[1].columns[1].fk, true);
  assert.equal(erd.tables[3].columns[1].type, 'varchar(120)');
});

test('W-12: .dbml files are found inside the project only; reading needs a listed path', () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'db'), { recursive: true });
  fs.mkdirSync(path.join(root, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(root, 'db', 'schema.dbml'), 'Table a { id int [pk] }');
  fs.writeFileSync(path.join(root, 'node_modules', 'x', 'skip.dbml'), 'Table b { id int }');
  assert.deepEqual(diagrams.findDbml(root), ['db/schema.dbml']);
  assert.equal(diagrams.readDbml(root, 'db/schema.dbml').tables[0].name, 'a');
  assert.equal(diagrams.readDbml(root, '../etc/passwd'), null);
});

test('W-12: the specbook map and the agent overview cached by index hash', () => {
  const home = tmp();
  const index = {
    hash: 'h1',
    counts: { fsd: 2, test: 1 },
    docs: [
      { path: 'specs/fsd/billing/invoice.md', kind: 'fsd', title: 'Invoice', status: 'Draft', features: ['INV-001'], links: ['specs/test/invoice-ts.md'] },
      { path: 'specs/fsd/billing/export.md', kind: 'fsd', title: 'Export', status: null, features: [], links: [] },
      { path: 'specs/test/invoice-ts.md', kind: 'test', title: 'Invoice tests', status: null, features: [], links: [] }
    ]
  };
  const map = diagrams.specbookMap(index);
  assert.deepEqual(map.folders.map((folder) => [folder.folder, folder.docs, folder.features]), [['specs/fsd/billing', 2, 1], ['specs/test', 1, 0]]);
  assert.deepEqual(map.links, [{ from: 'specs/fsd/billing', to: 'specs/test', count: 1 }]);
  const brief = diagrams.overviewBrief(index);
  assert.match(brief, /^Specbook with 3 documents/);
  assert.match(brief, /- Invoice \[INV-001\] \(Draft\)/);
  assert.ok(brief.length < 1000, 'the brief holds titles and ids, not spec text');
  assert.equal(diagrams.specbookOverview(home, 'book', index), null);
  diagrams.saveOverview(home, 'book', index, '# Overview\n\nBilling and tests.', { by: 'agent' });
  assert.equal(diagrams.specbookOverview(home, 'book', index).stale, false);
  assert.equal(diagrams.specbookOverview(home, 'book', { ...index, hash: 'h2' }).stale, true, 'a changed specbook marks the overview stale');
  assert.throws(() => diagrams.saveOverview(home, 'book', index, '  '), (error) => error.code === 'OVERVIEW_EMPTY');
});

test('DA review: hostile .dbml stays fast; index lines are not columns; anonymous Ref blocks; SQL comments in diffs', () => {
  for (const text of ['Table t {\n a' + ' '.repeat(3000) + '!\n}', '\n'.repeat(200_000) + 'x', 'Ref: ' + 'a'.repeat(500_000), '/*'.repeat(100_000), 'Table '.repeat(50_000) + '{']) {
    const started = Date.now();
    diagrams.parseDbml(text);
    assert.ok(Date.now() - started < 1500, `parsed ${text.length} characters in time`);
  }
  const users = diagrams.parseDbml('Table users {\n id int\n email varchar\n indexes {\n  email [unique]\n  id [pk]\n }\n}').tables[0];
  assert.deepEqual(users.columns.map((column) => [column.name, column.pk]), [['id', true], ['email', false]]);
  const anonymous = diagrams.parseDbml('Table users {\n id int\n}\nTable posts {\n uid int\n}\nRef {\n posts.uid > users.id\n}');
  assert.equal(anonymous.refs.length, 1);
  assert.equal(anonymous.tables[1].columns[0].fk, true);
  const [file] = diagrams.parsePatch('diff --git a/q.sql b/q.sql\n--- a/q.sql\n+++ b/q.sql\n@@ -1,2 +1,2 @@\n--- old comment\n+++ new\n');
  assert.deepEqual([file.added, file.removed], [1, 1], 'a removed SQL comment line is a change, not a header');
  const [bare] = diagrams.parsePatch('diff --git a/x b/x\n--- a/x\n+++ b/x\n+one\n-two\n');
  assert.deepEqual([bare.added, bare.removed], [1, 1], 'a patch without @@ still counts its lines');
});

test('DA review: a Run folder that is a symlink is not read', { skip: process.platform === 'win32' }, () => {
  const root = tmp();
  const elsewhere = tmp();
  fs.writeFileSync(path.join(elsewhere, 'diff.patch'), 'diff --git a/x b/x\n@@ -0,0 +1 @@\n+secret\n');
  fs.mkdirSync(path.join(root, '.ai-engineering-loop', 'runs'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(root, '.ai-engineering-loop', 'runs', 'run-link'));
  assert.equal(diagrams.changesOf(root, 'run-link'), null);
});

test('a "/*" inside a // comment or a string does not swallow the file', () => {
  const erd = diagrams.parseDbml('// generated from src/entities/*.ts\nTable "a" {\n "id" uuid [pk, default: `gen()`]\n "note" text [note: \'see /* here\']\n}\n/* block\n comment */\nTable b {\n id int [pk]\n a_id uuid [ref: > a.id]\n}');
  assert.deepEqual(erd.tables.map((table) => [table.name, table.columns.length]), [['a', 2], ['b', 2]]);
  assert.equal(erd.refs.length, 1);
});

test('drawings: Excalidraw files and diagram images of a project and its workspace folder; only listed files are read', () => {
  const drawings = require('../lib/studio/drawings.js');
  const base = tmp();
  const workspace = path.join(base, 'team');
  const root = path.join(workspace, 'api');
  for (const dir of ['docs/flows', 'src/assets', 'node_modules/x']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  const scene = { type: 'excalidraw', elements: [{ id: 'a', type: 'rectangle', x: 0, y: 0, width: 10, height: 10, strokeColor: '#1e1e1e' }, { id: 'b', type: 'text', isDeleted: true, text: 'gone' }], files: {}, appState: { viewBackgroundColor: '#fff8e1' } };
  fs.writeFileSync(path.join(root, 'docs', 'flows', 'login.excalidraw'), JSON.stringify(scene));
  fs.writeFileSync(path.join(root, 'docs', 'flows', 'erd.png'), 'png');
  fs.writeFileSync(path.join(root, 'src', 'assets', 'logo.png'), 'png');
  fs.writeFileSync(path.join(root, 'node_modules', 'x', 'a.excalidraw'), '{}');
  fs.writeFileSync(path.join(workspace, 'data-flow.excalidraw'), JSON.stringify(scene));
  fs.writeFileSync(path.join(workspace, 'notes.md'), '#');
  const found = drawings.findDrawings(root);
  assert.equal(found.workspace, 'team');
  assert.deepEqual(found.drawings.map((item) => [item.where, item.path, item.kind]), [['project', 'docs/flows/erd.png', 'png'], ['project', 'docs/flows/login.excalidraw', 'excalidraw'], ['workspace', 'data-flow.excalidraw', 'excalidraw']], 'images only in docs-like folders; nothing from node_modules');
  const login = found.drawings.find((item) => item.name === 'login.excalidraw');
  const read = drawings.readDrawing(root, login.key);
  assert.deepEqual(read.scene.elements.map((item) => item.id), ['a'], 'deleted elements are dropped');
  assert.equal(read.scene.background, '#fff8e1');
  assert.equal(drawings.readDrawing(root, 'not-a-key'), null);
  assert.equal(drawings.publicItem(login).full, undefined, 'absolute paths stay on the server');
  assert.throws(() => drawings.readScene('nope'), (error) => error.code === 'DRAWING_UNREADABLE');
});
