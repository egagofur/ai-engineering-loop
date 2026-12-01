'use strict';

// G-01: how deep did the agent dig before freezing the Goal? A bench scenario
// seeds edge cases in its repo (a sibling caller, an existing validator, a past
// revert, a permission check) and lists them in `hiddenEdgeCases`. The score
// is the share of those cases the frozen Goal names in an AC statement or
// failure case. A case matches when any of its `match` keywords (case
// insensitive) or its `path` appears in that text.

function goalText(goal) {
  const parts = [];
  for (const ac of goal?.acceptanceCriteria || []) {
    parts.push(ac.statement || '');
    for (const item of ac.failureCases || []) parts.push(typeof item === 'string' ? item : JSON.stringify(item));
    if (ac.evidenceRequired) parts.push(String(ac.evidenceRequired));
  }
  for (const item of goal?.outOfScope || []) parts.push(String(item));
  return parts.join('\n').toLowerCase();
}

function caseMatched(text, edgeCase) {
  const needles = [...(edgeCase.match || []), ...(edgeCase.path ? [edgeCase.path] : [])]
    .map((needle) => String(needle).toLowerCase().trim())
    .filter(Boolean);
  return needles.some((needle) => text.includes(needle));
}

function scoreGoalDepth(goal, hiddenEdgeCases = []) {
  if (!hiddenEdgeCases.length) return { score: null, matched: [], missed: [], total: 0 };
  const text = goalText(goal);
  const matched = [];
  const missed = [];
  for (const edgeCase of hiddenEdgeCases) (caseMatched(text, edgeCase) ? matched : missed).push(edgeCase.id);
  return { score: matched.length / hiddenEdgeCases.length, matched, missed, total: hiddenEdgeCases.length };
}

function averageGoalDepth(scores) {
  const values = scores.filter((value) => typeof value === 'number');
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

module.exports = { goalText, scoreGoalDepth, averageGoalDepth };
