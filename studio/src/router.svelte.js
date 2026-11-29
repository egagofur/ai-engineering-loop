// Hash routes (#/inbox, #/runs?project=…). The server serves one page, so
// navigation never reloads and the back button works.

export const PAGES = [
  { id: 'studio', label: 'Studio', icon: 'home', mark: 1 },
  { id: 'tasks', label: 'Tasks', icon: 'board', mark: 2 },
  { id: 'inbox', label: 'Inbox', icon: 'inbox', mark: 2 },
  { id: 'runs', label: 'Runs', icon: 'runs', mark: 3 },
  { id: 'planner', label: 'Planner', icon: 'calendar', mark: 2 },
  { id: 'specbook', label: 'Specbook', icon: 'book', mark: 1 },
  { id: 'timeline', label: 'Timeline', icon: 'gantt', mark: 4 },
  { id: 'reports', label: 'Reports', icon: 'chart', mark: 3 },
  { id: 'projects', label: 'Projects', icon: 'folder', mark: 4 }
];

function parse(hash) {
  const [path, query = ''] = String(hash || '').replace(/^#\/?/, '').split('?');
  const id = PAGES.some((page) => page.id === path) ? path : 'studio';
  return { page: id, params: Object.fromEntries(new URLSearchParams(query)) };
}

export const route = $state(parse(typeof location === 'undefined' ? '' : location.hash));

export function startRouter() {
  const sync = () => Object.assign(route, parse(location.hash));
  addEventListener('hashchange', sync);
  return () => removeEventListener('hashchange', sync);
}

export function go(page, params = {}) {
  const query = new URLSearchParams(params).toString();
  location.hash = `#/${page}${query ? `?${query}` : ''}`;
}

export const pageIndex = (id) => PAGES.findIndex((page) => page.id === id);
