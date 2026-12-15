'use strict';

// README host table generated from the registry (#52); `npm test` fails on drift.

const { HOSTS, OUT_OF_SCOPE, SHARED_SKILLS_DIR, guardrailSupport, usesSharedSkills } = require('./registry.js');
const { levelLabel } = require('./certification.js');

const START = '<!-- hosts-table:start (generated from lib/hosts/registry.js; run npm run build:hosts-table) -->';
const END = '<!-- hosts-table:end -->';

// `full (default, v1.16.0, 2026-10-20)` when certified, else the bare tier.
function certificationLabel(host) {
  const by = host.certifiedBy;
  return by ? `${host.certification} (${by.recipe}, v${by.aelVersion}, ${by.date})` : host.certification;
}

// `options.certificationDir` lets tests point at their own records (#223).
function renderHostTable(options = {}) {
  const rows = HOSTS.map((host) => {
    const skills = usesSharedSkills(host) ? `\`~/${SHARED_SKILLS_DIR}\` (shared)` : `\`~/${host.skills.dir}\``;
    const agents = host.agents ? `\`~/${host.agents.dir}\`` : 'none (in-session review)';
    const detect = [...host.detect.dirs.map((d) => `\`~/${d}\``), ...(host.detect.bins || []).map((b) => `\`${b}\``)].join(', ');
    const measured = levelLabel(host.id, options.certificationDir);
    return `| ${host.name} | \`${host.id}\` | ${certificationLabel(host)} | ${measured} | ${guardrailSupport(host)} | ${skills} | ${agents} | ${detect} |`;
  });
  return [
    START,
    '| Host | id | Certification | Measured | Guardrails | Skill folder | Reviewer agents | Detected by |',
    '|---|---|---|---|---|---|---|---|',
    ...rows,
    '',
    'Certification: **full** = a real `default` recipe run with reviewer subagents and every gate is recorded for this host; **experimental** = reviewer subagents install, no recorded run; **instruction-only** = no subagents, review runs in-session (`CONTEXT_ISOLATION_ONLY`; compact digest: `npx ai-engineering-loop docs AGENTS`).',
    '',
    'Measured: what a recorded `npx ai-engineering-loop bench certify` run on this host showed (#223). **Certified** = every certification scenario reached delivery with a verified receipt; **Partial** = the first stage that not every run reached; **Untested** = no recorded run yet.',
    '',
    'Guardrails: **enforced** = `npx ai-engineering-loop hooks install` adds native pre-tool hooks that check scope and destructive commands; **advisory** = the host has no hook API, so the guardrail is the loop instructions only.',
    '',
    `Not supported (no native skills): ${OUT_OF_SCOPE.map((h) => h.name).join(', ')}.`,
    END
  ].join('\n');
}

function replaceHostTable(text) {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start === -1 || end === -1 || end < start) throw new Error('README has no hosts-table markers');
  return text.slice(0, start) + renderHostTable() + text.slice(end + END.length);
}

module.exports = { START, END, certificationLabel, renderHostTable, replaceHostTable };
