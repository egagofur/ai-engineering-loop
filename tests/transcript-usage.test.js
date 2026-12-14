'use strict';

// S-01: token usage summed from host transcripts, idempotent per session.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { transcriptUsage, recordTranscriptUsage } = require('../lib/transcript-usage.js');
const { createRun, newRunId } = require('../lib/run-state.js');
const { readAllUsage } = require('../lib/budget.js');

function fixture() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-tu-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-tu-repo-'));
  const slug = path.resolve(repo).replace(/[\\/:.]/g, '-');
  const project = path.join(home, '.claude', 'projects', slug);
  fs.mkdirSync(path.join(project, 'S1', 'subagents'), { recursive: true });
  const at = (minutes) => new Date(Date.parse('2026-12-01T10:00:00Z') + minutes * 60000).toISOString();
  const assistant = (id, model, usage, minutes) => JSON.stringify({ type: 'assistant', timestamp: at(minutes), message: { id, model, usage } });
  fs.writeFileSync(path.join(project, 'S1.jsonl'), [
    assistant('m1', 'claude-opus-5-5', { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000 }, 5),
    assistant('m1', 'claude-opus-5-5', { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000 }, 5),
    assistant('m2', 'claude-opus-5-5', { input_tokens: 10, output_tokens: 5 }, 6),
    assistant('m0', 'claude-opus-5-5', { input_tokens: 999, output_tokens: 999 }, -60),
    JSON.stringify({ type: 'user', timestamp: at(1), message: { content: 'hi' } })
  ].join('\n'));
  fs.writeFileSync(path.join(project, 'S1', 'subagents', 'agent-x.jsonl'), assistant('d1', 'claude-sonnet-5-5', { input_tokens: 40, output_tokens: 20 }, 7));
  fs.writeFileSync(path.join(project, 'S1', 'subagents', 'agent-x.meta.json'), JSON.stringify({ agentType: 'devil-advocate' }));
  fs.writeFileSync(path.join(project, 'S1', 'subagents', 'agent-y.jsonl'), assistant('j1', 'claude-opus-5-5', { input_tokens: 8, output_tokens: 4 }, 8));
  fs.writeFileSync(path.join(project, 'S1', 'subagents', 'agent-y.meta.json'), JSON.stringify({ agentType: 'judge' }));
  const codexDir = path.join(home, '.codex', 'sessions', '2026', '12', '01');
  fs.mkdirSync(codexDir, { recursive: true });
  fs.writeFileSync(path.join(codexDir, 'rollout-a.jsonl'), [
    JSON.stringify({ type: 'session_meta', payload: { cwd: repo } }),
    JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-6.1-sol' } }),
    JSON.stringify({ type: 'event_msg', timestamp: at(9), payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 300, cached_input_tokens: 200, output_tokens: 30 } } } })
  ].join('\n'));
  fs.mkdirSync(path.join(repo, '.ai-engineering-loop'), { recursive: true });
  const run = createRun(repo, { runId: newRunId(new Date('2026-12-01T10:00:00Z')), task: 't', mode: 'ASSISTED', now: new Date('2026-12-01T10:00:00Z') });
  return { home, repo, run, project, now: new Date('2026-12-01T11:00:00Z') };
}

test('sums per model and role inside the Run window, deduping repeated message lines', () => {
  const { home, repo, run, now } = fixture();
  const { found, rows } = transcriptUsage(repo, run, { home, now });
  assert.ok(found);
  const by = (host, role) => rows.find((row) => row.host === host && row.role === role);
  assert.deepStrictEqual([by('claude', 'maker').input, by('claude', 'maker').output, by('claude', 'maker').cacheRead], [110, 55, 1000]);
  // Two distinct in-window assistant messages: two model turns.
  assert.strictEqual(by('claude', 'maker').turns, 2);
  assert.deepStrictEqual([by('claude', 'reviewer').model, by('claude', 'reviewer').input], ['claude-sonnet-5-5', 40]);
  assert.strictEqual(by('claude', 'judge').output, 4);
  assert.deepStrictEqual([by('codex', 'maker').input, by('codex', 'maker').cacheRead, by('codex', 'maker').model], [100, 200, 'gpt-6.1-sol']);
});

