'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { readXlsx, excelDate } = require('../lib/xlsx-lite.js');
const timeline = require('../lib/timeline.js');

// A minimal .xlsx: shared strings for text, numbers for dates (Excel serials).
function makeXlsx(rows, { sheetName = 'Plan', deflate = true } = {}) {
  const strings = [];
  const ref = (col, row) => `${String.fromCharCode(65 + col)}${row}`;
  const cell = (value, col, row) => {
    if (value === null) return '';
    if (typeof value === 'number') return `<c r="${ref(col, row)}"><v>${value}</v></c>`;
    let index = strings.indexOf(value);
    if (index < 0) index = strings.push(value) - 1;
    return `<c r="${ref(col, row)}" t="s"><v>${index}</v></c>`;
  };
  const sheet = `<?xml version="1.0"?><worksheet><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((value, c) => cell(value, c, r + 1)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const files = {
    'xl/workbook.xml': `<workbook><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': `<sst>${strings.map((value) => `<si><t>${value.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</t></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': sheet
  };
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content);
    const data = deflate ? zlib.deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(deflate ? 8 : 0, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBuf.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const serial = (iso) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000);

test('xlsx: cells come back from shared strings and numbers, stored or deflated', () => {
  for (const deflate of [true, false]) {
    const book = readXlsx(makeXlsx([['Task', 'Start'], ['Login & SSO', serial('2026-11-02')]], { deflate }));
    assert.equal(book.sheet, 'Plan');
    assert.deepEqual(book.rows, [['Task', 'Start'], ['Login & SSO', serial('2026-11-02')]]);
  }
  assert.equal(excelDate(serial('2026-11-02')), '2026-11-02');
  assert.throws(() => readXlsx(Buffer.from('not a zip')), (error) => error.code === 'XLSX_UNREADABLE');
  assert.throws(() => readXlsx(makeXlsx([['a']]), { sheet: 'Nope' }), (error) => error.code === 'XLSX_SHEET_NOT_FOUND' && /Plan/.test(error.message));
});

test('W-11: import finds the header, reads dates in several forms, section rows become phases', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ael-tl-')));
  const file = path.join(dir, 'plan.xlsx');
  fs.writeFileSync(file, makeXlsx([
    ['Project plan', null, null, null, null],
    [null, null, null, null, null],
    ['No', 'Pekerjaan', 'Tanggal Mulai', 'Tanggal Selesai', 'PIC', 'Issue'],
    [null, 'Backend', null, null, null, null],
    [1, 'Invoice export API', serial('2026-11-02'), serial('2026-11-06'), 'Ega', '#197'],
    [2, 'Invoice export retry', '09/11/2026', '2026-11-12', null, 'https://gl.example.com/a/b/-/issues/198'],
    [null, 'Frontend', null, null, null, null],
    [3, 'Invoice page', '16 Nov 2026', '20 Agustus 2026', null, null],
    [4, 'No date yet', 'TBD', null, null, null]
  ]));
  const root = path.join(dir, 'repo');
  const result = timeline.importTimeline(root, file);
  assert.deepEqual(result.rows.map((row) => [row.task, row.start, row.end, row.card, row.phase, row.owner]), [
    ['Invoice export API', '2026-11-02', '2026-11-06', 197, 'Backend', 'Ega'],
    ['Invoice export retry', '2026-11-09', '2026-11-12', 198, 'Backend', null],
    ['Invoice page', '2026-08-20', '2026-11-16', null, 'Frontend', null]
  ]);
  assert.match(result.warnings.join('\n'), /ends before it starts; dates swapped/);
  assert.equal(result.source, 'plan.xlsx', 'only the file name is stored, not its path');
  assert.deepEqual(timeline.loadTimeline(root).rows.length, 3);
  assert.throws(() => timeline.importTimeline(root, path.join(dir, 'missing.xlsx')), (error) => error.code === 'TIMELINE_FILE_NOT_FOUND');
});

test('W-11: CSV with semicolons and quotes; a file without a usable header is refused with a fix', () => {
  const rows = timeline.parseCsv('Task;Start;End;Phase\n"Report, weekly";2026-11-02;2026-11-03;Ops\n');
  assert.deepEqual(rows[1], ['Report, weekly', '2026-11-02', '2026-11-03', 'Ops']);
  const built = timeline.buildTimeline({ rows, sheet: null }, { source: '/x/plan.csv' });
  assert.equal(built.rows[0].phase, 'Ops');
  assert.throws(() => timeline.buildTimeline({ rows: [['a', 'b'], ['1', '2']] }, { source: 'x.csv' }), (error) => error.code === 'TIMELINE_NO_HEADER' && /Task \| Start/.test(error.fix));
});

