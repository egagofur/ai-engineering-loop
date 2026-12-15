'use strict';

// C5 (#217): a deterministic lint for Goal Contract wording that can be read
// more than one way. It looks at each AC statement and failure case for vague
// words, open lists, `and/or`, and comparatives with no number. `goal draft`
// warns at T0/T1 and refuses at T2 (GOAL_AMBIGUOUS) unless the AC carries
// `ambiguityAccepted: "<reason>"`.

// Words that name a quality without a check. A number in the same text does
// not make them checkable ("works properly for 10 rows" is still vague).
const QUALITY = [
  ['properly', 'say what "proper" output is: the exact value, text or state'],
  ['correctly', 'say what the correct result is: the exact value, text or state'],
  ['appropriately', 'name the rule that decides what is appropriate'],
  ['appropriate', 'name the rule that decides what is appropriate'],
  ['user-friendly', 'name the observable behaviour (one click, a label, an error message)'],
  ['user friendly', 'name the observable behaviour (one click, a label, an error message)'],
  ['intuitive', 'name the observable behaviour a user sees'],
  ['easy', 'name the step count or the behaviour that makes it easy'],
  ['simple', 'name the step count or the behaviour that makes it simple'],
  ['seamless', 'name what the user does not see (no reload, no second prompt)'],
  ['seamlessly', 'name what the user does not see (no reload, no second prompt)'],
  ['robust', 'name the failure it survives (bad input, timeout, restart)'],
  ['gracefully', 'name what happens instead: the message, status or fallback'],
  ['reasonable', 'give the number or rule'],
  ['adequate', 'give the number or rule'],
  ['sufficient', 'give the number or rule'],
  ['optimal', 'give the number or rule'],
  ['works well', 'name the observable result'],
  ['as needed', 'name the condition'],
  ['as appropriate', 'name the condition'],
  ['if possible', 'say what happens when it is not possible, or drop the condition'],
  ['where possible', 'say what happens when it is not possible, or drop the condition'],
  ['and so on', 'list every case'],
  // Indonesian
  ['dengan benar', 'sebutkan hasil yang benar: nilai, teks atau keadaan persisnya'],
  ['dengan baik', 'sebutkan hasil yang bisa dilihat'],
  ['ramah pengguna', 'sebutkan perilaku yang terlihat (satu klik, label, pesan error)'],
  ['mudah', 'sebutkan jumlah langkah atau perilakunya'],
  ['sesuai kebutuhan', 'sebutkan kondisinya'],
  ['jika memungkinkan', 'sebutkan apa yang terjadi bila tidak mungkin, atau hapus syaratnya'],
  ['bila perlu', 'sebutkan kondisinya']
];

// Words about speed or size: vague only when the text gives no number.
const MEASURE = [
  ['fast', 'give a number: p95 under N ms, or N items per second'],
  ['quickly', 'give a number: within N ms or N s'],
  ['quick', 'give a number: within N ms or N s'],
  ['slow', 'give a number'],
  ['responsive', 'give a number: within N ms'],
  ['efficient', 'give a number: time, memory or calls'],
  ['efficiently', 'give a number: time, memory or calls'],
  ['scalable', 'give a load: N users, N rows'],
  ['large', 'give a size'],
  ['small', 'give a size'],
  ['many', 'give a count'],
  ['few', 'give a count'],
  ['cepat', 'beri angka: p95 di bawah N ms'],
  ['lambat', 'beri angka'],
  ['banyak', 'beri jumlahnya']
];

const COMPARATIVE = /\b(faster|slower|quicker|better|worse|smaller|larger|bigger|fewer|less|more|lebih)\b/i;
const NUMBER = /\d/;

const OPEN_LIST = [
  [/\betc\.?(?=\s|$|[,;)])/i, 'etc.', 'list every case; an open list cannot be checked'],
  [/\bdll\.?(?=\s|$|[,;)])/i, 'dll', 'sebutkan semua kasusnya'],
  [/\bdsb\.?(?=\s|$|[,;)])/i, 'dsb', 'sebutkan semua kasusnya'],
  [/(?:\w|\s)(?:\.\.\.|…)(?=\s|$|[,;)])/, '...', 'list every case; an open list cannot be checked'],
  [/\band\s*\/\s*or\b/i, 'and/or', 'pick one, or write two ACs'],
  [/\bdan\s*\/\s*atau\b/i, 'dan/atau', 'pilih salah satu, atau tulis dua AC']
];

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (phrase) => new RegExp(`(?:^|[^\\p{L}\\p{N}_-])(${escape(phrase).replace(/ /g, '\\s+')})(?=$|[^\\p{L}\\p{N}_-])`, 'iu');

// Hits in one piece of text: [{ phrase, hint }]. Each phrase once.
function ambiguousPhrases(text) {
  const value = String(text || '');
  if (!value.trim()) return [];
  const hits = [];
  const seen = new Set();
  const add = (phrase, hint) => {
    const key = phrase.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ phrase, hint });
  };
  for (const [phrase, hint] of QUALITY) {
    const m = value.match(wordRe(phrase));
    if (m) add(m[1], hint);
  }
  if (!NUMBER.test(value)) {
    for (const [phrase, hint] of MEASURE) {
      const m = value.match(wordRe(phrase));
      if (m) add(m[1], hint);
    }
    const comparative = value.match(COMPARATIVE);
    if (comparative) add(comparative[1], `"${comparative[1]}" than what? Give the baseline and a number`);
  }
  for (const [re, phrase, hint] of OPEN_LIST) {
    if (re.test(value)) add(phrase, hint);
  }
  return hits;
}

const accepted = (criterion) => Boolean(String(criterion?.ambiguityAccepted || '').trim());

// Every hit in the Goal's ACs: [{ ac, field, phrase, hint, accepted }].
function goalAmbiguity(goal) {
  const out = [];
  for (const criterion of Array.isArray(goal?.acceptanceCriteria) ? goal.acceptanceCriteria : []) {
    const id = criterion?.id || '?';
    const fields = [['statement', criterion?.statement]];
    (Array.isArray(criterion?.failureCases) ? criterion.failureCases : []).forEach((text, index) => fields.push([`failureCases[${index}]`, text]));
    for (const [field, text] of fields) {
      for (const hit of ambiguousPhrases(text)) out.push({ ac: id, field, ...hit, accepted: accepted(criterion) });
    }
  }
  return out;
}

// Hits that block a T2 draft: the ones whose AC has no ambiguityAccepted.
function blockingAmbiguity(goal) {
  return goalAmbiguity(goal).filter((hit) => !hit.accepted);
}

function formatHit(hit) {
  return `${hit.ac} ${hit.field}: "${hit.phrase}" (${hit.hint})`;
}

const FIX = 'Rewrite each listed phrase as something a command can check (a number, an exact value, a named case), or add ambiguityAccepted: "<why this wording is fine>" to the AC. Then rerun `goal draft`.';

module.exports = { ambiguousPhrases, goalAmbiguity, blockingAmbiguity, formatHit, FIX };
