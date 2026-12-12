// Dev-only (imported behind import.meta.env.DEV, never in studio/app/).
// Rewrites real /api responses into worst-case data at the fetch boundary, so every
// component meets the values production will eventually send it.
// Modes come from ?data=worst|empty|one|huge; anything else is the real data.

export const MODES = [
  ['demo', 'Demo data'],
  ['worst', 'Worst case'],
  ['empty', 'Empty'],
  ['one', 'One'],
  ['huge', '1,000 rows']
];

export function currentMode() {
  const mode = new URLSearchParams(location.search).get('data');
  return MODES.some(([id]) => id === mode) ? mode : 'demo';
}

// Plausible values only: each is something a real user, board or repo produces.
const TITLES = [
  '[Data Master] Izin Khusus untuk Kepala Gudang dan Admin Cabang saat Mengubah Nama Barang yang Sudah Dipakai di Transaksi Pindah Lokasi (termasuk validasi tanggal mundur)',
  'Fix',
  'feat(api): support `x-request-id` passthrough in /v2/inventory/transfers/bulk-adjustments?includeArchived=true',
  '🚀 Release 4.12.0 — 🇮🇩 Bahasa Indonesia + 日本語 translations for onboarding & billing',
  'Перевести экран настроек уведомлений на новую дизайн-систему',
  'Refactor InventoryTransferReconciliationServiceImplementationFactoryProviderBean'
];
const NAMES = [
  'example-org/warehouse-platform/backend-service.ael-worktrees/feat-1284-item-rename-permission-and-feature-flag',
  'x',
  'Aleksandra Wiśniewska-Kowalczyk',
  'northwind-industries-holdings/platform/infrastructure/terraform-modules',
  'نظام إدارة المخزون'
];
const PEOPLE = ['Aleksandra Wiśniewska-Kowalczyk', 'Jo', 'bartholomew.fitzgerald@northwind-industries-holdings.example.com', 'renovate[bot]'];
const LANES = ['Waiting for Product Owner Approval (Sprint 47)', 'QA', 'Ready to Review', 'Blocked — needs infra'];
const LABELS = ['QA Siti Nurhaliza Rahmawati Putri', 'priority::critical', 'backend', 'needs-design-review', 'sprint-47', 'tech-debt', 'regression', 'customer::northwind'];

const TEXT_KEYS = { title: TITLES, task: TITLES, name: NAMES, projectName: NAMES, actor: PEOPLE, author: PEOPLE, column: LANES, lane: LANES, label: TITLES, explain: TITLES, text: TITLES };
const BIG_NUMBERS = { iterations: 12, total: 1284, blocking: 37, unread: 1284, runs: 1284, features: 1284, tests: 10482, words: 1048576, iid: 128450, samples: 1284 };

function worst(value, key, index) {
  if (Array.isArray(value)) {
    if (key === 'labels') return LABELS;
    return value.map((item, i) => worst(item, null, i));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = worst(v, k, index);
    if (typeof out.durationMs === 'number' && index % 3 === 1) out.durationMs = 3 * 86_400_000 + 7_384_000;
    return out;
  }
  const pool = key && TEXT_KEYS[key];
  if (pool && typeof value === 'string') return pool[index % pool.length];
  if (key in BIG_NUMBERS && typeof value === 'number' && index % 2 === 0) return BIG_NUMBERS[key];
  return value;
}

function sized(value, mode, key = null, depth = 0) {
  if (Array.isArray(value)) {
    if (key === 'series' || key === 'columns' || key === 'stages') return value.map((v) => sized(v, mode));
    if (mode === 'empty') return [];
    if (mode === 'one') return value.slice(0, 1).map((v) => sized(v, mode));
    // Realistic upper bounds: /api/runs caps at 300; a busy board has ~1,000 open cards and events.
    const HUGE = { runs: 300, cards: 1000, events: 1000, docs: 1000 };
    if (mode === 'huge' && HUGE[key] && depth <= 2 && value.length > 0 && typeof value[0] === 'object') {
      return Array.from({ length: Math.max(HUGE[key], value.length) }, (_, i) => {
        const item = sized(value[i % value.length], mode, null, depth + 1);
        if (item && typeof item === 'object') {
          for (const id of ['runId', 'key', 'id']) if (typeof item[id] === 'string') item[id] = `${item[id]}~${i}`;
        }
        return item;
      });
    }
    return value.map((v) => sized(v, mode, null, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = sized(v, mode, k, depth + 1);
    if (mode === 'one') for (const k of ['unread', 'total', 'iterations', 'blocking']) if (typeof out[k] === 'number' && out[k] > 0) out[k] = 1;
    if (mode === 'empty') for (const k of ['unread', 'total', 'blocking']) if (typeof out[k] === 'number') out[k] = 0;
    return out;
  }
  return value;
}

export function transform(body, mode) {
  if (mode === 'worst') return worst(body, null, 0);
  return sized(body, mode);
}

export function install(mode) {
  // ?delay=1500 slows every API answer, to see loading states and the layout shift after them.
  const delay = Number(new URLSearchParams(location.search).get('delay')) || 0;
  if (mode === 'demo' && !delay) return;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    const response = await realFetch(input, init);
    if (mode === 'demo') return response;
    const url = typeof input === 'string' ? input : input.url;
    const method = (init && init.method) || 'GET';
    if (!url.startsWith('/api/') || method !== 'GET' || !response.ok) return response;
    const type = response.headers.get('content-type') || '';
    if (!type.includes('json')) return response;
    const body = transform(await response.json(), mode);
    return new Response(JSON.stringify(body), { status: response.status, headers: response.headers });
  };
  // The live stream pushes projects too; rewrite its payloads the same way.
  const RealSource = window.EventSource;
  window.EventSource = class extends RealSource {
    addEventListener(type, listener, options) {
      if (type === 'open' || type === 'error') return super.addEventListener(type, listener, options);
      return super.addEventListener(type, (event) => {
        let data = event.data;
        try {
          data = JSON.stringify(transform(JSON.parse(event.data), mode));
        } catch {}
        listener({ type: event.type, data, lastEventId: event.lastEventId });
      }, options);
    }
  };
}
