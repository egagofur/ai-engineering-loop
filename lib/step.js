'use strict';

// R-02: `ael step` returns exactly one next action for a Run, computed from
// its state and artifacts. A cheap model follows one instruction at a time;
// the loop becomes "call step, do it, repeat; ask the human only on
// ask_human". Steps never perform anything themselves and never grant
// approval: every human decision is an `ask_human` step with buttons, and
// the command to run after a yes carries `--by <name>`, which the agent fills
// with the human's own name.

const fs = require('fs');
const path = require('path');
const { runsDir, TERMINAL_STATES } = require('./run-state.js');

const CLI = 'npx ai-engineering-loop';
const KINDS = Object.freeze(['do', 'command', 'artifact', 'ask_human', 'done']);
const HUMAN_FIX = /--by\b|--approve\b|\bgoal freeze\b|\bimpact (confirm|skip)\b|\bnode approve\b|AEL_GOAL_FREEZE_OK/;

function step(kind, fields) {
  return { kind, ...fields };
}

// Pure: state + probes -> one step. Probes are gathered by probeRun so tests
// can drive every branch without a repository.
function computeStep(run, probes = {}) {
  const id = run.runId;
  const tier = probes.tier || run.tier?.current || null;
  const failure = probes.lastFailure;
  // DA-01: a fix that needs a human (freeze, approve, confirm, any --by) never
  // becomes agent work; the state switch below asks with ask_human instead.
  const needsHuman = HUMAN_FIX.test(String(failure?.fix || ''));
  if (failure && failure.fix && !needsHuman && !TERMINAL_STATES.has(run.state)) {
    return step('do', {
      stage: failure.gate,
      text: `The ${failure.gate} gate failed (${failure.rule}). Do what its fix says, then retry the gate.`,
      fix: failure.fix,
      command: `${CLI} gate ${failure.gate} --run ${id} --json`,
      docs: null
    });
  }
  switch (run.state) {
    case 'STARTED': {
      if (!probes.probed && tier && tier !== 'T0') {
        return step('command', {
          stage: 'goal',
          text: 'Probe the repository before drafting: callers, tests, past fixes and nearby rules this change can break. Each row becomes an AC, an out-of-scope note with a reason, or a question for the human.',
          command: `${CLI} goal probe --run ${id} --json`,
          docs: 'loop-goal'
        });
      }
      if (!probes.goalDrafted) {
        return step('artifact', {
          stage: 'goal',
          text: `Draft the Goal Contract: restate the problem (Problem, Done-when, Fail-if, Unknowns), then a failure table of acceptance criteria.${probes.probeRows ? ` Answer all ${probes.probeRows} probe rows in probeAnswers.` : ''} Look facts up yourself; ask the human only for decisions.`,
          artifact: '.ai-engineering-loop/drafts/goal.json',
          command: `${CLI} goal draft --json --run ${id} --file .ai-engineering-loop/drafts/goal.json --revision ${probes.goalRevision || 0}`,
          docs: 'loop-goal'
        });
      }
      if (probes.criticNeeded && !probes.criticDone) {
        return step('do', {
          stage: 'goal',
          text: 'Spawn a fresh goal-critic subagent with only the draft Goal, RUN_DIR/probe.json and the impact preview. Save its output to a file, then ingest it with its usage (--unavailable or --input/--output).',
          command: `${CLI} goal critic --run ${id} --file <output> --unavailable --json`,
          docs: 'loop-goal'
        });
      }
      if (run.mode === 'UNATTENDED') {
        // DA-02: nobody is there to freeze; an unattended Run stops here.
        return step('done', { stage: 'escalated', text: 'UNATTENDED Runs need a Goal a human froze before the Run started. Stop and report; do not freeze it yourself.', docs: 'overnight-contract' });
      }
      return step('ask_human', {
        stage: 'goal',
        // One human stop for the Goal and its blast radius: the impact preview
        // from \`goal draft\` is shown with it and the freeze confirms both.
        text: `Show the drafted Goal (\`goal show --human\`) and the files it may touch (\`impactPreview\` in the \`goal draft\` output; if it is empty or has \`warnings\`, show them, and the freeze leaves the files as a separate question)${probes.unknowns?.length ? ` and these open questions: ${probes.unknowns.map((item) => `${item.id} ${item.question}`).join('; ')}` : ''}${probes.criticItems ? `; also show the goal-critic's ${probes.criticItems} item(s)` : ''}, then ask the human to freeze it.`,
        question: 'Freeze this Goal Contract and the files it may touch?',
        buttons: ['Freeze', 'Revise'],
        onYes: `${CLI} goal freeze --json --latest --run ${id} --by "<their name>" --confirm-impact`,
        onNo: `Revise .ai-engineering-loop/drafts/goal.json with the human's changes, then ${CLI} goal draft --json --run ${id} --file .ai-engineering-loop/drafts/goal.json --revision ${probes.goalRevision || 0}`,
        docs: 'loop-goal'
      });
    }
    case 'GOAL_FROZEN': {
      if (probes.impactStatus === 'DRAFT' && run.mode !== 'UNATTENDED' && probes.impactEmpty) {
        // An empty map cannot be confirmed: the human names the files or skips it.
        const why = probes.impactWarnings?.length ? ` It is empty because: ${probes.impactWarnings.map((item) => String(item).replace(/\.$/, '')).join('; ')}.` : ' It is empty.';
        return step('ask_human', {
          stage: 'impact',
          text: `The blast-radius map lists no files.${why} Ask the human which files or folders this change may touch (offer the ones you found while investigating).`,
          question: 'Which files may this change touch?',
          buttons: ['Name files', 'Skip map'],
          onYes: `${CLI} impact confirm --run ${id} --by "<their name>" --allow <glob> (one --allow per file or folder the human named)`,
          onNo: `${CLI} impact skip --run ${id} --by "<their name>" --reason "<why there is no map>"`,
          docs: 'blast-radius-map'
        });
      }
      if (probes.impactStatus === 'DRAFT' && run.mode !== 'UNATTENDED') {
        return step('ask_human', {
          stage: 'impact',
          text: `Show the blast-radius map (\`impact show --run ${id}\`) and ask the human to confirm it.`,
          question: 'Confirm the files this change may touch?',
          buttons: ['Confirm', 'Edit'],
          onYes: `${CLI} impact confirm --run ${id} --by "<their name>"`,
        onNo: `${CLI} impact confirm --run ${id} --by "<their name>" --allow <glob> --remove <path> (with the human's edits)`,
          docs: 'blast-radius-map'
        });
      }
      if (probes.readyApproval && run.mode !== 'UNATTENDED') {
        // A recipe approval between the Goal and the Maker (e.g.
        // impact-confirm-t2): ask it now, not after \`gate maker\` refuses.
        const node = probes.readyApproval;
        return step('ask_human', {
          stage: 'approval',
          text: `The workflow asks for an approval before the Maker starts: ${node.message || node.id}`,
          question: node.message || `Approve ${node.id}?`,
          buttons: ['Approve', 'Not yet'],
          onYes: `${CLI} node approve ${node.id} --yes --by "<their name>" --run ${id}`,
          onNo: 'Stop and report what the human wants changed before the Maker starts.',
          docs: 'workflow-recipes'
        });
      }
      return step('do', {
        stage: 'maker',
        text: tier === 'T0'
          ? 'Make the change.'
          : 'Write one red test per acceptance criterion (bugs: a red repro), make them green, then gate the diff.',
        command: `${CLI} gate maker --from-git --run ${id} --json`,
        docs: 'loop-maker'
      });
    }
    case 'MAKER_COMPLETE':
      return step('command', {
        stage: 'verification',
        text: 'Record verification evidence for the gated diff.',
        // --related needs a test_related command; without one it only fails
        // with NO_RELATED_COMMAND, so fall back to the full plan.
        command: `${CLI} verify ${tier === 'T0' || probes.hasRelatedCommand === false ? '' : '--related '}--run ${id} --json`.replace(/\s+/g, ' '),
        docs: 'loop-verify'
      });
    case 'VERIFIED': {
      if (probes.proveMissing) {
        return step('command', {
          stage: 'verification',
          text: `Prove the formal model(s) the Goal binds (${probes.proveMissing.join(', ')}): the adapter checks every frozen property, ael checks vacuity, mutations, staleness and the Approximations ledger.`,
          command: `${CLI} prove run --run ${id} --json`,
          docs: 'prove'
        });
      }
      if (probes.failOnceMissing) {
        return step('command', {
          stage: 'verification',
          text: 'verification.md sets fail_once for this tier: show each AC check fails with the change reverted and catches planted bugs.',
          command: `${CLI} verify mutate --run ${id} --json`,
          docs: 'proof-ledger'
        });
      }
      if (!probes.claimedVsRealityReady) {
        // `verify` already scaffolded the file. Name what is missing and go
        // straight to the review pack, which refuses until every row is ready;
        // no extra `step` call between filling the file and the review.
        const problems = probes.claimedVsRealityProblems || [];
        return step('artifact', {
          stage: 'review',
          text: `Fill every Claimed and Reality cell from the recorded command output (Layer L1/L2/L3)${problems.length ? `; fix: ${problems.join(' | ')}` : ''}. Then build the review pack and continue with the Devil's Advocate (loop-review).`,
          artifact: '.ai-engineering-loop/tasks/claimed-vs-reality.md',
          ...(problems.length ? { problems } : {}),
          command: `${CLI} review-pack --run ${id} --json`,
          then: `${CLI} review ingest --run ${id} --child-id <id> --file <output> --unavailable --json`,
          docs: 'loop-verify'
        });
      }
      if (tier === 'T0') {
        return step('command', { stage: 'review', text: 'T0 has no Devil\'s Advocate; gate the review.', command: `${CLI} gate review --run ${id} --json`, docs: null });
      }
      return step('do', {
        stage: 'review',
        text: 'Build the review pack, spawn a fresh Devil\'s Advocate with the pack path and claimed-vs-reality.md, then ingest its output with its usage (--unavailable or --input/--output).',
        command: `${CLI} review-pack --run ${id} --json`,
        then: `${CLI} review ingest --run ${id} --child-id <id> --file <output> --unavailable --json`,
        docs: 'loop-review'
      });
    }
    case 'REVIEWED': {
      if (probes.proveIncomplete) {
        return step('command', {
          stage: 'judge',
          text: `Judge PASS needs every formal target complete; open: ${probes.proveIncomplete.join(', ')}. Fix the model or the code, then prove again (or issue ITERATE with the problem as a judgeFinding).`,
          command: `${CLI} prove status --run ${id} --json`,
          docs: 'prove'
        });
      }
      if (probes.failOnceMissing) {
        return step('command', {
          stage: 'judge',
          text: 'verification.md sets fail_once for this tier: Judge PASS needs each AC check to fail with the change reverted and to catch planted bugs.',
          command: `${CLI} verify mutate --run ${id} --json`,
          docs: 'proof-ledger'
        });
      }
      if (probes.judgeRequired) {
        return step('do', {
          stage: 'judge',
          text: 'Spawn a fresh Judge with the ledger and contract only, record its usage, write verdict.json, then gate it.',
          artifact: `.ai-engineering-loop/runs/${id}/verdict.json`,
          command: `${CLI} gate judge --run ${id} --json`,
          docs: 'loop-judge'
        });
      }
      return step('command', { stage: 'judge', text: 'No Judge subagent needed; the CLI writes the deterministic verdict.', command: `${CLI} gate judge --run ${id} --json`, docs: null });
    }
    case 'JUDGED_PASS': {
      if (probes.finalVerification && probes.finalVerification.required && !probes.finalVerification.satisfied) {
        return step('command', { stage: 'deliver', text: 'Run the full suite once before delivery.', command: `${CLI} verify --final --run ${id} --json`, docs: 'loop-verify' });
      }
      if (run.mode === 'UNATTENDED') {
        return step('command', { stage: 'deliver', text: 'Deliver per the overnight contract.', command: `${CLI} deliver --run ${id} --json`, docs: 'loop-deliver' });
      }
      if (probes.unacceptedDrift?.length) {
        // R-06: drift is one question at Deliver, not a warning per file.
        const files = probes.unacceptedDrift;
        return step('ask_human', {
          stage: 'impact',
          text: `Show the ${files.length} file(s) changed outside the confirmed impact map and why each was needed, then ask the human.`,
          question: `${files.length} file(s) changed outside the confirmed map (${files.slice(0, 5).join(', ')}${files.length > 5 ? ', ...' : ''}). Accept them?`,
          buttons: ['Accept', 'Revise'],
          onYes: `${CLI} impact confirm --run ${id} --by "<their name>" ${files.map((file) => `--allow ${file}`).join(' ')}`,
          onNo: `${CLI} run --reopen --run ${id} --reason "revert out-of-map changes", then remove those changes and redo the loop`,
          docs: 'blast-radius-map'
        });
      }
      if (probes.deliveryApprovedBy) {
        // The yes is already recorded (delivery.json): do not ask again.
        return step('do', {
          stage: 'deliver',
          text: 'Delivery is approved. Commit, push and open the PR/MR per the adapter, then finish delivery. Replace --no-follow-ups with one --follow-up "<title>: <evidence>" per item left out of scope.',
          command: `${CLI} deliver --run ${id} --approve --by ${JSON.stringify(probes.deliveryApprovedBy)} --destination <pr|mr|local> --summary "<one line>" --no-follow-ups "<reason>" --json`,
          docs: 'loop-deliver'
        });
      }
      return step('ask_human', {
        stage: 'deliver',
        text: 'Show the Judge verdict, the receipt summary and any drift, then ask the human to approve delivery.',
        question: 'Approve delivery (commit, push, open the PR/MR)?',
        buttons: ['Approve', 'Hold'],
        onYes: `${CLI} deliver --run ${id} --approve --by "<their name>"`,
        onNo: 'Hold: stop and wait for the human. Do not deliver.',
        docs: 'loop-deliver'
      });
    }
    case 'DELIVERED': {
      if (!probes.followUpsWritten) {
        return step('artifact', {
          stage: 'follow-ups',
          text: 'Write the follow-ups this Run found: work left out of scope, findings recorded as out-of-scope, debt accepted. Each item has a title and evidence. None: write an empty list with a reason.',
          artifact: `.ai-engineering-loop/runs/${id}/follow-ups.json`,
          example: '{ "items": [{ "title": "...", "evidence": "F-3 out-of-scope" }] } or { "items": [], "reason": "nothing left" }',
          docs: 'loop-report'
        });
      }
      return step('done', {
        stage: 'done',
        text: probes.proposal
          ? `Delivered. Report the receipt and follow-ups, then offer this one proposal: "${probes.proposal.title}" (Ya / Nanti / Jangan tanya lagi). On Ya run its apply, then proposals accept.`
          : 'Delivered. Report the receipt and the follow-ups.',
        ...(probes.proposal ? { proposal: probes.proposal } : {}),
        docs: 'loop-report'
      });
    }
    case 'REPORTED':
      return step('done', { stage: 'done', text: 'Report-only Run is complete.', docs: 'loop-report' });
    case 'ESCALATED':
      return step('done', { stage: 'escalated', text: 'Escalated: tell the human why (verdict reason) and what decision is needed.', docs: 'escalation-policy' });
    case 'CANCELLED':
      return step('done', { stage: 'cancelled', text: 'Cancelled. Start a new Run for new work.', docs: null });
    default:
      return step('do', { stage: 'unknown', text: `Unknown Run state ${run.state}; run \`${CLI} status\`.`, command: `${CLI} status --json`, docs: null });
  }
}

