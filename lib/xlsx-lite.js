'use strict';

// A small .xlsx reader with no dependencies: it opens the zip with zlib and
// reads cell values (shared strings, inline strings, numbers, booleans) from
// one worksheet. Formulas give their cached value. Styles are ignored, so a
// date arrives as its Excel serial number; callers convert known date
// columns with excelDate().

const zlib = require('zlib');

const MAX_ENTRY = 64 * 1024 * 1024;

function xlsxError(message) {
  return Object.assign(new Error(message), { code: 'XLSX_UNREADABLE' });
}

function zipEntries(buffer) {
  const need = (at, size) => {
    if (!Number.isInteger(at) || at < 0 || at + size > buffer.length) throw xlsxError('The .xlsx file is damaged (an offset points outside the file)');
  };
  let end = -1;
  for (let at = buffer.length - 22; at >= Math.max(0, buffer.length - 65_557); at -= 1) {
    if (buffer.readUInt32LE(at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw xlsxError('This is not an .xlsx file (no zip directory found)');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const entries = new Map();
  for (let index = 0; index < count; index += 1) {
    need(at, 46);
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw xlsxError('The .xlsx zip directory is damaged');
    const method = buffer.readUInt16LE(at + 10);
    const compressed = buffer.readUInt32LE(at + 20);
    const size = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    need(at + 46, nameLength);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    entries.set(name, { method, compressed, size, local });
    at += 46 + nameLength + extraLength + commentLength;
  }
  const read = (name) => {
    const entry = entries.get(name);
    if (!entry) return null;
    if (entry.size > MAX_ENTRY) throw xlsxError(`${name} is too large`);
    need(entry.local, 30);
    const start = entry.local + 30 + buffer.readUInt16LE(entry.local + 26) + buffer.readUInt16LE(entry.local + 28);
    need(start, entry.compressed);
    const data = buffer.subarray(start, start + entry.compressed);
    if (entry.method === 0) return data.toString('utf8');
    // maxOutputLength stops a zip bomb whose declared size is a lie.
    if (entry.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: MAX_ENTRY }).toString('utf8');
    throw xlsxError(`Unsupported zip compression in ${name}`);
  };
  return { names: [...entries.keys()], read };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    if (code[0] === '#') {
      const value = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(value) ? String.fromCodePoint(value) : match;
    }
    return ENTITIES[code] ?? match;
  });
}

const attr = (tag, name) => {
  const match = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return match ? decode(match[1]) : null;
};

// Yields the inner text of each <tag ...>...</tag> (or the head of a
// self-closing <tag .../>) by scanning forward with indexOf, so damaged or
// hostile XML costs linear time.
function* elements(xml, tag) {
  const open = `<${tag}`;
  let at = xml.indexOf(open);
  while (at >= 0) {
    const next = xml[at + open.length];
    if (next !== ' ' && next !== '>' && next !== '/' && next !== '\t' && next !== '\n' && next !== '\r') {
      at = xml.indexOf(open, at + 1);
      continue;
    }
    const headEnd = xml.indexOf('>', at);
    if (headEnd < 0) throw xlsxError(`The sheet XML is damaged (unclosed <${tag}>)`);
    const head = xml.slice(at, headEnd + 1);
    if (head.endsWith('/>')) {
      yield { head, body: '' };
      at = xml.indexOf(open, headEnd + 1);
      continue;
    }
    const close = xml.indexOf(`</${tag}>`, headEnd);
    if (close < 0) throw xlsxError(`The sheet XML is damaged (unclosed <${tag}>)`);
    yield { head, body: xml.slice(headEnd + 1, close) };
    at = xml.indexOf(open, close + tag.length + 3);
  }
}

const texts = (xml) => [...elements(xml, 't')].map((item) => decode(item.body)).join('');

