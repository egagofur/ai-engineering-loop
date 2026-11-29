'use strict';

// Binds a Run to the GitLab or GitHub issue (card) it works on.
// `ael run --issue 123|#123|<issue url>` stores { iid, project } in state.json.

const { atomicWriteJson, loadRun, runStatePath, withFileLock } = require('./run-state.js');

const ISSUE_URL = /^https?:\/\/[^/\s]+\/(.+?)\/(?:-\/)?issues\/(\d{1,9})(?:[/?#].*)?$/;
const ISSUE_NUMBER = /^#?(\d{1,9})$/;

function cardError(message) {
  return Object.assign(new Error(message), {
    code: 'INVALID_USAGE',
    why: 'A Run is linked to one issue, so Studio can show which cards were worked and how often.',
    fix: 'ael run --issue 123 "<task>"  (or --issue https://gitlab.example.com/group/repo/-/issues/123)'
  });
}

function parseIssueRef(value) {
  const text = String(value == null ? '' : value).trim();
  const number = ISSUE_NUMBER.exec(text);
  if (number) return { iid: Number(number[1]), project: null };
  const url = ISSUE_URL.exec(text);
  if (url) return { iid: Number(url[2]), project: decodeURIComponent(url[1]), url: text };
  throw cardError(`--issue needs an issue number or URL, got "${text || '(nothing)'}"`);
}

function setRunCard(rootDir, runId, card, { now = new Date() } = {}) {
  return withFileLock(`${runStatePath(rootDir, runId)}.lock`, () => {
    const run = loadRun(rootDir, runId);
    const linked = { iid: card.iid, project: card.project || null, ...(card.url ? { url: card.url } : {}), linkedAt: now.toISOString() };
    const next = { ...run, card: linked, updatedAt: now.toISOString() };
    atomicWriteJson(runStatePath(rootDir, runId), next);
    return next;
  });
}

module.exports = { parseIssueRef, setRunCard };
