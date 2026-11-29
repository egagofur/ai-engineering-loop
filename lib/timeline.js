'use strict';

// Project timeline (W-11): import a plan from .xlsx or .csv into
// .ai-engineering-loop/timeline.json, then lay actuals from linked Runs next
// to it. Rows linked by card number are certain; rows matched by title are
// marked "needs confirmation".

const fs = require('fs');
const path = require('path');
const { readXlsx, excelDate } = require('./xlsx-lite.js');

const MAX_ROWS = 2000;
const MAX_FILE = 32 * 1024 * 1024;

function timelineError(message, code, fix) {
  return Object.assign(new Error(message), { code, fix });
}

// --- reading files -------------------------------------------------------

function parseCsv(text) {
  const source = String(text).replace(/^﻿/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] || '';
  const delimiter = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : (firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((items) => items.map((value) => (value.trim() === '' ? null : value.trim())));
}

function readTable(file, { sheet = null } = {}) {
  const ext = path.extname(file).toLowerCase();
  let buffer;
  try {
    if (fs.statSync(file).size > MAX_FILE) throw timelineError('The plan file is larger than 32 MB', 'TIMELINE_FILE_TOO_LARGE', 'Save only the plan sheet as .xlsx or .csv');
    buffer = fs.readFileSync(file);
  } catch (error) {
    if (error.code === 'TIMELINE_FILE_TOO_LARGE') throw error;
    throw timelineError(`File not found: ${file}`, 'TIMELINE_FILE_NOT_FOUND', 'Give the path of the .xlsx or .csv plan');
  }
  if (ext === '.xlsx' || ext === '.xlsm') return { ...readXlsx(buffer, { sheet }), kind: 'xlsx' };
  if (ext === '.csv' || ext === '.tsv' || ext === '.txt') return { sheet: null, sheets: [], rows: parseCsv(buffer.toString('utf8')), kind: 'csv' };
  throw timelineError(`Unsupported file type ${ext || '(none)'}`, 'TIMELINE_FILE_TYPE', 'Save the plan as .xlsx or .csv');
}

// --- columns -------------------------------------------------------------

const norm = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9#]+/g, ' ').trim();

const HEADERS = {
  task: ['task', 'task name', 'name', 'title', 'activity', 'activities', 'item', 'feature', 'deliverable', 'pekerjaan', 'aktivitas', 'kegiatan', 'tugas', 'nama task', 'deskripsi', 'description'],
  start: ['start', 'start date', 'plan start', 'planned start', 'begin', 'mulai', 'tanggal mulai', 'tgl mulai', 'from'],
  end: ['end', 'end date', 'finish', 'finish date', 'plan end', 'planned end', 'due', 'due date', 'deadline', 'target', 'target date', 'selesai', 'tanggal selesai', 'tgl selesai', 'to'],
  owner: ['owner', 'pic', 'assignee', 'person', 'developer', 'penanggung jawab', 'resource'],
  card: ['card', 'issue', 'ticket', 'gitlab', 'iid', '#', 'issue id', 'card id', 'no issue'],
  phase: ['phase', 'epic', 'milestone', 'module', 'modul', 'fase', 'sprint', 'group', 'section', 'kategori', 'category']
};

function mapHeader(row) {
  const columns = {};
  (row || []).forEach((value, index) => {
    const name = norm(value);
    if (!name) return;
    for (const [field, names] of Object.entries(HEADERS)) {
      if (columns[field] === undefined && names.includes(name)) columns[field] = index;
    }
  });
  return columns;
}

function findHeader(rows) {
  for (let index = 0; index < Math.min(rows.length, 15); index += 1) {
    const columns = mapHeader(rows[index]);
    if (columns.task !== undefined && (columns.start !== undefined || columns.end !== undefined)) return { index, columns };
  }
  return null;
}

// --- values --------------------------------------------------------------

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, agt: 8, agus: 8, sep: 9, sept: 9, oct: 10, okt: 10, nov: 11, dec: 12, des: 12 };
const pad = (number) => String(number).padStart(2, '0');

// Plans are dated 1990-2100; anything else is a stray number, not a date.
function validDate(year, month, day) {
  if (year < 1990 || year > 2100) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? `${year}-${pad(month)}-${pad(day)}` : null;
}

