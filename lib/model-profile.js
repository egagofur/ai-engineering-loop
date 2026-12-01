'use strict';

// G-05: how much structure the loop adds for the model at hand. `guided`
// (default) suits cheap models: full probe, goal critic at T1 and T2.
// `lean` suits strong models: probe caps halved, critic at T2 only. No gate
// is lowered by either profile. Effort hints are passed on to hosts that
// support per-subagent effort; others ignore them.

const fs = require('fs');
const path = require('path');

const PROFILES = Object.freeze(['guided', 'lean']);
const DEFAULT_PROFILE = 'guided';
const EFFORT_KEYS = Object.freeze(['effort_goal', 'effort_review', 'effort_maker']);
const EFFORT_VALUES = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);

function readWorkflow(rootDir) {
  try {
    return fs.readFileSync(path.join(rootDir, '.ai-engineering-loop', 'workflow.md'), 'utf8');
  } catch {
    return '';
  }
}

function keyValue(text, key) {
  const match = String(text || '').match(new RegExp(`\\*\\*${key}\\*\\*:\\s*([a-z-]+)`, 'i'));
  return match ? match[1].toLowerCase() : null;
}

function parseModelProfile(text) {
  const value = keyValue(text, 'model_profile');
  return PROFILES.includes(value) ? value : DEFAULT_PROFILE;
}

function parseEffortHints(text) {
  const hints = {};
  for (const key of EFFORT_KEYS) {
    const value = keyValue(text, key);
    if (EFFORT_VALUES.includes(value)) hints[key] = value;
  }
  return hints;
}

function modelProfile(rootDir) {
  return parseModelProfile(readWorkflow(rootDir));
}

function effortHints(rootDir) {
  return parseEffortHints(readWorkflow(rootDir));
}

module.exports = { PROFILES, DEFAULT_PROFILE, EFFORT_KEYS, EFFORT_VALUES, parseModelProfile, parseEffortHints, modelProfile, effortHints };
