'use strict';

// Agents guess doc names from gate errors (fail_once, mutate); a guess should
// land on the right doc or name it, not cost a `docs list` detour.

const test = require('node:test');
const assert = require('node:assert');
const { readDoc } = require('../lib/docs.js');

test('docs resolves names agents guess from fail_once errors', () => {
  for (const name of ['fail-once', 'fail_once', 'mutate', 'mutation']) {
    assert.strictEqual(readDoc(name).name, 'proof-ledger', name);
  }
});

test('an unknown doc name suggests close matches', () => {
  assert.throws(() => readDoc('proof-rules'), (err) => {
    assert.strictEqual(err.code, 'UNKNOWN_DOC');
    assert.match(err.message, /Did you mean: [^?]*proof-ledger/);
    return true;
  });
});