// 'YYYY-MM-DD' from an Excel serial, ISO text, dd/mm/yyyy (day first, as
// written in Indonesia), or "12 Nov 2026" / "12 Agustus 2026".
function toDate(value, { date1904 = false } = {}) {
  if (value === null || value === undefined || value === '') return null;
  const inRange = (iso) => (iso && iso >= '1990-01-01' && iso <= '2100-12-31' ? iso : null);
  if (typeof value === 'number') return inRange(excelDate(value, { date1904 }));
  const text = String(value).trim();
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) return validDate(Number(match[1]), Number(match[2]), Number(match[3]));
  match = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (match) {
    const year = Number(match[3]) < 100 ? 2000 + Number(match[3]) : Number(match[3]);
    return validDate(year, Number(match[2]), Number(match[1]));
  }
  match = text.match(/^(?:[a-z]+,?\s+)?(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})$/i);
  if (match) {
    const month = MONTHS[match[2].toLowerCase().slice(0, 4)] || MONTHS[match[2].toLowerCase().slice(0, 3)];
    return month ? validDate(Number(match[3]), month, Number(match[1])) : null;
  }
  if (/^\d+(\.\d+)?$/.test(text)) return inRange(excelDate(Number(text), { date1904 }));
  return null;
}

function toCard(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isInteger(value) && value > 0 ? value : null;
  const text = String(value);
  const match = text.match(/\/issues\/(\d+)/) || text.match(/^#?\s*(\d+)$/) || text.match(/#(\d+)/);
  return match ? Number(match[1]) : null;
}

const text = (value) => (value === null || value === undefined ? null : String(value).replace(/\s+/g, ' ').trim().slice(0, 300) || null);

// importTimeline(file) -> the object written to timeline.json
function buildTimeline(table, { source }) {
  const header = findHeader(table.rows);
  if (!header) throw timelineError('No header row with a task column and a start or end date column was found in the first 15 rows', 'TIMELINE_NO_HEADER', 'Name the columns, e.g. Task | Start | End | PIC | Issue | Phase');
  const { columns } = header;
  const rows = [];
  const warnings = [];
  let phase = null;
  for (let index = header.index + 1; index < table.rows.length && rows.length < MAX_ROWS; index += 1) {
    const cells = table.rows[index] || [];
    const pick = (field) => (columns[field] === undefined ? null : cells[columns[field]]);
    const task = text(pick('task'));
    const start = toDate(pick('start'), { date1904: table.date1904 });
    const end = toDate(pick('end'), { date1904: table.date1904 });
    if (columns.phase !== undefined && text(pick('phase'))) phase = text(pick('phase'));
    if (!task) continue;
    // A row with a name and no dates is a section heading in many plans.
    if (!start && !end && columns.phase === undefined) {
      phase = task;
      continue;
    }
    if (!start && !end) {
      warnings.push(`Row ${index + 1}: "${task}" has no start or end date; skipped`);
      continue;
    }
    const row = { id: `r${index + 1}`, task, start: start || end, end: end || start, owner: text(pick('owner')), card: toCard(pick('card')), phase };
    if (row.end < row.start) {
      warnings.push(`Row ${index + 1}: "${task}" ends before it starts; dates swapped`);
      [row.start, row.end] = [row.end, row.start];
    }
    rows.push(row);
  }
  if (!rows.length) throw timelineError('No plan rows with dates were found under the header', 'TIMELINE_EMPTY', 'Check that the date columns hold dates');
  return {
    schemaVersion: 1,
    importedAt: new Date().toISOString(),
    source: path.basename(source),
    sheet: table.sheet || null,
    columns: Object.keys(columns),
    rows,
    warnings: warnings.slice(0, 50)
  };
}

function timelinePath(root) {
  return path.join(root, '.ai-engineering-loop', 'timeline.json');
}

function importTimeline(root, file, { sheet = null } = {}) {
  const timeline = buildTimeline(readTable(file, { sheet }), { source: file });
  const target = timelinePath(root);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(timeline, null, 2)}\n`);
  fs.renameSync(temp, target);
  return timeline;
}

function loadTimeline(root) {
  try {
    const timeline = JSON.parse(fs.readFileSync(timelinePath(root), 'utf8'));
    return timeline && timeline.schemaVersion === 1 && Array.isArray(timeline.rows) ? timeline : null;
  } catch {
    return null;
  }
}

// --- plan vs actual ------------------------------------------------------

const STOP = new Set(['the', 'and', 'for', 'with', 'dan', 'yang', 'untuk', 'dengan', 'pada', 'dari', 'add', 'fix', 'be', 'fe', 'api', 'page', 'halaman']);
const words = (value) => [...new Set(norm(value).split(' ').filter((word) => word.length >= 3 && !STOP.has(word) && !/^\d+$/.test(word)))];

function titleScore(task, title) {
  const wanted = words(task);
  if (wanted.length < 2) return 0;
  const have = new Set(words(title));
  const shared = wanted.filter((word) => have.has(word)).length;
  return shared >= 2 ? shared / wanted.length : 0;
}

const DAY = 86_400_000;
const day = (iso) => Date.parse(`${iso}T00:00:00`);

// withActuals(timeline, runs, { now }) -> rows with { actual, status, late, match }
function withActuals(timeline, runs = [], { now = Date.now() } = {}) {
  // Runs linked to a planned card by number are taken; the rest may be
  // matched by title, each Run to the one row it fits best.
  const planned = new Set(timeline.rows.map((row) => row.card).filter(Boolean));
  const pool = runs.filter((run) => !(run.card && planned.has(Number(run.card.iid))));
  const bestRow = new Map();
  for (const run of pool) {
    let best = null;
    for (const row of timeline.rows) {
      if (row.card && runs.some((other) => other.card && Number(other.card.iid) === row.card)) continue;
      const score = titleScore(row.task, run.title || run.task);
      if (score >= 0.6 && (!best || score > best.score)) best = { id: row.id, score };
    }
    if (best) bestRow.set(run, best.id);
  }
  const rows = timeline.rows.map((row) => {
    let linked = [];
    let match = null;
    if (row.card) {
      linked = runs.filter((run) => run.card && Number(run.card.iid) === row.card);
      if (linked.length) match = 'card';
    }
    if (!linked.length) {
      linked = pool.filter((run) => bestRow.get(run) === row.id);
      if (linked.length) match = 'title';
    }
    const starts = linked.map((run) => Date.parse(run.startedAt)).filter(Number.isFinite);
    const open = linked.some((run) => run.outcome === 'in_progress');
    const delivered = linked.filter((run) => run.outcome === 'delivered');
    const ends = delivered.map((run) => Date.parse(run.endedAt)).filter(Number.isFinite);
    const status = !linked.length ? 'not_started' : delivered.length && !open ? 'done' : 'in_progress';
    const actual = starts.length ? { start: new Date(Math.min(...starts)).toISOString(), end: status === 'done' && ends.length ? new Date(Math.max(...ends)).toISOString() : null } : null;
    const planEnd = day(row.end) + DAY;
    const finish = actual && actual.end ? Date.parse(actual.end) : now;
    const lateDays = finish > planEnd && (status !== 'done' || actual.end) ? Math.ceil((finish - planEnd) / DAY) : 0;
    const due = status !== 'done' && now > planEnd;
    return { ...row, runs: linked.map((run) => ({ runId: run.runId, title: run.title, outcome: run.outcome, projectId: run.projectId })), match, needsConfirmation: match === 'title', status, actual, lateDays: status === 'not_started' && !due ? 0 : lateDays };
  });
  // Rows matched only by title are not counted as progress until confirmed.
  const counts = { total: rows.length, done: 0, in_progress: 0, not_started: 0, late: 0, unconfirmed: 0 };
  for (const row of rows) {
    if (row.needsConfirmation) {
      counts.unconfirmed += 1;
      continue;
    }
    counts[row.status] += 1;
    if (row.lateDays > 0) counts.late += 1;
  }
  return { ...timeline, rows, counts };
}

module.exports = { parseCsv, readTable, mapHeader, findHeader, toDate, toCard, buildTimeline, importTimeline, loadTimeline, timelinePath, withActuals, titleScore };
