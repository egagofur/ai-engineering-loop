#!/usr/bin/env node
'use strict';

// #221: npm run bench:public -- <run|table|check> ...
//   run --host <id> --model <id> [--repeat 3] [--scenario a,b] [--bin <path>] [--fixture]
//       runs both arms (spends real tokens on a real host) and writes
//       bench/results/<date>-<host>-<model>.json plus the same table as .md
//   table [<file>] [--readme]   prints the table for a file (default: newest
//       published one); --readme writes it between the README markers
//   check                        validates every results file and the README table

const fs = require('fs');
const path = require('path');
const pub = require('./bench-public-lib.js');

function parse(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--fixture' || arg === '--readme' || arg === '--json') out[arg.slice(2)] = true;
    else if (arg.startsWith('--')) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      out[arg.slice(2)] = value;
      i += 1;
    } else out._.push(arg);
  }
  return out;
}

function main(argv, rootDir = process.cwd()) {
  const args = parse(argv);
  const command = args._[0];
  if (command === 'run') {
    const repeat = args.repeat == null ? undefined : Number(args.repeat);
    const results = pub.runPublicBench({
      rootDir,
      host: args.host,
      model: args.model,
      bin: args.bin,
      repeat,
      fixture: Boolean(args.fixture),
      scenarioIds: args.scenario ? args.scenario.split(',').map((id) => id.trim()).filter(Boolean) : [],
      onProgress: (line) => process.stderr.write(`${line}\n`)
    });
    const written = pub.writeResults(rootDir, results);
    const rel = (file) => path.relative(rootDir, file).split(path.sep).join('/');
    if (args.json) process.stdout.write(`${JSON.stringify({ ok: true, file: rel(written.file), table: rel(written.table), results }, null, 2)}\n`);
    else process.stdout.write(`${results.line}\nWrote ${rel(written.file)} and ${rel(written.table)}\n`);
    return 0;
  }
  if (command === 'table') {
    let file = args._[1];
    let results;
    if (file) {
      results = pub.readResults(path.resolve(rootDir, file));
      const problems = pub.validateResults(results);
      if (problems.length) throw new Error(`${file}: ${problems.join('; ')}`);
    } else {
      const newest = pub.newestResults(rootDir);
      if (!newest) throw new Error('No published results in bench/results/ yet (fixture runs do not count). Run `npm run bench:public -- run ...` first.');
      file = newest.file;
      results = newest.results;
    }
    const source = path.relative(rootDir, path.resolve(rootDir, file)).split(path.sep).join('/');
    const table = pub.renderTable(results, source);
    if (args.readme) {
      if (results.fixture) throw new Error('A fixture run never goes into the README.');
      const readmePath = path.join(rootDir, 'README.md');
      const next = pub.readmeWithTable(fs.readFileSync(readmePath, 'utf8'), table);
      if (next === null) throw new Error(`README.md has no ${pub.README_START} / ${pub.README_END} markers.`);
      fs.writeFileSync(readmePath, next);
      process.stdout.write(`Updated the README table from ${source}\n`);
    } else process.stdout.write(`${table}\n`);
    return 0;
  }
  if (command === 'check') {
    const problems = pub.checkResults(rootDir);
    if (problems.length) {
      process.stderr.write(`${problems.map((line) => `- ${line}`).join('\n')}\n`);
      return 1;
    }
    process.stdout.write(`Benchmark results OK (${pub.listResultFiles(rootDir).length} file(s)).\n`);
    return 0;
  }
  throw new Error('usage: bench-public <run|table|check> (see docs/benchmark.md)');
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { main, parse };
