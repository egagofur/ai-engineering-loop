'use strict';

// R-10: commands that live in their own module. bin/ai-engineering-loop.js
// looks a command up here first and falls back to its own switch. New
// commands go here; existing ones move over without changing behaviour.

const COMMANDS = Object.freeze({
  contract: './contract.js',
  corrections: './corrections.js',
  proofs: './proofs.js',
  prove: './prove.js',
  proposals: './proposals.js',
  skills: './skills.js',
  step: './step.js',
  try: './try.js'
});

function resolveCommand(name) {
  return Object.prototype.hasOwnProperty.call(COMMANDS, name) ? require(COMMANDS[name]) : null;
}

module.exports = { COMMANDS, resolveCommand };
