<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import Count from '../components/Count.svelte';
  import Spark from '../components/Spark.svelte';
  import StageDots from '../components/StageDots.svelte';
  import LoopBoard from '../components/LoopBoard.svelte';
  import { studio, waits, liveRuns, openLayer, pinnedFirst } from '../store.svelte.js';
  import { go } from '../router.svelte.js';
  import { page } from '../motion.js';
  import { css } from '../css.js';
  import { dayLabel, duration, outcome, relative, STAGE_NAMES } from '../../js/workspace-format.js';

  let { onfreeze, oncancel = () => {} } = $props();
  let root = $state();

  const WAIT_TITLE = { freeze: 'Goal waiting for Freeze', approval: 'Delivery waiting for approval', question: 'The agent asks you something' };
  const WAIT_SHORT = { freeze: 'freeze', approval: 'approval', question: 'question' };

  const queue = $derived(waits(studio.projects));
  const live = $derived(liveRuns(studio.projects));
  const first = $derived(queue[0] || null);
  const week = $derived(studio.now - 7 * 86_400_000);
  const delivered = $derived(studio.runs.filter((run) => run.outcome === 'delivered' && Date.parse(run.endedAt) >= week));
  const firstPass = $derived(delivered.filter((run) => (run.iterations || 1) === 1).length);
  const startsPerDay = $derived.by(() => {
    const days = Array.from({ length: 12 }, () => 0);
    const today = new Date(studio.now);
    today.setHours(0, 0, 0, 0);
    for (const run of studio.runs) {
      const ago = Math.floor((today.getTime() - new Date(run.startedAt).setHours(0, 0, 0, 0)) / 86_400_000);
      if (ago >= 0 && ago < 12) days[11 - ago] += 1;
    }
    return days;
  });
  const cards = $derived(studio.inbox.cards.filter((card) => card.watched !== false));
  const newCards = $derived(studio.inbox.events.filter((event) => event.kind === 'new' && Date.parse(event.at) >= studio.now - 86_400_000).length);
  const kinds = $derived(queue.reduce((acc, item) => ({ ...acc, [item.run.waiting.kind]: (acc[item.run.waiting.kind] || 0) + 1 }), {}));
  const stageWeek = $derived.by(() => {
    const totals = { goal: 0, maker: 0, verify: 0, review: 0, judge: 0, deliver: 0 };
    let wait = 0;
    for (const run of studio.runs) {
      if (Date.parse(run.startedAt) < week) continue;
      for (const stage of run.stages || []) totals[stage.stage] += stage.ms;
      wait += run.waits ? run.waits.totalMs : 0;
    }
    const sum = Object.values(totals).reduce((a, b) => a + b, 0);
    return { sum, wait, items: Object.entries(totals).map(([stage, ms]) => ({ stage, ms, share: sum ? ms / sum : 0 })) };
  });
  const recent = $derived(studio.runs.slice(0, 5));
  const projects = $derived(pinnedFirst([...studio.projects].filter((project) => project.run || project.state === 'missing').sort((a, b) => ({ waiting: 0, working: 1, idle: 2, missing: 3 }[a.state] - { waiting: 0, working: 1, idle: 2, missing: 3 }[b.state]) || a.name.localeCompare(b.name))).slice(0, 7));
  const progress = (run) => {
    if (!run) return 0;
    const ring = run.ring || [];
    return ring.filter((item) => item.status === 'done' || item.status === 'skipped').length / Math.max(1, ring.length);
  };

  onMount(() => page(root));
</script>

