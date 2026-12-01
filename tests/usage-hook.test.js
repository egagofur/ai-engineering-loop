'use strict';

// S-02 (JF-02): `hooks install` adds a best-effort SubagentStop usage hook;
// status reports it; uninstall removes only ours.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { installHooks, uninstallHooks, hooksStatus, USAGE_COMMAND } = require('../lib/guard-hooks.js');

test('install adds the usage hook once, status shows it, uninstall keeps foreign hooks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-usage-hook-'));
  const settings = path.join(root, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, JSON.stringify({ hooks: { SubagentStop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }));
  assert.strictEqual(hooksStatus(root).usageHook, false);
  installHooks(root);
  installHooks(root);
  const after = JSON.parse(fs.readFileSync(settings, 'utf8'));
  const commands = after.hooks.SubagentStop.flatMap((entry) => entry.hooks.map((hook) => hook.command));
  assert.deepStrictEqual(commands.filter((command) => command === USAGE_COMMAND).length, 1);
  assert.ok(commands.includes('echo mine'));
  assert.match(USAGE_COMMAND, /budget record --from-transcript/);
  assert.match(USAGE_COMMAND, /\|\| true$/, 'never blocks the agent');
  assert.strictEqual(hooksStatus(root).usageHook, true);
  uninstallHooks(root);
  const removed = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.deepStrictEqual(removed.hooks.SubagentStop.flatMap((entry) => entry.hooks.map((hook) => hook.command)), ['echo mine']);
  assert.strictEqual(hooksStatus(root).usageHook, false);
  assert.strictEqual(hooksStatus(root).installed, false);
});
