'use strict';

// GitLab access for Studio, through the user's own `glab` login.
// Every call is `glab api --hostname <host> <path>` with an argument array:
// no shell, no token handling in AEL. Tests pass a fake `exec`.

const { execFile, execFileSync } = require('child_process');

const TIMEOUT_MS = 15_000;
const PER_PAGE = 100;
const MAX_PAGES = 10;
const MAX_BUFFER = 8 * 1024 * 1024;

function gitlabError(message, code, fix) {
  return Object.assign(new Error(message), { code, fix });
}

// https://host/group/sub/repo.git, git@host:group/repo.git, ssh://git@host:22/group/repo.git
function parseRemote(url) {
  const text = String(url || '').trim();
  let match = /^https?:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(text);
  if (!match) match = /^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(text);
  if (!match) match = /^[^@\s]+@([^:\s]+):(.+?)(?:\.git)?\/?$/.exec(text);
  if (!match) return null;
  const project = match[2].replace(/^\/+/, '');
  if (!project.includes('/')) return null;
  return { host: match[1].toLowerCase(), project };
}

function remoteOf(root, run = execFileSync) {
  try {
    const url = run('git', ['-C', root, 'remote', 'get-url', 'origin'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    const remote = parseRemote(url);
    if (!remote || remote.host === 'github.com') return null;
    return remote;
  } catch {
    return null;
  }
}

function defaultExec(file, args, { input } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr }));
      else resolve(stdout);
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

const encodeProject = (project) => encodeURIComponent(project);

function createGitlab({ exec = defaultExec, glab = 'glab' } = {}) {
  const users = new Map();

  async function api(host, path, { method = 'GET', body } = {}) {
    const args = ['api', '--hostname', host];
    if (method !== 'GET') args.push('--method', method);
    if (body !== undefined) args.push('--header', 'Content-Type: application/json', '--input', '-');
    args.push(path);
    let out;
    try {
      out = await exec(glab, args, body === undefined ? {} : { input: JSON.stringify(body) });
    } catch (error) {
      if (error.code === 'ENOENT') throw gitlabError('glab is not installed, so Studio cannot read GitLab', 'GLAB_MISSING', 'Install glab (https://gitlab.com/gitlab-org/cli), then run `glab auth login --hostname <host>`');
      const detail = String(error.stderr || error.message || '');
      if (/401|unauthori[sz]ed|not logged in|authenticat/i.test(detail)) throw gitlabError(`glab is not signed in to ${host}`, 'GLAB_AUTH', `glab auth login --hostname ${host}`);
      if (/404/.test(detail)) throw gitlabError(`GitLab answered 404 for ${path}`, 'GITLAB_NOT_FOUND', 'Check that the project and issue still exist and that you can see them');
      throw gitlabError(`GitLab request failed: ${detail.trim().split('\n')[0] || 'unknown error'}`, 'GITLAB_FAILED', 'Retry; if it keeps failing, run the same `glab api` call in a terminal');
    }
    try {
      return out && out.trim() ? JSON.parse(out) : null;
    } catch {
      throw gitlabError('GitLab sent a response Studio cannot read', 'GITLAB_FAILED', 'Retry later');
    }
  }

  async function me(host) {
    if (!users.has(host)) {
      const user = await api(host, 'user');
      users.set(host, { id: user.id, username: user.username, name: user.name });
    }
    return users.get(host);
  }

  async function assignedIssues(host, project, { updatedAfter = null } = {}) {
    const user = await me(host);
    const all = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const params = new URLSearchParams({ assignee_username: user.username, state: 'opened', per_page: String(PER_PAGE), order_by: 'updated_at', page: String(page) });
      if (updatedAfter) params.set('updated_after', updatedAfter);
      const issues = await api(host, `projects/${encodeProject(project)}/issues?${params}`);
      const list = Array.isArray(issues) ? issues : [];
      all.push(...list);
      if (list.length < PER_PAGE) break;
    }
    return all.map((issue) => normalizeIssue(issue, project));
  }

  // Board lists of the project; when it has none, the nearest parent group's
  // boards (teams often keep one group board for several repos).
  async function boardColumns(host, project) {
    const names = [];
    const collect = (boards) => {
      for (const board of Array.isArray(boards) ? boards : []) {
        for (const list of board.lists || []) {
          if (list.label && list.label.name && !names.includes(list.label.name)) names.push(list.label.name);
        }
      }
    };
    collect(await api(host, `projects/${encodeProject(project)}/boards`));
    const parts = String(project).split('/');
    for (let depth = parts.length - 1; !names.length && depth >= 1; depth -= 1) {
      try {
        collect(await api(host, `groups/${encodeProject(parts.slice(0, depth).join('/'))}/boards`));
      } catch {}
    }
    return names;
  }

  const issuePath = (project, iid) => `projects/${encodeProject(project)}/issues/${Number(iid)}`;

  return {
    api,
    me,
    assignedIssues,
    boardColumns,
    comment: (host, project, iid, text) => api(host, `${issuePath(project, iid)}/notes`, { method: 'POST', body: { body: String(text) } }),
    moveColumn: (host, project, iid, { from = null, to }) => api(host, issuePath(project, iid), {
      method: 'PUT',
      body: { add_labels: String(to), ...(from ? { remove_labels: String(from) } : {}) }
    }),
    assignSelf: async (host, project, iid) => {
      const user = await me(host);
      const issue = await api(host, issuePath(project, iid));
      const ids = [...new Set([...(issue.assignees || []).map((person) => person.id), user.id])];
      return api(host, issuePath(project, iid), { method: 'PUT', body: { assignee_ids: ids } });
    },
    linkMr: (host, project, iid, mr) => api(host, `${issuePath(project, iid)}/notes`, { method: 'POST', body: { body: `Related to !${Number(mr)}` } })
  };
}

function normalizeIssue(issue, project) {
  return {
    key: `${project}#${issue.iid}`,
    project,
    iid: issue.iid,
    title: String(issue.title || ''),
    labels: Array.isArray(issue.labels) ? issue.labels.map(String) : [],
    webUrl: issue.web_url || null,
    updatedAt: issue.updated_at || null,
    createdAt: issue.created_at || null,
    dueDate: issue.due_date || null,
    milestone: issue.milestone ? issue.milestone.title : null,
    author: issue.author ? issue.author.username : null
  };
}

function columnOf(issue, columns) {
  if (!columns || !columns.length) return null;
  return columns.find((name) => issue.labels.includes(name)) || null;
}

module.exports = { createGitlab, parseRemote, remoteOf, normalizeIssue, columnOf };
