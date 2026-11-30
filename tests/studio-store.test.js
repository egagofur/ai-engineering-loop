'use strict';

// The Studio store: connection state follows what the server last answered.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { STUDIO } = require('./helpers/svelte.js');

async function loadStore() {
  // renderComponent registers the .svelte.js hooks; any component will do.
  await require('./helpers/svelte.js').renderComponent('components/PageHead.svelte', { title: 'x', mark: 1 });
  return import(pathToFileURL(path.join(STUDIO, 'src', 'store.svelte.js')).href);
}

test('a failed fetch marks Studio offline and the next successful fetch brings it back', async () => {
  const { studio, loadProjects, loadInbox } = await loadStore();
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new TypeError('connection refused'); };
    await loadProjects();
    assert.equal(studio.live, 'offline');

    globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, projects: [] }), { status: 200 });
    await loadProjects();
    assert.equal(studio.live, 'live', 'a project fetch resets the offline state');

    globalThis.fetch = async () => { throw new TypeError('connection refused'); };
    await loadProjects();
    globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, inbox: { cards: [], events: [], unread: 0, errors: [], polledAt: null } }), { status: 200 });
    await loadInbox();
    assert.equal(studio.live, 'live', 'any successful fetch resets it');
  } finally {
    globalThis.fetch = original;
  }
});
