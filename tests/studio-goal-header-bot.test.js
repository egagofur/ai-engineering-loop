'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const studio = path.join(__dirname, '..', 'studio');
const load = (file) => import(pathToFileURL(path.join(studio, 'js', file)).href);
const read = (file) => fs.readFileSync(path.join(studio, file), 'utf8');
const { renderComponent } = require('./helpers/svelte.js');
const renderDetail = (detail, { goalView = 'formatted' } = {}) => renderComponent('components/RunDetail.svelte', { detail, goalView });
const renderRing = ({ summary = null, findings = null } = {}) => renderComponent('components/Ring.svelte', { summary, findings, freeze: { source: null, phase: 'idle' } });
const stripOverview = (html) => html.replace(/^<ul id="overview"[^>]*>/, '').replace(/<\/ul>$/, '');
const STAGES = ['goal', 'maker', 'verify', 'review', 'judge', 'deliver'];

test('markdown renders headings, paragraphs, nested lists, emphasis, code and http links', async () => {
  const { renderMarkdown } = await load('markdown.js');
  const html = renderMarkdown([
    '# Goal for Run r1',
    '',
    '## Done when',
    '',
    'AC-1. It shows **bold** and *soft* and `x < y`',
    '   - Proof: test.',
    '   - Fail if: hidden',
    '',
    '1. first',
    '2. second',
    '',
    'See [docs](https://example.test/a?b=1&c=2).',
    '',
    '```',
    'const a = "<b>";',
    '```'
  ].join('\n'));
  assert.equal(html, '<h4>Goal for Run r1</h4>'
    + '<h5>Done when</h5>'
    + '<p>AC-1. It shows <strong>bold</strong> and <em>soft</em> and <code>x &lt; y</code></p>'
    + '<ul><li>Proof: test.</li><li>Fail if: hidden</li></ul>'
    + '<ol><li>first</li><li>second</li></ol>'
    + '<p>See <a href="https://example.test/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">docs</a>.</p>'
    + '<pre><code>const a = &quot;&lt;b&gt;&quot;;</code></pre>');
});

test('markdown escapes all text and drops unsafe links to plain text', async () => {
  const { renderMarkdown } = await load('markdown.js');
  const html = renderMarkdown('<img src=x onerror=alert(1)> **<script>x</script>**\n\n[click](javascript:alert(1)) [data](data:text/html,<b>) [ok](http://a.test)\n\n- <iframe>\n\n# "><svg onload=1>');
  assert.doesNotMatch(html, /<(img|script|iframe|svg)\b/);
  assert.doesNotMatch(html, /href="(javascript|data):/i);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; <strong>&lt;script&gt;x&lt;\/script&gt;<\/strong>/);
  assert.match(html, /<p>click data <a href="http:\/\/a\.test" [^>]*>ok<\/a><\/p>/);
  assert.match(html, /<li>&lt;iframe&gt;<\/li>/);
  assert.match(html, /<h4>&quot;&gt;&lt;svg onload=1&gt;<\/h4>/);
  assert.equal(renderMarkdown(null), '');
});
