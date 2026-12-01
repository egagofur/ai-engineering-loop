'use strict';

// R-08: frozen features keep their code but leave the agent skill.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FROZEN = ['specbook', 'timeline', 'feature-map scaffold', 'debt close', 'learn promote', 'measurement record', 'driver scaffold', 'recipe clone', 'spike record'];

test('the loop skill and its everyday references name no frozen command', () => {
  const files = ['skill-src/ael/SKILL.template.md', ...['loop-commands', 'loop-goal', 'loop-maker', 'loop-verify', 'loop-review', 'loop-judge', 'loop-deliver'].map((name) => `skill-src/ael/references/${name}.md`)];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const command of FROZEN) assert.ok(!text.includes(command), `${rel} names frozen \`${command}\``);
  }
});

test('frozen commands still exist in the CLI', () => {
  const bin = fs.readFileSync(path.join(ROOT, 'bin', 'ai-engineering-loop.js'), 'utf8');
  for (const command of ['specbook', 'timeline', 'feature-map', 'debt', 'driver', 'spike', 'measurement', 'recipe']) {
    assert.match(bin, new RegExp(`case '${command}':`), command);
  }
});