function lastUnresolvedFailure(rootDir, run) {
  const rows = require('./gate-failures.js').readGateFailures(rootDir, run.runId);
  const last = rows.at(-1);
  if (!last) return null;
  // A failure is resolved once any later history entry exists.
  const lastHistory = (run.history || []).at(-1);
  const failedAt = Date.parse(last.at) || 0;
  const movedAt = Date.parse(lastHistory?.at || lastHistory?.timestamp || '') || 0;
  return failedAt > movedAt ? last : null;
}

function probeRun(rootDir, run) {
  const dir = path.join(runsDir(rootDir), run.runId);
  const probes = { tier: run.tier?.current || null };
  const probeDoc = require('./goal-probe.js').loadProbe(rootDir, run.runId);
  probes.probed = Boolean(probeDoc);
  probes.probeRows = probeDoc?.rows?.length || 0;
  try {
    const draft = require('./goal-runtime.js').loadGoalDraft(rootDir, run.runId);
    probes.goalDrafted = Boolean(draft);
    probes.goalRevision = draft?.metadata?.revision || 0;
    probes.unknowns = probeDoc && draft ? require('./goal-probe.js').unknownQuestions(probeDoc, draft.contract) : [];
    // G-04: a fresh critic reads the draft before the freeze question (T2 always; T1 with the guided profile).
    const profile = require('./model-profile.js').modelProfile(rootDir);
    probes.criticNeeded = Boolean(draft) && (probes.tier === 'T2' || (probes.tier === 'T1' && profile === 'guided'))
      && !require('./ablation.js').ablated(rootDir, 'critic', run.runId);
    const critic = readJsonSafe(path.join(dir, 'goal-critic.json'));
    probes.criticDone = Boolean(critic && Number(critic.revision) === probes.goalRevision);
    probes.criticItems = probes.criticDone ? (critic.items || []).length : 0;
  } catch {
    probes.goalDrafted = fs.existsSync(path.join(dir, 'goal-draft.json'));
    probes.goalRevision = 0;
  }
  if (run.state === 'MAKER_COMPLETE') {
    try {
      probes.hasRelatedCommand = Boolean(require('./verification-lanes.js').verificationCommands(rootDir).test_related);
    } catch {
      probes.hasRelatedCommand = false;
    }
  }
  if (run.state === 'GOAL_FROZEN' && run.workflow) {
    try {
      const { loadWorkflow, NODE_STATES } = require('./workflow-runtime.js');
      const workflow = loadWorkflow(rootDir, run.runId);
      const ready = workflow.plan.nodes.find((node) => node.type === 'approval' &&
        workflow.state.nodes[node.id]?.status === NODE_STATES.READY);
      probes.readyApproval = ready ? { id: ready.id, message: ready.message || ready.displayName || null } : null;
    } catch {
      probes.readyApproval = null;
    }
  }
  try {
    const map = require('./impact-map.js').loadImpactMap(rootDir, run.runId);
    probes.impactStatus = map?.status || null;
    probes.impactEmpty = Boolean(map) && !(map.files || []).length && !(map.tests || []).length;
    probes.impactWarnings = map?.warnings || [];
  } catch {
    probes.impactStatus = null;
  }
  if (run.state === 'VERIFIED' || run.state === 'REVIEWED') {
    try {
      const prove = require('./prove.js');
      const { loadFrozenGoal } = require('./claimed-vs-reality.js');
      const goal = loadFrozenGoal(rootDir, run);
      const targets = prove.runTargets(rootDir, run, goal);
      const value = targets.length ? prove.readProve(rootDir, run) : null;
      const missing = targets.filter((target) => !value?.targets.some((entry) => entry.model === target.model)).map((target) => target.model);
      probes.proveMissing = missing.length ? missing : null;
      const open = targets.filter((target) => value?.targets.some((entry) => entry.model === target.model && entry.status !== 'complete')).map((target) => target.model);
      probes.proveIncomplete = open.length ? open : null;
    } catch {
      probes.proveMissing = null;
      probes.proveIncomplete = null;
    }
    try {
      const mutation = require('./mutation.js');
      const { loadFrozenGoal } = require('./claimed-vs-reality.js');
      const current = mutation.readMutation(rootDir, run.runId);
      probes.failOnceMissing = (!current || current.diffHash !== run.artifacts?.diff?.sha256)
        && mutation.failOnceProblems(rootDir, run, loadFrozenGoal(rootDir, run)).code === 'FAIL_ONCE_UNPROVEN';
    } catch {
      probes.failOnceMissing = false;
    }
  }
  if (run.state === 'VERIFIED') {
    try {
      const claimed = require('./gates.js').claimedVsRealityStatus(rootDir, run);
      probes.claimedVsRealityReady = claimed.ready;
      probes.claimedVsRealityProblems = claimed.problems || [];
    } catch {
      probes.claimedVsRealityReady = false;
    }
  }
  if (run.state === 'REVIEWED') {
    try {
      probes.judgeRequired = Boolean(require('./gates.js').judgeRequirement(rootDir, run)?.required);
    } catch {
      probes.judgeRequired = true;
    }
  }
  if (run.state === 'JUDGED_PASS') {
    try {
      probes.finalVerification = require('./verification-lanes.js').finalVerificationStatus(rootDir, run);
    } catch {
      probes.finalVerification = null;
    }
    probes.unacceptedDrift = unacceptedDrift(rootDir, run);
    const delivery = readJsonSafe(path.join(dir, 'delivery.json'));
    probes.deliveryApprovedBy = delivery?.humanApproved === true && delivery.approvedBy ? String(delivery.approvedBy) : null;
  }
  if (run.state === 'DELIVERED') {
    // The delivery gate already required follow-ups (delivery.json or
    // follow-ups.json); asking again would cost a turn for nothing.
    probes.followUpsWritten = require('./gates.js').followUpsStatus(rootDir, run, readJsonSafe(path.join(dir, 'delivery.json'))).ok;
    // DA-03: proposals wait for a human; UNATTENDED Runs never offer one.
    if (probes.followUpsWritten && run.mode !== 'UNATTENDED') {
      try {
        const top = require('./proposals.js').listProposals(rootDir, { home: require('./sync-hosts.js').homeDir(), limit: 1 })[0];
        probes.proposal = top ? { id: top.id, title: top.title, why: top.why, apply: top.apply } : null;
      } catch {
        probes.proposal = null;
      }
    }
  }
  probes.lastFailure = lastUnresolvedFailure(rootDir, run);
  return probes;
}

