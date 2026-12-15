'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { mergeVerificationMd } = require('../lib/verification-merge.js');

const TEMPLATE = [
  '# Project Verification Commands',
  '',
  '## Discovered Verification Commands',
  '- **test_unit**: `npm test`',
  '',
  '## Verification Protocol',
  '- New protocol line.',
  '',
  '## Fail-once proof',
  '- **fail_once**: T2',
  '- Explanation text.',
  ''
].join('\n');

test('keeps the user command section and settings, takes the template text, keeps user-only sections', () => {
  const mine = [
    '# Project Verification Commands',
    '',
    '## Discovered Verification Commands',
    '- **build**: `./gradlew assembleDebug`',
    '',
    '- **test_related**: `yarn jest {files}`',
    '',
    '## Verification Protocol',
    '- Old protocol line.',
    '',
    '## Fail-once proof',
    '- **fail_once**: off',
    '',
    '## Team notes',
    '- Keep me.',
    ''
  ].join('\n');
  const merged = mergeVerificationMd(mine, TEMPLATE);
  assert.match(merged, /- \*\*build\*\*: `\.\/gradlew assembleDebug`\n\n- \*\*test_related\*\*/);
  assert.doesNotMatch(merged, /npm test/);
  assert.match(merged, /- New protocol line\./);
  assert.doesNotMatch(merged, /Old protocol line/);
  assert.match(merged, /- \*\*fail_once\*\*: off\n- Explanation text\./);
  assert.match(merged, /## Team notes\n- Keep me\.\n$/);
});

test('a file that already matches the template text merges to itself', () => {
  const mine = TEMPLATE.replace('`npm test`', '`yarn test`');
  assert.strictEqual(mergeVerificationMd(mine, TEMPLATE), mine);
});

test('a file without a command section takes the template commands', () => {
  const mine = '# Project Verification Commands\n\n## Verification Protocol\n- Old.\n';
  assert.match(mergeVerificationMd(mine, TEMPLATE), /\*\*test_unit\*\*: `npm test`/);
});
