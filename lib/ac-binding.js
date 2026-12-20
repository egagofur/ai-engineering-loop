'use strict';

// #215: an acceptance criterion with nothing bound to it is not proven, it is
// unchecked. `- **ac_binding**: T1` in verification.md makes every AC at that
// tier and above carry a check (verify.command, verify.key, verify.layer,
// verify.formal), a
// rubric the Devil's Advocate scores, or a written waiver (verify.waiveBinding).
// Projects without the key are unchanged (same rollout as fail_once).

const fs = require('fs');
const path = require('path');

const TIER_ORDER = Object.freeze({ T0: 0, T1: 1, T2: 2 });

function acBindingTier(rootDir) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(rootDir, '.ai-engineering-loop', 'verification.md'), 'utf8');
  } catch {
    return null;
  }
  const match = text.match(/\*\*ac_binding\*\*:\s*`?(off|T0|T1|T2)`?/i);
  if (!match || match[1].toLowerCase() === 'off') return null;
  return match[1].toUpperCase();
}

function acBindingApplies(rootDir, run) {
  const tier = acBindingTier(rootDir);
  const runTier = run?.tier?.current;
  return Boolean(tier && Object.hasOwn(TIER_ORDER, runTier) && TIER_ORDER[runTier] >= TIER_ORDER[tier]);
}

const text = (value) => String(value || '').trim();

function isBound(criterion) {
  const verify = criterion?.verify || {};
  if (text(verify.command) || verify.key || verify.layer || (verify.formal && typeof verify.formal === 'object')) return true;
  if (Array.isArray(criterion?.rubric) && criterion.rubric.length) return true;
  // A written fail_once waiver also says why no failing check exists.
  return Boolean(text(verify.waiveBinding) || text(verify.waiveFailOnce));
}

// AC ids with no check, no rubric and no waiver.
function unboundCriteria(goal) {
  return (goal?.acceptanceCriteria || []).filter((criterion) => !isBound(criterion)).map((criterion) => criterion.id);
}

// Recorded at freeze so a later edit of verification.md cannot loosen (or
// tighten) the rule for a Run already under way.
function bindingAtFreeze(rootDir, run) {
  const tier = acBindingTier(rootDir);
  return { tier: tier || 'off', required: acBindingApplies(rootDir, run) };
}

const FIX = 'Give each listed AC verify.command (the exact test command that proves it), verify.key or verify.layer; a rubric for a subjective AC; or verify.waiveBinding: "<why no check can prove it>".';

module.exports = { acBindingTier, acBindingApplies, unboundCriteria, bindingAtFreeze, FIX };
