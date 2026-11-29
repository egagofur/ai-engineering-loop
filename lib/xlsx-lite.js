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
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw xlsxError('The .xlsx zip directory is damaged');
    const method = buffer.readUInt16LE(at + 10);
    const compressed = buffer.readUInt32LE(at + 20);
    const size = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    entries.set(name, { method, compressed, size, local });
    at += 46 + nameLength + extraLength + commentLength;
  }
  const read = (name) => {
    const entry = entries.get(name);
    if (!entry) return null;
    if (entry.size > MAX_ENTRY) throw xlsxError(`${name} is too large`);
    const start = entry.local + 30 + buffer.readUInt16LE(entry.local + 26) + buffer.readUInt16LE(entry.local + 28);
    const data = buffer.subarray(start, start + entry.compressed);
    if (entry.method === 0) return data.toString('utf8');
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

const texts = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((match) => decode(match[1])).join('');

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

// readXlsx(buffer, { sheet }) -> { sheet, sheets, rows: string|number|boolean|null[][] }
function readXlsx(buffer, { sheet = null } = {}) {
  const zip = zipEntries(buffer);
  const sheets = sheetsOf(zip);
  if (!sheets.length) throw xlsxError('The workbook has no sheets');
  const chosen = sheet ? sheets.find((item) => item.name.toLowerCase() === String(sheet).toLowerCase()) : sheets[0];
  if (!chosen) throw Object.assign(xlsxError(`No sheet named "${sheet}"; sheets: ${sheets.map((item) => item.name).join(', ')}`), { code: 'XLSX_SHEET_NOT_FOUND' });
  const shared = [...(zip.read('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) => texts(match[1]));
  const xml = zip.read(chosen.file);
  if (xml === null) throw xlsxError(`Sheet "${chosen.name}" is missing from the file`);
  const rows = [];
  for (const row of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const number = Number(attr(`<row${row[1]}>`, 'r')) || rows.length + 1;
    const cells = [];
    for (const cell of row[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const head = `<c${cell[1]}>`;
      const ref = attr(head, 'r');
      const type = attr(head, 't');
      const body = cell[2] || '';
      const raw = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let value = null;
      if (type === 's') value = raw !== undefined ? shared[Number(raw)] ?? null : null;
      else if (type === 'inlineStr') value = texts(body);
      else if (type === 'str' || type === 'e') value = raw !== undefined ? decode(raw) : null;
      else if (type === 'b') value = raw === '1';
      else if (raw !== undefined && raw !== '') value = Number(raw);
      const index = ref ? columnIndex(ref) : cells.length;
      if (index >= 0 && index < 500) cells[index] = value;
    }
    rows[number - 1] = Array.from(cells, (value) => (value === undefined ? null : value));
  }
  return { sheet: chosen.name, sheets: sheets.map((item) => item.name), rows: Array.from(rows, (row) => row || []) };
}

// Excel serial day (1900 date system) -> 'YYYY-MM-DD'.
function excelDate(serial) {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.round(serial) * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

module.exports = { readXlsx, excelDate, columnIndex, zipEntries };
