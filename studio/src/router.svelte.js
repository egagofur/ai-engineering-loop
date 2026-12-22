// Hash routes (#/inbox, #/runs?project=…). The server serves one page, so
// navigation never reloads and the back button works.

export const PAGES = [
  { id: 'studio', label: 'Home', icon: 'home', group: 'Work' },
  { id: 'inbox', label: 'Inbox', icon: 'inbox', group: 'Work' },
  { id: 'runs', label: 'Runs', icon: 'runs', group: 'Work' },
  { id: 'tasks', label: 'Tasks', icon: 'board', group: 'Work' },
  { id: 'activity', label: 'Activity', icon: 'pulse', group: 'Work' },
  { id: 'reports', label: 'Reports', icon: 'chart', group: 'Insight' },
  { id: 'usage', label: 'Usage', icon: 'receipt', group: 'Insight' },
  { id: 'planner', label: 'Planner', icon: 'calendar', group: 'Insight' },
  { id: 'timeline', label: 'Timeline', icon: 'gantt', group: 'Insight' },
  { id: 'specbook', label: 'Specbook', icon: 'book', group: 'Knowledge' },
  { id: 'projects', label: 'Projects', icon: 'folder', group: 'Configure' },
  { id: 'health', label: 'Health', icon: 'heart', group: 'Configure' }
];

// Pages that open from another page and are not in the sidebar. `parent`
// is the sidebar page they belong to (it stays marked, and the breadcrumb
// links back to it).
export const SUBPAGES = [{ id: 'run', label: 'Run', icon: 'runs', group: 'Work', parent: 'runs' }];
const ROUTES = [...PAGES, ...SUBPAGES];

// The sidebar's groups, in the order PAGES lists them.
export const NAV_GROUPS = PAGES.reduce((groups, page) => {
  const last = groups[groups.length - 1];
  if (last && last.label === page.group) last.pages.push(page);
  else groups.push({ label: page.group, pages: [page] });
  return groups;
}, []);

function parse(hash) {
  const [path, query = ''] = String(hash || '').replace(/^#\/?/, '').split('?');
  const id = ROUTES.some((page) => page.id === path) ? path : 'studio';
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
export const pageOf = (id) => ROUTES.find((page) => page.id === id) || PAGES[0];
// The sidebar page that stands for a route: itself, or the page it opens from.
export const navOf = (id) => pageOf(id).parent || pageOf(id).id;
