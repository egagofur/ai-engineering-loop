'use strict';

// #222: `ael try [--keep] [--json]` shows a gate refusing a false "done" in a
// throwaway repo. No model, no network, no files outside the temp directory.

const { stageJsonError } = require('../cli/io.js');

function run({ argv = process.argv } = {}) {
  const json = argv.includes('--json');
  const keep = argv.includes('--keep');
  try {
    const unknown = argv.slice(3).find((arg) => !['--json', '--keep'].includes(arg));
    if (unknown) {
      throw Object.assign(new Error(`Unknown argument for try: ${unknown}`), {
        code: 'INVALID_USAGE',
        why: 'ael try runs one fixed tour in a temp directory.',
        fix: 'ael try [--keep] [--json]'
      });
    }
    const { runTry } = require('../try.js');
    if (!json) console.log('ael try: a scripted Run in a throwaway repo. No model, no tokens, nothing written outside a temp directory.\n');
    let step = 0;
    const result = runTry({
      keep,
      onStage: (stage) => {
        if (json) return;
        step += 1;
        console.log(`${step}. ${stage.refusal ? '✗' : '✓'} ${stage.title}`);
        console.log(`   ${stage.text}`);
        if (stage.detail) console.log(`   ${stage.detail}`);
      }
    });
    if (json) {
      const { receipt, ...body } = result;
      console.log(JSON.stringify({ ...body, receipt: { digest: receipt.digest } }));
      return;
    }
    console.log('');
    console.log(result.receipt.markdown.replace(/\nCheck: .*$/m, '').trim());
    console.log('');
    console.log(`Done in ${result.seconds}s with 0 tokens.${result.kept ? ` Repo kept at ${result.kept}` : ''}`);
    console.log('Use it on your project: npx ai-engineering-loop init, then ask your agent for a task.');
  } catch (err) {
    stageJsonError(err, json, err.code || 'TRY_FAILED');
  }
}

module.exports = { run };
