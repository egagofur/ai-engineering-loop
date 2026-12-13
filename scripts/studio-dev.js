#!/usr/bin/env node
'use strict';

// Usage: node scripts/studio-dev.js [--port 5173]
// Dev-only: runs a Studio API in this process and the Vite dev server in front of it,
// so studio/src edits hot-reload. The dev build adds a "Demo / Worst case / Empty / One /
// Huge" data toggle (studio/src/dev/), chosen with ?data=worst etc. Never shipped.
const path = require('path');
const { createStudioServer } = require('../lib/studio-server.js');
const { homeDir } = require('../lib/user-state.js');

async function main() {
  const portFlag = process.argv.indexOf('--port');
  const port = portFlag > -1 ? Number(process.argv[portFlag + 1]) : 5173;
  const { server, token, close } = createStudioServer({ home: homeDir() });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const api = `http://127.0.0.1:${server.address().port}`;
  const vite = await import('vite');
  const dev = await vite.createServer({
    configFile: path.join(__dirname, '..', 'studio', 'vite.config.mjs'),
    server: {
      port,
      strictPort: true,
      // The root is studio/src; fonts come from the repo's node_modules.
      fs: { allow: [path.join(__dirname, '..')] },
      host: '127.0.0.1',
      proxy: { '/api': { target: api, headers: { 'x-ael-studio-token': token } } }
    }
  });
  await dev.listen();
  console.log(`Studio dev: http://127.0.0.1:${port}/  (data toggle: ?data=worst|empty|one|huge)`);
  const stop = async () => {
    await dev.close();
    close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
