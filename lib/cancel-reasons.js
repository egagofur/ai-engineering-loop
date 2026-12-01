'use strict';

// R-05: why Runs get cancelled, as a short category so history and stats can
// count it. The free-text reason stays in the Run's own history.

const CATEGORIES = Object.freeze(['wrong_task', 'superseded', 'blocked', 'too_big', 'other']);
const RULES = Object.freeze([
  ['superseded', /\b(supersed|replaced|duplicate|dupe|already (done|fixed)|new run|another run|restart|start over|ulang)/i],
  ['wrong_task', /\b(wrong (task|repo|project|branch)|not needed|no longer|misunderstood|salah (task|repo)|tidak jadi|gak jadi|batal)/i],
  ['blocked', /\b(blocked|waiting|depends on|need access|credential|env|environment|ci down|tidak bisa|gak bisa)/i],
  ['too_big', /\b(too (big|large)|split|scope|break (it )?down|kebesaran|pecah)/i]
]);

function cancelCategory(reason) {
  const text = String(reason || '');
  if (!text.trim()) return 'other';
  for (const [category, pattern] of RULES) if (pattern.test(text)) return category;
  return 'other';
}

function cancelReasonOf(run) {
  const entry = (run?.history || []).filter((item) => item.to === 'CANCELLED').at(-1);
  return entry?.reason || entry?.metadata?.reason || null;
}

module.exports = { CATEGORIES, cancelCategory, cancelReasonOf };