test('recording is idempotent per session, model and role', () => {
  const { home, repo, run, now } = fixture();
  const first = recordTranscriptUsage(repo, run, { home, now });
  assert.strictEqual(first.status, 'recorded');
  assert.strictEqual(first.written.length, 4);
  assert.strictEqual(first.written.find((entry) => entry.role === 'maker' && entry.model === 'claude-opus-5-5').turns, 2);
  const lines = readAllUsage(repo);
  assert.ok(lines.every((line) => line.source?.kind === 'transcript' && line.role));
  assert.ok(!JSON.stringify(lines).includes('S1'), 'session ids are hashed');
  assert.strictEqual(recordTranscriptUsage(repo, run, { home, now }).written.length, 0);
  assert.strictEqual(readAllUsage(repo).length, 4);
});

test('no transcripts for the repo means unavailable; unknown host is a usage error', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-tu-empty-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-tu-repo2-'));
  fs.mkdirSync(path.join(repo, '.ai-engineering-loop'), { recursive: true });
  const run = createRun(repo, { runId: newRunId(), task: 't', mode: 'ASSISTED' });
  assert.strictEqual(recordTranscriptUsage(repo, run, { home }).status, 'unavailable');
  assert.throws(() => transcriptUsage(repo, run, { home, host: 'cursor' }), /--host must be one of/);
});

test('DA-04: a later capture adds the tokens spent after the earlier one', () => {
  const { home, repo, run, project } = fixture();
  const file = path.join(project, 'S1.jsonl');
  recordTranscriptUsage(repo, run, { home, now: new Date('2026-12-01T10:30:00Z') });
  const before = readAllUsage(repo).filter((line) => line.role === 'maker' && line.source.host === 'claude').reduce((sum, line) => sum + line.totalTokens, 0);
  fs.appendFileSync(file, `\n${JSON.stringify({ type: 'assistant', timestamp: '2026-12-01T10:40:00.000Z', message: { id: 'm9', model: 'claude-opus-5-5', usage: { input_tokens: 7, output_tokens: 3 } } })}`);
  recordTranscriptUsage(repo, run, { home, now: new Date('2026-12-01T11:00:00Z') });
  const after = readAllUsage(repo).filter((line) => line.role === 'maker' && line.source.host === 'claude').reduce((sum, line) => sum + line.totalTokens, 0);
  assert.strictEqual(after - before, 10);
  recordTranscriptUsage(repo, run, { home, now: new Date('2026-12-01T11:05:00Z') });
  assert.strictEqual(readAllUsage(repo).filter((line) => line.role === 'maker' && line.source.host === 'claude').reduce((sum, line) => sum + line.totalTokens, 0), after, 'nothing doubled');
});

test('DA-05: repo paths with underscores and spaces map to the Claude folder', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ael-tu-slug-'));
  const repo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ael tu ')), 'my_repo');
  fs.mkdirSync(path.join(repo, '.ai-engineering-loop'), { recursive: true });
  const run = createRun(repo, { runId: newRunId(new Date('2026-12-01T10:00:00Z')), task: 't', mode: 'ASSISTED', now: new Date('2026-12-01T10:00:00Z') });
  const project = path.join(home, '.claude', 'projects', path.resolve(repo).replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'S.jsonl'), JSON.stringify({ type: 'assistant', timestamp: '2026-12-01T10:05:00Z', message: { id: 'a', model: 'm', usage: { input_tokens: 1, output_tokens: 1 } } }));
  assert.strictEqual(transcriptUsage(repo, run, { home, now: new Date('2026-12-01T11:00:00Z') }).rows.length, 1);
});
