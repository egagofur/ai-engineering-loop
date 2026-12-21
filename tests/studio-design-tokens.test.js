'use strict';

// Studio design guard (studio/DESIGN.md §2): colours live only in tokens.css,
// the dark theme overrides the same tokens, motion is gated for reduced motion.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'studio', file), 'utf8');

test('styles.css has no raw colours and uses only defined tokens', () => {
  const css = read('styles.css');
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g), null);
  assert.doesNotMatch(css, /\b(rgba?|hsla?|oklch|oklab|lab|lch)\(/);
  const tokens = read('tokens.css');
  const used = new Set([...css.matchAll(/var\(--([a-z0-9-]+)/g)].map((match) => match[1]));
  const defined = new Set([...tokens.matchAll(/--([a-z0-9-]+):/g), ...css.matchAll(/--([a-z0-9-]+):/g)].map((match) => match[1]));
  assert.deepEqual([...used].filter((name) => !defined.has(name) && name !== 'f'), []);
});

test('tokens: white canvas, grey sidebar, white cards, AEL orange primary with ink text, six stage colours, full dark override', () => {
  const tokens = read('tokens.css');
  for (const [name, value] of [['bg', '#ffffff'], ['sidebar', '#fafafa'], ['card', '#ffffff'], ['ink', '#0a0a0a'], ['accent', '#0a0a0a'], ['brand', '#fc6404'], ['primary', '#fc6404'], ['primary-ink', '#0a0a0a'], ['r-lg', '12px'], ['r-md', '8px'], ['side-w', '248px'], ['rail-w', '60px']]) {
    assert.match(tokens, new RegExp(`--${name}: ${value};`), name);
  }
  assert.match(tokens, /--font: "Geist Variable"/);
  const light = new Set([...tokens.slice(0, tokens.indexOf(':root[data-theme="dark"]')).matchAll(/--([a-z0-9-]+):/g)].map((match) => match[1]));
  const dark = tokens.slice(tokens.indexOf(':root[data-theme="dark"]'), tokens.indexOf('@media'));
  for (const name of ['bg', 'sidebar', 'card', 'raised', 'ink', 'muted', 'line', 'accent', 'accent-ink', 'shadow', 'stage-goal', 'stage-maker', 'stage-verify', 'stage-review', 'stage-judge', 'stage-deliver']) {
    assert.ok(light.has(name), `${name} defined`);
    assert.match(dark, new RegExp(`--${name}:`), `${name} has a dark value`);
  }
  assert.match(tokens, /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)/);
});

test('components follow the shell language: hairline cards, a sticky sidebar, header and status bar, 8px buttons, 12-column grid', () => {
  const css = read('styles.css');
  assert.match(css, /\.card\{[^}]*border-radius:var\(--r-lg\);[^}]*box-shadow:inset 0 0 0 1px var\(--line\),var\(--shadow\)/);
  assert.match(css, /\.app\{display:grid;grid-template-columns:var\(--side-w\) minmax\(0,1fr\)/);
  assert.match(css, /\.app\.is-rail\{grid-template-columns:var\(--rail-w\) minmax\(0,1fr\)\}/);
  assert.match(css, /\.side\{position:sticky;top:0;height:100dvh/);
  assert.match(css, /\.head\{position:sticky;top:0/);
  assert.match(css, /\.sbar\{position:sticky;bottom:0/);
  assert.match(css, /\.snav__item\[aria-current="page"\]::before\{[^}]*background:var\(--brand\)\}/, 'the current page is marked in AEL orange');
  assert.match(css, /\.btn\{[^}]*border-radius:var\(--r-md\)/);
  assert.match(css, /\.btn--primary\{background:var\(--primary\);color:var\(--primary-ink\)/);
  assert.match(css, /\.grid\{display:grid;grid-template-columns:repeat\(12,minmax\(0,1fr\)\)/);
  assert.match(css, /\.drawer\{position:fixed;z-index:61;top:10px;right:10px;bottom:10px/);
  assert.match(css, /::view-transition-old\(root\),::view-transition-new\(root\)\{animation:none/);
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion:reduce)'));
  assert.match(reduced, /\.live::after\{animation:none/);
  assert.match(css, /@media \(width<=760px\)\{[\s\S]*\.side,\.sbar\{display:none\}[\s\S]*\.tabbar\{position:fixed/);
});