function columnIndex(ref) {
  const letters = String(ref).match(/^[A-Z]+/i);
  if (!letters) return -1;
  let index = 0;
  for (const letter of letters[0].toUpperCase()) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

function sheetsOf(zip) {
  const workbook = zip.read('xl/workbook.xml');
  if (!workbook) throw xlsxError('The file has no workbook (xl/workbook.xml)');
  const rels = zip.read('xl/_rels/workbook.xml.rels') || '';
  const targets = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((match) => [attr(match[0], 'Id'), attr(match[0], 'Target')]));
  return [...workbook.matchAll(/<sheet\b[^>]*\/?>/g)].map((match) => {
    const target = targets.get(attr(match[0], 'r:id')) || '';
    const file = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    return { name: attr(match[0], 'name'), file };
  });
}

const MAX_ROW = 50_000;

// readXlsx(buffer, { sheet }) -> { sheet, sheets, date1904, rows: (string|number|boolean|null)[][] }
// Any failure of a damaged file surfaces as XLSX_UNREADABLE.
function readXlsx(buffer, options = {}) {
  try {
    return readUnsafe(buffer, options);
  } catch (error) {
    if (error.code === 'XLSX_UNREADABLE' || error.code === 'XLSX_SHEET_NOT_FOUND') throw error;
    throw xlsxError(`The .xlsx file is damaged (${error.code || error.message})`);
  }
}

function readUnsafe(buffer, { sheet = null } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw xlsxError('This is not an .xlsx file');
  const zip = zipEntries(buffer);
  const sheets = sheetsOf(zip);
  if (!sheets.length) throw xlsxError('The workbook has no sheets');
  const chosen = sheet ? sheets.find((item) => item.name.toLowerCase() === String(sheet).toLowerCase()) : sheets[0];
  if (!chosen) throw Object.assign(xlsxError(`No sheet named "${sheet}"; sheets: ${sheets.map((item) => item.name).join(', ')}`), { code: 'XLSX_SHEET_NOT_FOUND' });
  const date1904 = /<workbookPr\b[^>]*\bdate1904="(?:1|true)"/.test(zip.read('xl/workbook.xml') || '');
  const shared = [...elements(zip.read('xl/sharedStrings.xml') || '', 'si')].map((item) => texts(item.body));
  const xml = zip.read(chosen.file);
  if (xml === null) throw xlsxError(`Sheet "${chosen.name}" is missing from the file`);
  const found = [];
  for (const row of elements(xml, 'row')) {
    const number = Number(attr(row.head, 'r')) || (found.length ? found[found.length - 1].number + 1 : 1);
    if (!Number.isInteger(number) || number < 1) throw xlsxError('The sheet has an invalid row number');
    // A plan lives in the first rows; anything past MAX_ROW is ignored.
    if (number > MAX_ROW) break;
    const cells = [];
    for (const cell of elements(row.body, 'c')) {
      const ref = attr(cell.head, 'r');
      const type = attr(cell.head, 't');
      const raw = (() => {
        const v = [...elements(cell.body, 'v')][0];
        return v ? v.body : undefined;
      })();
      let value = null;
      if (type === 's') value = raw !== undefined ? shared[Number(raw)] ?? null : null;
      else if (type === 'inlineStr') value = texts(cell.body);
      else if (type === 'str' || type === 'e') value = raw !== undefined ? decode(raw) : null;
      else if (type === 'b') value = raw === '1';
      else if (raw !== undefined && raw !== '') value = Number(raw);
      const index = ref ? columnIndex(ref) : cells.length;
      if (index >= 0 && index < 500) cells[index] = value;
    }
    found.push({ number, cells: Array.from(cells, (value) => (value === undefined ? null : value)) });
  }
  const last = found.length ? Math.max(...found.map((item) => item.number)) : 0;
  const rows = Array.from({ length: last }, () => []);
  for (const item of found) rows[item.number - 1] = item.cells;
  return { sheet: chosen.name, sheets: sheets.map((item) => item.name), date1904, rows };
}

// Excel serial day -> 'YYYY-MM-DD'. The time of day is dropped (floor), so
// 45000.75 (18:00) stays on its own day. date1904 workbooks (old Mac Excel)
// count from 1904-01-01.
function excelDate(serial, { date1904 = false } = {}) {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return new Date(base + Math.floor(serial + 1e-9) * 86_400_000).toISOString().slice(0, 10);
}

module.exports = { readXlsx, excelDate, columnIndex, zipEntries };
