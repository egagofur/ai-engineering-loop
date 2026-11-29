// Plain-language formatting for the Studio workspace. Pure: no DOM, so tests
// import it in Node. Times show in the viewer's own time zone.

export const STAGE_NAMES = { goal: 'Goal', maker: 'Build', verify: 'Verify', review: 'Review', judge: 'Judge', deliver: 'Deliver' };

export function duration(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return rest ? `${hours} h ${rest} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  const hoursLeft = hours % 24;
  return hoursLeft ? `${days} d ${hoursLeft} h` : `${days} d`;
}

const startOfDay = (ms) => {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

export function clock(iso, locale = 'en-GB') {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : '';
}

export function dayLabel(iso, now = Date.now(), locale = 'en-GB') {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Unknown day';
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return new Date(ms).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
}

export function relative(iso, now = Date.now(), locale = 'en-GB') {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const diff = Math.max(0, now - ms);
  if (diff < 45_000) return 'just now';
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days === 0) return `${Math.round(diff / 3_600_000)} h ago`;
  if (days === 1) return `Yesterday ${clock(iso, locale)}`;
  if (days < 7) return `${new Date(ms).toLocaleDateString(locale, { weekday: 'short' })} ${clock(iso, locale)}`;
  return new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

export function fullTime(iso, locale = 'en-GB') {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export const OUTCOMES = {
  delivered: { label: 'Delivered', tone: 'good', icon: 'pass' },
  reported: { label: 'Reported', tone: 'info', icon: 'file' },
  cancelled: { label: 'Cancelled', tone: 'quiet', icon: 'stop' },
  escalated: { label: 'Escalated', tone: 'bad', icon: 'alert' },
  in_progress: { label: 'In progress', tone: 'brand', icon: 'bolt' }
};

export function outcome(record) {
  return OUTCOMES[record && record.outcome] || OUTCOMES.in_progress;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// "Delivered in 29 min · waited 17 min for you · 1 iteration"
export function runSentence(record) {
  if (!record) return '';
  const parts = [];
  const result = outcome(record);
  if (record.outcome === 'in_progress') parts.push(`Running for ${duration(Date.now() - Date.parse(record.startedAt))}`);
  else parts.push(record.durationMs != null ? `${result.label} in ${duration(record.durationMs)}` : result.label);
  if (record.waits && record.waits.totalMs >= 60_000) parts.push(`waited ${duration(record.waits.totalMs)} for you`);
  parts.push(plural(record.iterations || 1, 'iteration'));
  if (record.findings && record.findings.blocking) parts.push(`${plural(record.findings.blocking, 'blocking finding')}`);
  return parts.join(' · ');
}

export function worked(runs) {
  const count = (runs || []).length;
  if (!count) return 'Not worked yet';
  if (count === 1) return 'Worked once';
  return `Worked ${count} times`;
}

// Share of the Run's time spent in each stage, for the stage strip.
export function stageShares(record) {
  const stages = (record && record.stages) || [];
  const total = stages.reduce((sum, stage) => sum + stage.ms, 0);
  return stages.map((stage) => ({ ...stage, name: STAGE_NAMES[stage.stage] || stage.stage, share: total ? stage.ms / total : 0 }));
}

export function groupByDay(records, now = Date.now(), key = 'startedAt') {
  const groups = [];
  for (const record of records) {
    const label = dayLabel(record[key], now);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(record);
    else groups.push({ label, date: record[key], items: [record] });
  }
  return groups;
}

export function initials(name) {
  return String(name || '?').split(/[\s._@-]+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase() || '?';
}
