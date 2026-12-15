'use strict';

// `refresh` and a user-edited verification.md: the project's commands are
// the user's (repository discovery guesses them and is often wrong, e.g.
// `npm test` for a Gradle app), while the protocol text is AEL's. Merge
// instead of writing verification.md.ael-new: the user's command section and
// every `**key**: value` setting the user has win, the template's other text
// is taken, and sections only the user wrote are kept.

const COMMANDS_HEADING = '## Discovered Verification Commands';
const SETTING = /^(\s*-\s*\*\*([a-z0-9_]+)\*\*:)(.*)$/i;

// Preamble (before the first `## `) plus one entry per `## ` section.
function splitSections(text) {
  const sections = [];
  let current = { heading: null, lines: [] };
  for (const line of String(text).replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('## ')) {
      sections.push(current);
      current = { heading: line.trim(), lines: [line] };
    } else {
      current.lines.push(line);
    }
  }
  sections.push(current);
  return sections;
}

function settingsOf(sections) {
  const settings = new Map();
  for (const section of sections) {
    if (section.heading === COMMANDS_HEADING) continue;
    for (const line of section.lines) {
      const match = line.match(SETTING);
      if (match && !settings.has(match[2])) settings.set(match[2], line);
    }
  }
  return settings;
}

function trimTrailingBlank(lines) {
  const out = [...lines];
  while (out.length && out[out.length - 1].trim() === '') out.pop();
  return out;
}

function mergeVerificationMd(current, template) {
  const mine = splitSections(current);
  const theirs = splitSections(template);
  const myByHeading = new Map(mine.filter((section) => section.heading).map((section) => [section.heading, section]));
  const settings = settingsOf(mine);
  const blocks = [];
  for (const section of theirs) {
    if (section.heading === COMMANDS_HEADING && myByHeading.has(COMMANDS_HEADING)) {
      blocks.push(trimTrailingBlank(myByHeading.get(COMMANDS_HEADING).lines));
      continue;
    }
    blocks.push(trimTrailingBlank(section.lines.map((line) => {
      const match = line.match(SETTING);
      return match && settings.has(match[2]) ? settings.get(match[2]) : line;
    })));
  }
  const known = new Set(theirs.map((section) => section.heading).filter(Boolean));
  for (const section of mine) {
    if (section.heading && !known.has(section.heading)) blocks.push(trimTrailingBlank(section.lines));
  }
  return `${blocks.filter((lines) => lines.length).map((lines) => lines.join('\n')).join('\n\n')}\n`;
}

module.exports = { COMMANDS_HEADING, mergeVerificationMd, splitSections };
