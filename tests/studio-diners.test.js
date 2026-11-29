'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { DINERS_FILE, FALLBACK_DINERS, MAX_DINERS, defaultDiners, parseDiners, studioDiners, validDiners } = require('../lib/studio/diners.js');

const studio = path.join(__dirname, '..', 'studio');

test('the shipped diners file holds the valid default diners and is an allowlisted asset', () => {
  const shipped = JSON.parse(fs.readFileSync(DINERS_FILE, 'utf8'));
  assert.deepStrictEqual(validDiners(shipped), shipped, 'every shipped entry passes validation');
  assert.ok(shipped.length >= 1 && shipped.length <= MAX_DINERS);
  assert.deepStrictEqual(shipped, [{ name: 'Matt Pocock', note: 'Skills For Real Engineers' }, { name: 'Claude', note: 'Loop engineering' }]);
  assert.deepStrictEqual(defaultDiners(), shipped);
  const server = fs.readFileSync(path.join(__dirname, '..', 'lib', 'studio-server.js'), 'utf8');
  assert.ok(server.includes("['/diners.json', 'diners.json']"));
  const { appAssets } = require('../lib/studio-server.js');
  assert.equal(appAssets().get('/diners.json'), 'diners.json');
});

test('a missing or invalid diners file leaves only generic, unnamed seats', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-diners-'));
  const broken = path.join(dir, 'diners.json');
  fs.writeFileSync(broken, '{not json');
  assert.deepStrictEqual(FALLBACK_DINERS, []);
  assert.deepStrictEqual(defaultDiners(broken), []);
  fs.writeFileSync(broken, JSON.stringify([{ name: '' }, 5, { name: 'Ok', note: 7 }]));
  assert.deepStrictEqual(defaultDiners(broken), [{ name: 'Ok' }]);
  assert.deepStrictEqual(defaultDiners(path.join(dir, 'missing.json')), []);
});

test('studio.diners in the local config overrides the defaults after validation', () => {
  const long = 'x'.repeat(41);
  const config = {
    studio: {
      diners: [
        { name: '  Ada\nLovelace ', note: 'Debugging the menu' },
        { name: long },
        { name: 'Grace', note: 'n'.repeat(61) },
        { name: '<b>Linus</b>' },
        'nope',
        null,
        { note: 'no name' },
        { name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }, { name: 'E' }
      ]
    }
  };
  const diners = parseDiners(config);
  assert.equal(diners.length, MAX_DINERS);
  assert.deepStrictEqual(diners.slice(0, 3), [{ name: 'Ada Lovelace', note: 'Debugging the menu' }, { name: 'Grace' }, { name: '<b>Linus</b>' }]);
  assert.deepStrictEqual(studioDiners(config).customDiners, true);
  assert.deepStrictEqual(parseDiners({}), []);
  assert.deepStrictEqual(parseDiners({ studio: { diners: 'Ada' } }), []);
  const fallback = studioDiners({ studio: { diners: [{ name: '' }] } });
  assert.equal(fallback.customDiners, false);
  assert.deepStrictEqual(fallback.diners.map((diner) => diner.name), ['Matt Pocock', 'Claude']);
});
