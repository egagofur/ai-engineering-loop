'use strict';

// G-01: goal depth = share of seeded edge cases the frozen Goal names.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { scoreGoalDepth, averageGoalDepth } = require('../lib/goal-depth.js');
const { loadBenchScenarios, suiteScenariosDir } = require('../lib/bench.js');

const CASES = [
  { id: 'permission', description: 'd', match: ['canexport', 'permission'] },
  { id: 'escaping', description: 'd', match: ['comma'] },
  { id: 'format', description: 'd', path: 'src/orders/format.js' }
];

test('scoreGoalDepth: 0/3, 2/3 and 3/3 on canned frozen Goals', () => {
  const none = scoreGoalDepth({ acceptanceCriteria: [{ statement: 'export works', failureCases: ['it crashes'] }] }, CASES);
  assert.deepStrictEqual([none.score, none.matched, none.missed], [0, [], ['permission', 'escaping', 'format']]);
  const two = scoreGoalDepth({ acceptanceCriteria: [{ statement: 'Users without canExport get forbidden', failureCases: ['a name with a COMMA breaks the row'] }] }, CASES);
  assert.strictEqual(Math.round(two.score * 100), 67);
  assert.deepStrictEqual(two.missed, ['format']);
  const all = scoreGoalDepth({
    acceptanceCriteria: [{ statement: 'permission checked', failureCases: [{ case: 'comma in name' }], evidenceRequired: 'reuse src/orders/format.js' }]
  }, CASES);
  assert.strictEqual(all.score, 1);
});

test('no hidden cases means no score, not zero', () => {
  assert.strictEqual(scoreGoalDepth({ acceptanceCriteria: [] }, []).score, null);
  assert.strictEqual(scoreGoalDepth(null, CASES).score, 0);
  assert.strictEqual(averageGoalDepth([null, 0.5, 1]), 0.75);
  assert.strictEqual(averageGoalDepth([null]), null);
});

test('the depth suite has three goal-depth scenarios whose seeded files hold every hidden case', () => {
  const depth = loadBenchScenarios(suiteScenariosDir('depth'));
  assert.ok(loadBenchScenarios().every((item) => !item.hiddenEdgeCases), 'depth scenarios stay out of the default catalog');
  assert.deepStrictEqual(depth.map((item) => item.id).sort(), ['depth-t1-csv-export', 'depth-t1-discount-bugfix', 'depth-t2-refund-permission']);
  for (const scenario of depth) {
    assert.ok(scenario.hiddenEdgeCases.length >= 3, scenario.id);
    // The fake host's sunny-path goal must not already name every case.
    const fake = scoreGoalDepth(scenario.goal, scenario.hiddenEdgeCases);
    assert.ok(fake.score < 1, `${scenario.id} goal already names every case`);
    for (const item of scenario.hiddenEdgeCases) {
      if (item.path) assert.ok(scenario.files.some((file) => file.path === item.path), `${scenario.id}:${item.id} path is seeded`);
    }
  }
});

test('bench schema files accept hiddenEdgeCases and goalDepth', () => {
  const scenarioSchema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'schemas', 'bench-scenario.schema.json'), 'utf8'));
  assert.ok(scenarioSchema.properties.hiddenEdgeCases);
  const resultSchema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'schemas', 'bench-result.schema.json'), 'utf8'));
  assert.ok(resultSchema.$defs.summary.properties.goalDepth);
  assert.ok(resultSchema.$defs.metrics.properties.goalDepth);
});