<div class="page" bind:this={root}>
  <PageHead title="Studio" mark={1}>
    {#snippet sub()}
      {dayLabel(new Date(studio.now).toISOString(), studio.now)} · {live.length} Run{live.length === 1 ? '' : 's'} moving
      {#if queue.length}· <a class="linkbtn" href="#/studio" onclick={(event) => { event.preventDefault(); openLayer({ type: 'run', projectId: first.run.targetId, runId: first.run.runId }); }}>{queue.length} waiting for you</a>{/if}
    {/snippet}
    {#snippet actions()}
      <span class="statchip statchip--plain" data-tip="Studio reads your projects every 2 seconds">
        <span><b>{studio.live === 'live' ? 'Live' : studio.live === 'offline' ? 'Offline' : 'Reconnecting'}</b><small>{studio.projects.length} project{studio.projects.length === 1 ? '' : 's'} watched</small></span>
      </span>
      <a class="btn btn--primary" href="#/inbox"><Icon name="inbox" />Open inbox</a>
    {/snippet}
  </PageHead>

  <section class="kpis" aria-label="Today">
    <article class="kpi kpi--ink">
      <span class="kpi__label"><Icon name="bolt" />Runs moving</span>
      <span class="kpi__value"><Count value={live.length} /></span>
      <span class="kpi__foot">{live.length - queue.length} working · {queue.length} waiting<Spark values={startsPerDay} tips={startsPerDay.map((n, index) => `${new Date(Date.now() - (startsPerDay.length - 1 - index) * 86_400_000).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}: ${n} Run${n === 1 ? '' : 's'} started`)} /></span>
    </article>
    <article class="kpi">
      <span class="kpi__label"><Icon name="flag" />Waiting for you</span>
      <span class="kpi__value"><Count value={queue.length} /></span>
      <span class="kpi__foot">
        {#each Object.entries(kinds) as [kind, n] (kind)}<span class="chip-mini is-brand">{n} {WAIT_SHORT[kind]}</span>{:else}<span>All clear</span>{/each}
      </span>
    </article>
    <article class="kpi">
      <span class="kpi__label"><Icon name="card" />Cards for you</span>
      <span class="kpi__value"><Count value={cards.length} /></span>
      <span class="kpi__foot">{#if newCards}<span class="chip-mini is-brand">{newCards} new today</span>{/if}{#if studio.inbox.errors.length}<span class="chip-mini is-bad">GitLab needs attention</span>{:else if !studio.inboxLoaded}<span>Checking GitLab…</span>{:else}<span>From GitLab</span>{/if}</span>
    </article>
    <article class="kpi">
      <span class="kpi__label"><Icon name="pass" />Delivered this week</span>
      <span class="kpi__value"><Count value={delivered.length} /></span>
      <span class="kpi__foot">{firstPass} passed the Judge first time</span>
    </article>
  </section>

  <div class="grid">
    <section class="card card--flush s-8 xl-12" aria-labelledby="loop-h">
      <header class="chead">
        <div class="chead__text"><h2 id="loop-h">On the loop</h2><p>Every Run that is moving, by the stage it has reached</p></div>
        <a class="ibtn ibtn--sm" href="#/runs" aria-label="All Runs"><Icon name="arrowR" /></a>
      </header>
      <LoopBoard items={live} onopen={(row) => openLayer({ type: 'run', projectId: row.targetId, runId: row.run.runId })} />
    </section>

    <section class="card card--ink card--col s-4 xl-12" aria-labelledby="needs-h">
      <header class="chead">
        <div class="chead__text"><h2 id="needs-h">Needs you</h2><p>{studio.me.actor ? `Signed in as ${studio.me.actor}` : 'Your decisions'}</p></div>
        <span class="live" class:is-brand={queue.length} class:is-off={!queue.length} aria-hidden="true"></span>
      </header>
      {#if first}
        <div class="needs">
          <span class="needs__when">{WAIT_TITLE[first.run.waiting.kind]} · {relative(first.run.waiting.since, studio.now)}</span>
          <b class="needs__title">{first.run.task || first.run.runId}</b>
          <span class="needs__meta">{first.project.name} · {first.run.tier || 'T?'} · iteration {first.run.iteration || 1} of {first.run.maxIterations || 1}</span>
          <div class="needs__foot">
            <button type="button" class="btn btn--sm btn--ghost-ink" onclick={() => openLayer({ type: 'run', projectId: first.run.targetId, runId: first.run.runId })}>Open</button>
            {#if first.run.waiting.kind === 'freeze'}
              <button type="button" class="btn btn--sm btn--light" onclick={(event) => onfreeze({ projectId: first.run.targetId, runId: first.run.runId, goalHash: first.run.waiting.goalHash, origin: { x: event.clientX, y: event.clientY } })}>{studio.me.actorValid ? `Freeze as ${studio.me.actor}` : 'Freeze…'}</button>
            {:else}
              <span class="muted">Answer in your agent host</span>
            {/if}
            <button type="button" class="btn btn--sm btn--ghost-ink" onclick={(event) => oncancel({ projectId: first.run.targetId, runId: first.run.runId, title: first.run.task || first.run.runId, origin: { x: event.clientX, y: event.clientY } })} aria-label="Cancel this Run"><Icon name="stop" size="sm" />Cancel</button>
          </div>
        </div>
        {#if queue.length > 1}
          <div class="needs__then">
            <span class="eyebrow">After that</span>
            {#each queue.slice(1, 4) as item (item.run.targetId + item.run.runId)}
              <button type="button" class="nrow" onclick={() => openLayer({ type: 'run', projectId: item.run.targetId, runId: item.run.runId })}>
                <span class="nrow__t">{WAIT_SHORT[item.run.waiting.kind]}</span>
                <span class="cell"><b>{item.run.task || item.run.runId}</b><small>{item.project.name} · {relative(item.run.waiting.since, studio.now)}</small></span>
                <Icon name="chevR" />
              </button>
            {/each}
          </div>
        {/if}
      {:else}
        <div class="empty"><b>Nothing waits for you.</b>New freezes, approvals and questions show here the moment an agent asks.</div>
      {/if}
    </section>

    <section class="card card--flush s-7 xl-12" aria-labelledby="proj-h">
      <header class="chead">
        <div class="chead__text"><h2 id="proj-h">Projects</h2><p>Latest Run per project · stage dots show where it is</p></div>
        <a class="btn btn--sm" href="#/projects">All projects</a>
      </header>
      <div class="plist">
        {#each projects as project (project.id)}
          <button type="button" class="prow" onclick={() => (project.run ? openLayer({ type: 'run', projectId: project.id, runId: project.run.runId }) : go('runs', { project: project.id }))}>
            <span class="cell"><b>{project.name}</b><small>{project.run ? project.run.task || 'Untitled Run' : project.state === 'missing' ? 'Folder missing' : 'No active Run'}</small></span>
            {#if project.run}<StageDots ring={project.run.ring} waiting={Boolean(project.run.waiting)} />{:else}<span></span>{/if}
            <span class="prow__fig">{!project.run ? '—' : project.run.finished ? outcome({ outcome: project.run.state.toLowerCase() }).label : `${Math.round(progress(project.run) * 100)}%`}</span>
            <span class="prow__due" class:is-now={project.state === 'waiting'}>{project.state === 'waiting' ? 'Needs you' : !project.run ? '' : project.run.finished ? relative(project.run.endedAt, studio.now) : duration(project.run.elapsedMs)}</span>
          </button>
        {:else}
          <p class="empty"><b>No projects yet.</b>Add one from the Projects page, or run <span class="mono">ael init</span> in a repository.</p>
        {/each}
      </div>
    </section>

    <section class="card card--flush s-5 xl-12" aria-labelledby="recent-h">
      <header class="chead">
        <div class="chead__text"><h2 id="recent-h">Recent Runs</h2><p>Across every project, newest first</p></div>
        <a class="btn btn--sm" href="#/runs">Run log</a>
      </header>
      <div class="flist">
        {#each recent as run (run.projectId + run.runId)}
          {@const result = outcome(run)}
          <button type="button" class="frow" onclick={() => openLayer({ type: 'run', projectId: run.projectId, runId: run.runId })}>
            <span class="frow__ico is-{result.tone}"><Icon name={result.icon} /></span>
            <span class="cell"><b>{run.title}</b><small>{run.projectName} · {relative(run.startedAt, studio.now)}</small></span>
            <span class="frow__end">{result.label}</span>
          </button>
        {:else}
          <p class="empty">{studio.runsLoaded ? 'No Runs recorded yet.' : 'Reading the run log…'}</p>
        {/each}
      </div>
    </section>

    <section class="card s-7 xl-12" aria-labelledby="time-h">
      <header class="chead">
        <div class="chead__text"><h2 id="time-h">Where the time went</h2><p>Runs started in the last 7 days · {duration(stageWeek.sum)} in total</p></div>
        <a class="btn btn--sm" href="#/runs">Details</a>
      </header>
      {#if stageWeek.sum}
        <div class="strip" aria-hidden="true">{#each stageWeek.items as item (item.stage)}<i use:css={{ flex: `${item.share} 0 0` }} data-tip={`${STAGE_NAMES[item.stage]} · ${duration(item.ms)} · ${Math.round(item.share * 100)}%`}></i>{/each}</div>
        <dl class="kv mt-14">
          {#each stageWeek.items as item (item.stage)}<dt>{STAGE_NAMES[item.stage]}</dt><dd>{duration(item.ms)} · {Math.round(item.share * 100)}%</dd>{/each}
          <dt>Runs waited for you</dt><dd>{duration(stageWeek.wait)}</dd>
        </dl>
      {:else}
        <p class="empty">No Run started this week yet.</p>
      {/if}
    </section>

    <section class="card card--flush s-5 xl-12" aria-labelledby="cards-h">
      <header class="chead">
        <div class="chead__text"><h2 id="cards-h">Your cards</h2><p>Assigned to you in GitLab</p></div>
        <a class="btn btn--sm" href="#/inbox">Inbox</a>
      </header>
      <div class="flist">
        {#each cards.slice(0, 5) as card (card.key)}
          <button type="button" class="frow" onclick={() => openLayer({ type: 'card', key: card.key })}>
            <span class="frow__ico" class:is-brand={!card.runs.length}><Icon name="card" /></span>
            <span class="cell"><b>{card.title}</b><small>#{card.iid} · {card.projectName}{card.column ? ` · ${card.column}` : ''}</small></span>
            <span class="frow__end">{card.runs.length ? `${card.runs.length}× run` : 'Not started'}</span>
          </button>
        {:else}
          <p class="empty">{studio.inbox.errors.length ? studio.inbox.errors[0].message : studio.inboxLoaded ? 'No open card is assigned to you.' : 'Checking GitLab…'}</p>
        {/each}
      </div>
    </section>
  </div>
</div>
