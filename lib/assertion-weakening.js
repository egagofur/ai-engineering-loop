'use strict';

// #216: weakening a test without deleting a line. The C-11 integrity scan
// counts assertion lines, so these pass it unnoticed:
//   expect(total(2)).toBe(20)            -> expect(total(2)).toBe(19)
//   assert.strictEqual(r.status, 403)    -> assert.ok(r.status >= 400)
//   expect(fn).toThrow(RangeError)       -> expect(fn).toThrow()
//   __snapshots__/x.snap rewritten to match the new output
// The parser is deliberately small: it reads one assertion per line in the
// common JS, Python and Go styles and gives up (null) on anything else.

const STRICT = new Set([
  'toBe', 'toEqual', 'toStrictEqual', 'toHaveBeenCalledWith', 'toHaveBeenLastCalledWith', 'toHaveBeenNthCalledWith',
  'toHaveLength', 'toHaveProperty', 'toMatchInlineSnapshot', 'toThrow', 'toThrowError', 'rejects.toThrow',
  'strictEqual', 'deepStrictEqual', 'equal', 'deepEqual', 'equals', 'same', 'is', 'throws', 'rejects',
  'assertEqual', 'assertEquals', 'assertDictEqual', 'assertListEqual', 'assertRaises', 'assertIs',
  'Equal', 'EqualValues', 'Exactly', 'ErrorIs', 'Len', '=='
]);
const WEAK = new Set([
  'ok', 'truthy', 'toBeTruthy', 'toBeDefined', 'not.toBeNull', 'not.toBeUndefined', 'toBeGreaterThan', 'toBeGreaterThanOrEqual',
  'toBeLessThan', 'toBeLessThanOrEqual', 'toHaveBeenCalled', 'toMatchObject', 'toContain', 'toBeInstanceOf', 'toMatch',
  'assertTrue', 'assertIsNotNone', 'assertIn', 'assertGreater', 'assertGreaterEqual', 'assertLess',
  'True', 'NotNil', 'NotEmpty', 'Error', 'Contains', 'Greater', 'GreaterOrEqual', 'Less',
  'assert'
]);
// Matchers whose arguments narrow what passes: dropping them loosens the check.
const ARG_NARROWS = new Set(['toThrow', 'toThrowError', 'rejects.toThrow', 'throws', 'rejects', 'assertRaises', 'Error', 'ErrorIs']);

const squash = (text) => String(text || '').replace(/\s+/g, '').replace(/;$/, '');

// Text inside the bracket that opens at `start`; null when unbalanced.
function balanced(text, start) {
  const open = text[start];
  const close = { '(': ')', '[': ']', '{': '}' }[open];
  let depth = 0;
  let quote = null;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return { inner: text.slice(start + 1, i), end: i };
    }
  }
  return null;
}