function unacceptedDrift(rootDir, run) {
  try {
    const impact = require('./impact-map.js');
    const drift = impact.loadImpactDrift(rootDir, run.runId);
    const map = impact.loadImpactMap(rootDir, run.runId);
    if (!drift || !map || map.status === 'SKIPPED') return [];
    const allowed = map.scope?.allowedPaths || [];
    return (drift.outOfMap || []).filter((file) => !impact.matchesAnyGlob(file, allowed));
  } catch {
    return [];
  }
}

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// R-07: the one state a human sees. Blocked = the same gate failed three
// times in a row without the Run moving on.
const BLOCKED_AFTER = 3;

function probeFailure(rootDir, run) {
  try {
    return lastUnresolvedFailure(rootDir, run);
  } catch {
    return null;
  }
}

function visibleState(result, failure) {
  if (result.kind === 'done') return { state: 'done', text: result.text };
  if (result.kind === 'ask_human') return { state: 'waiting_on_you', question: result.question, buttons: result.buttons };
  if (failure && failure.attempt >= BLOCKED_AFTER) return { state: 'blocked', gate: failure.gate, rule: failure.rule, attempts: failure.attempt };
  return { state: 'working', stage: result.stage };
}

function nextStep(rootDir, run) {
  const result = computeStep(run, probeRun(rootDir, run));
  // G-05: per-stage effort hint for hosts that support it.
  const hints = require('./model-profile.js').effortHints(rootDir);
  const effortKey = { goal: 'effort_goal', review: 'effort_review', judge: 'effort_review', maker: 'effort_maker' }[result.stage];
  if (effortKey && hints[effortKey]) result.effort = hints[effortKey];
  const skills = run.state === 'GOAL_FROZEN' || run.state === 'STARTED'
    ? require('./skills-catalog.js').suggestSkills(rootDir, { task: run.task || '', paths: impactPaths(rootDir, run) })
    : [];
  return { runId: run.runId, state: run.state, tier: run.tier?.current || null, mode: run.mode || 'ASSISTED', visible: visibleState(result, probeFailure(rootDir, run)), step: result, ...(skills.length ? { skills } : {}) };
}

function impactPaths(rootDir, run) {
  try {
    const map = require('./impact-map.js').loadImpactMap(rootDir, run.runId);
    return (map?.files || []).map((item) => (typeof item === 'string' ? item : item.path)).filter(Boolean);
  } catch {
    return [];
  }
}

module.exports = { KINDS, BLOCKED_AFTER, computeStep, probeRun, nextStep, visibleState };