test('W-11: actuals from Runs linked by card are certain; title matches need confirmation; lateness counted', () => {
  const plan = { schemaVersion: 1, rows: [
    { id: 'r1', task: 'Invoice export API', start: '2026-11-02', end: '2026-11-06', card: 197 },
    { id: 'r2', task: 'Stock allocation memo weekly', start: '2026-11-09', end: '2026-11-10', card: null },
    { id: 'r3', task: 'Dashboard polish', start: '2026-12-01', end: '2026-12-05', card: null },
    { id: 'r4', task: 'Old migration cleanup', start: '2026-11-01', end: '2026-11-02', card: 5 }
  ] };
  const runs = [
    { runId: 'a', title: 'Retry export', card: { iid: 197 }, outcome: 'delivered', startedAt: '2026-11-03T02:00:00Z', endedAt: '2026-11-08T05:00:00Z' },
    { runId: 'b', title: '[BE] Weekly stock allocation memo', card: null, outcome: 'in_progress', startedAt: '2026-11-09T02:00:00Z', endedAt: null }
  ];
  const now = Date.parse('2026-11-20T00:00:00Z');
  const result = timeline.withActuals(plan, runs, { now });
  const by = Object.fromEntries(result.rows.map((row) => [row.id, row]));
  assert.equal(by.r1.status, 'done');
  assert.equal(by.r1.match, 'card');
  assert.equal(by.r1.needsConfirmation, false);
  assert.equal(by.r1.lateDays, 2, 'planned to end on the 6th, delivered on the 8th');
  assert.equal(by.r2.match, 'title');
  assert.equal(by.r2.needsConfirmation, true);
  assert.equal(by.r2.status, 'in_progress');
  assert.ok(by.r2.lateDays >= 9, 'still open ten days after its planned end');
  assert.equal(by.r3.status, 'not_started');
  assert.equal(by.r3.lateDays, 0, 'not due yet');
  assert.equal(by.r4.status, 'not_started');
  assert.ok(by.r4.lateDays > 0, 'due and not started is late');
  assert.deepEqual(result.counts, { total: 4, done: 1, in_progress: 0, not_started: 2, late: 2, unconfirmed: 1 }, 'a title match is not progress until confirmed');
  assert.equal(timeline.titleScore('Dashboard polish', 'Polish the dashboard'), 1);
  assert.equal(timeline.titleScore('Login', 'Login page'), 0, 'one word is not enough to match');
});

test('DA review: hostile or damaged .xlsx files fail fast with XLSX_UNREADABLE', () => {
  const unreadable = (error) => error.code === 'XLSX_UNREADABLE';
  // Replace the sheet XML in a stored (uncompressed) workbook, keeping its length.
  const withSheet = (body) => {
    const text = makeXlsx([['Task', 'Start', 'End', 'Pad']], { deflate: false }).toString('latin1');
    const start = text.indexOf('<?xml version="1.0"?><worksheet>');
    const end = text.indexOf('</worksheet>', start) + 12;
    assert.ok(body.length <= end - start, 'test sheet must fit in place');
    return Buffer.from(text.slice(0, start) + body.padEnd(end - start, ' ') + text.slice(end), 'latin1');
  };
  assert.equal(readXlsx(withSheet('<worksheet><sheetData><row r="4000000000"><c r="A1"><v>1</v></c></row></sheetData></worksheet>')).rows.length, 0, 'a huge row number is ignored, not allocated');
  assert.throws(() => readXlsx(withSheet('<worksheet><sheetData><row r="1"><c r="A1"><v>1</v>')), unreadable, 'an unclosed row');
  assert.throws(() => readXlsx(Buffer.concat([makeXlsx([['a']]).subarray(0, 40), Buffer.alloc(30)])), unreadable);
  const broken = makeXlsx([['a']]);
  broken.writeUInt32LE(0x7fffffff, broken.length - 6);
  assert.throws(() => readXlsx(broken), unreadable, 'an offset outside the file');
  assert.equal(excelDate(45000.75), '2023-03-15', 'a date with a time of 18:00 stays on its day');
  assert.equal(excelDate(1, { date1904: true }), '1904-01-02');
  assert.equal(timeline.toDate('2026'), null, 'a bare year is not an Excel date');
  assert.equal(timeline.toDate(1), null);
});