// Top-level comma split.
function splitArgs(text) {
  const out = [];
  let depth = 0;
  let quote = null;
  let current = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      current += ch;
      if (ch === '\\') { current += text[i + 1] || ''; i += 1; } else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    if ('([{'.includes(ch)) depth += 1;
    if (')]}'.includes(ch)) depth -= 1;
    if (ch === ',' && depth === 0) { out.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

// { subject, matcher, expected } or null.
function parseAssertion(line) {
  const text = String(line || '').trim();
  // expect(subject)[.not][.resolves|.rejects].matcher(args)
  let at = text.search(/\bexpect\s*\(/);
  if (at !== -1) {
    const open = text.indexOf('(', at);
    const subject = balanced(text, open);
    if (!subject) return null;
    const rest = text.slice(subject.end + 1);
    const chain = rest.match(/^((?:\s*\.\s*(?:not|resolves|rejects))*)\s*\.\s*(\w+)\s*\(/);
    if (!chain) return null;
    const prefix = chain[1].replace(/\s|\./g, ' ').trim().split(/\s+/).filter(Boolean);
    const matcher = [...prefix.filter((word) => word !== 'resolves'), chain[2]].join('.');
    const args = balanced(rest, rest.indexOf('(', chain[0].length - 1));
    return { subject: squash(subject.inner), matcher, expected: squash(args ? args.inner : '') };
  }
  // Python: assert a == b / assert a
  let match = text.match(/^assert\s+(.+?)\s*(==|is)\s*(.+?)(?:,\s*['"].*)?$/);
  if (match && !/^\(/.test(match[1])) return { subject: squash(match[1]), matcher: '==', expected: squash(match[3]) };
  match = text.match(/^assert\s+(?!\()(.+?)(?:,\s*['"].*)?$/);
  if (match) return { subject: squash(match[1]), matcher: 'assert', expected: '' };
  // assert.fn(...), t.fn(...), self.assertX(...), assert.Equal(t, ...), require.Equal(t, ...)
  match = text.match(/\b(assert|t|self|require|tap)\s*\.\s*(\w+)\s*\(/);
  if (match) {
    const args = balanced(text, text.indexOf('(', match.index + match[0].length - 1));
    if (!args) return null;
    let parts = splitArgs(args.inner);
    const matcher = match[2];
    if ((match[1] === 'assert' || match[1] === 'require') && parts[0] === 't' && /^[A-Z]/.test(matcher)) {
      // testify: Equal(t, expected, actual)
      parts = parts.slice(1);
      return parts.length >= 2
        ? { subject: squash(parts[1]), matcher, expected: squash(parts[0]) }
        : { subject: squash(parts[0]), matcher, expected: '' };
    }
    if (!parts.length) return null;
    return { subject: squash(parts[0]), matcher, expected: squash(parts.slice(1).join(',')) };
  }
  return null;
}

const SNAPSHOT_FILE = /(^|\/)__snapshots__\/|\.snap$|\.ambr$|\.approved\.[^/]+$/;

// Findings-to-be for one parsed diff file: [{ kind, line, removed, added }].
function weakenedAssertions(file) {
  const removed = file.removed.map((item) => ({ ...item, parsed: parseAssertion(item.text) })).filter((item) => item.parsed);
  const added = file.added.map((item) => ({ ...item, parsed: parseAssertion(item.text) })).filter((item) => item.parsed);
  const used = new Set();
  const out = [];
  for (const old of removed) {
    const p = old.parsed;
    if (!STRICT.has(p.matcher) || !p.subject) continue;
    // The same assertion is still there (moved or reformatted): nothing lost.
    if (added.some((item) => item.parsed.subject === p.subject && item.parsed.matcher === p.matcher && item.parsed.expected === p.expected)) continue;
    const sameCheck = added.find((item) => !used.has(item) && item.parsed.subject === p.subject && item.parsed.matcher === p.matcher);
    if (sameCheck) {
      used.add(sameCheck);
      if (ARG_NARROWS.has(p.matcher) && p.expected && !sameCheck.parsed.expected) {
        out.push({ kind: 'loosened', line: sameCheck.line, removed: old.text, added: sameCheck.text });
      } else if (p.expected && sameCheck.parsed.expected && p.expected !== sameCheck.parsed.expected) {
        out.push({ kind: 'expected-changed', line: sameCheck.line, removed: old.text, added: sameCheck.text, value: sameCheck.parsed.expected });
      }
      continue;
    }
    // A strict check on this subject is still made somewhere in the added lines.
    if (added.some((item) => STRICT.has(item.parsed.matcher) && item.parsed.subject === p.subject)) continue;
    const weaker = added.find((item) => !used.has(item) && WEAK.has(item.parsed.matcher)
      && (item.parsed.subject === p.subject || item.parsed.subject.includes(p.subject)));
    if (weaker) {
      used.add(weaker);
      out.push({ kind: 'loosened', line: weaker.line, removed: old.text, added: weaker.text });
    }
  }
  return out;
}

function isRewrittenSnapshot(file) {
  return SNAPSHOT_FILE.test(file.path) && !file.created && !file.deleted && file.removed.length > 0;
}

module.exports = { parseAssertion, weakenedAssertions, isRewrittenSnapshot, SNAPSHOT_FILE };
