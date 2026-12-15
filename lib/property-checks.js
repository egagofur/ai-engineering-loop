'use strict';

// #224: property checks. Example tests miss input classes nobody thought of
// (empty input, unicode, boundaries, ordering), which is where agent code
// breaks. AEL ships no property library: an AC binds the project's own
// runner (fast-check, Hypothesis, proptest, Go fuzz) through the existing
// catalog key, `"verify": { "key": "property" }` (or an exact
// `verify.command`). This module adds the three missing pieces:
//   - an advisory hint at `goal draft` (T2) for ACs over pure functions and
//     parsers that bind no property check;
//   - `- **property_checks**: T2|off` in verification.md (default off), which
//     makes `goal draft` at that tier refuse a Goal with no AC bound to a
//     property check, unless the Goal says why (`propertyWaiver`);
//   - the shrunk counterexample lifted out of a failing command's output.

const fs = require('fs');
const path = require('path');
const { redactHomePaths, redactSecrets } = require('./safe-context.js');

const TIER_ORDER = Object.freeze({ T0: 0, T1: 1, T2: 2 });
// Split camelCase so `parseDuration` reads as `parse Duration`.
const words = (text) => text.replace(/([a-z0-9])([A-Z])/g, '$1 $2');

const PURE = /\b(pars(e|er|ing)|seriali[sz]e|deseriali[sz]e|format(s|ter|ting)?|encod(e|er|ing)|decod(e|er|ing)|round[- ]?trip|sort(s|ed|ing)?|normali[sz]e|validat(e|or|ion)|calculat(e|es|ion)|comput(e|es|ation)|convert(s|er)?|escap(e|es|ing)|slugif(y|ies)|tokeni[sz](e|er)|idempotent|for (all|any|every) (input|value|string|number)s?|any (input|string|value))\b/i;

function propertyChecksTier(rootDir) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(rootDir, '.ai-engineering-loop', 'verification.md'), 'utf8');
  } catch {
    return null;
  }
  const match = text.match(/\*\*property_checks\*\*:\s*`?(off|T0|T1|T2)`?/i);
  if (!match || match[1].toLowerCase() === 'off') return null;
  return match[1].toUpperCase();
}

function applies(tier, runTier) {
  return Boolean(tier && Object.hasOwn(TIER_ORDER, runTier) && TIER_ORDER[runTier] >= TIER_ORDER[tier]);
}

function boundToProperty(criterion) {
  return criterion?.verify?.key === 'property' || criterion?.verify?.key === 'fuzz';
}

// ACs whose wording describes a pure function or a parser and that bind no
// property check. Advisory: the hint never blocks.
function propertySuggestions(goal) {
  return (goal?.acceptanceCriteria || [])
    .filter((criterion) => !boundToProperty(criterion))
    .filter((criterion) => PURE.test(words(`${criterion.statement || ''} ${criterion.evidenceRequired || ''} ${(criterion.failureCases || []).join(' ')}`)))
    .map((criterion) => criterion.id);
}

// When verification.md requires property checks at this tier: a Goal with no
// AC bound to `verify.key: "property"` (or `fuzz`) and no `propertyWaiver`.
function propertyRequirementProblem(rootDir, goal, runTier) {
  const tier = propertyChecksTier(rootDir);
  if (!applies(tier, runTier)) return null;
  if ((goal?.acceptanceCriteria || []).some(boundToProperty)) return null;
  if (String(goal?.propertyWaiver || '').trim()) return null;
  return {
    code: 'GOAL_PROPERTY_MISSING',
    message: `Goal draft binds no AC to a property check (property_checks: ${tier})`,
    why: `verification.md requires a property check at ${tier} and above: example tests miss input classes nobody listed (empty, unicode, boundaries, ordering). A frozen Goal cannot gain that binding later.`,
    fix: 'Give the AC over a pure function or parser "verify": { "key": "property" } (the command comes from the property line in verification.md), or set "propertyWaiver": "<why no property holds here>" on the Goal. Then rerun `goal draft`.',
    suggestions: propertySuggestions(goal)
  };
}

// The shrunk counterexample a property runner prints on failure, as a few
// redacted lines. fast-check: "Counterexample: [...]"; Hypothesis:
// "Falsifying example: f(x=...)"; proptest: "minimal failing input: ...";
// Go fuzz: "Failing input written to testdata/fuzz/..."; jqwik / QuickCheck:
// "Shrunk Sample" / "Falsified (after n tests)".
const COUNTEREXAMPLE = /(counter-?example|falsifying example|falsified|minimal failing input|failing input written to|shrunk( sample)?|property failed after)/i;

function counterexample(...outputs) {
  const lines = outputs.map((text) => String(text || '')).join('\n').split('\n');
  const index = lines.findIndex((line) => COUNTEREXAMPLE.test(line));
  if (index === -1) return null;
  const picked = lines.slice(index, index + 4).map((line) => line.trimEnd()).filter((line) => line.trim());
  const text = redactHomePaths(redactSecrets(picked.join('\n')).text).slice(0, 600);
  return text || null;
}

module.exports = { propertyChecksTier, propertySuggestions, propertyRequirementProblem, counterexample, boundToProperty };
