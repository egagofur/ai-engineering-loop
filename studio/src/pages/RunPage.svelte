<script>
  import { onMount, onDestroy } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import RunChanges from '../components/RunChanges.svelte';
  import { studio, loadRunsSoon } from '../store.svelte.js';
  import { css } from '../css.js';
  import { route, go } from '../router.svelte.js';
  import { fetchDetail } from '../../js/api.js';
  import { renderMarkdown } from '../../js/markdown.js';
  import { STAGE_NAMES, STAGE_ORDER, duration, fullTime, outcome, relative, runSentence, timelineRows } from '../../js/workspace-format.js';

  // One Run on a page of its own (studio/DESIGN.md §4.15): the six stages on
  // the left, what happened in order in the middle, and what needs you, the
  // PR, the findings and the receipt on the right. Freeze and Cancel are the
  // only actions, as in the drawer.
  let { onfreeze, oncancel = () => {} } = $props();

  const projectId = $derived(route.params.project || '');
  const runId = $derived(route.params.id || '');
  let detail = $state(null);
  let error = $state(null);
  let goalOpen = $state(false);
  let timer = null;

  const record = $derived(studio.runs.find((run) => run.projectId === projectId && run.runId === runId) || null);
  const summary = $derived(detail ? detail.summary : null);
  const waiting = $derived(summary && summary.waiting);
  const result = $derived(outcome(record || { outcome: 'in_progress' }));
  const open = $derived(!record || record.outcome === 'in_progress');
  const title = $derived((record && record.title) || (summary && summary.task) || runId);
  const ring = $derived(summary && Array.isArray(summary.ring) ? summary.ring : STAGE_ORDER.map((stage) => ({ stage, status: 'pending' })));
  const stageMs = $derived(Object.fromEntries((record && record.stages ? record.stages : []).map((item) => [item.stage, item.ms])));
  const reached = $derived(ring.filter((item) => item.status === 'done').length + (ring.some((item) => item.status === 'now') ? 1 : 0));
  const rows = $derived(timelineRows(detail ? detail.timeline : [], record ? record.startedAt : null));
  const findings = $derived(detail && Array.isArray(detail.findingList) ? detail.findingList : []);
  const WAIT_KIND = { freeze: 'Freeze the Goal', question: 'Answer a question', approval: 'Approve delivery' };
  const STATUS = { done: 'Done', now: 'In progress', pending: 'Upcoming', skipped: 'Skipped' };

  $effect(() => {
    studio.crumb = title;
  });

  async function load() {
    if (!projectId || !runId) return;
    try {
      detail = await fetchDetail(projectId, runId);
      error = null;
    } catch (failure) {
      error = failure.message;
    }
  }

  onMount(() => {
    load();
    loadRunsSoon();
    // An open Run keeps moving: read it again every few seconds while the tab is visible.
    timer = setInterval(() => { if (open && document.visibilityState === 'visible') load(); }, 5000);
  });

  onDestroy(() => {
    clearInterval(timer);
    studio.crumb = null;
  });
</script>

<div class="page">
  <header class="phead">
    <div class="phead__text">
      <h1 class="phead__title">{title}</h1>
      <p class="phead__sub">{record ? `${record.projectName} · started ${relative(record.startedAt, studio.now)}` : 'Reading the Run…'}{record ? ` · ${runSentence(record, { brief: true })}` : ''}</p>
    </div>
    <div class="phead__actions">
      <span class="tag is-{waiting ? 'brand' : result.tone}"><Icon name={waiting ? 'bolt' : result.icon} size="sm" />{waiting ? 'Needs you' : result.label}</span>
      <button type="button" class="btn" onclick={() => go('runs')}><Icon name="chevL" />All Runs</button>
    </div>
  </header>

  {#if !projectId || !runId}
    <p class="empty">This link names no Run. <button type="button" class="linkbtn" onclick={() => go('runs')}>Open the Runs list</button>.</p>
  {:else}
  {#if error}<p class="notice">Could not load this Run: {error}</p>{/if}
  <div class="runpage">
    <section class="card runpage__plan" aria-labelledby="run-plan">
      <header class="chead"><div class="chead__text"><h2 id="run-plan">Loop</h2></div><span class="muted">Stage {Math.max(1, reached)} of 6</span></header>
      <div class="runmeter" aria-hidden="true"><i class:is-brand={waiting} use:css={{ '--f': Math.min(1, reached / 6) }}></i></div>
      <ol class="steps">
        {#each ring as item (item.stage)}
          <li class="step is-{item.status} st-{item.stage}" class:is-wait={waiting && item.status === 'now'}>
            <span class="step__mark" aria-hidden="true">{#if item.status === 'done'}<Icon name="check" size="sm" />{:else if item.status === 'skipped'}<Icon name="minus" size="sm" />{/if}</span>
            <span class="cell"><b>{STAGE_NAMES[item.stage]}</b><small>{waiting && item.status === 'now' ? `Waiting: ${WAIT_KIND[waiting.kind] || 'your answer'}` : item.status === 'done' && stageMs[item.stage] ? duration(stageMs[item.stage]) : STATUS[item.status] || item.status}</small></span>
          </li>
        {/each}
      </ol>
      <dl class="kv runpage__facts">
        <dt>Elapsed</dt><dd>{record && record.durationMs != null ? duration(record.durationMs) : summary ? duration(summary.elapsedMs) : '—'}</dd>
        <dt>Iteration</dt><dd>{record ? record.iterations : summary ? summary.iteration || 1 : '—'}</dd>
        <dt>Tier</dt><dd>{(record && record.tier) || (summary && summary.tier) || '—'}</dd>
        <dt>Agent</dt><dd>{record && record.host ? [record.host.id, record.host.model].filter(Boolean).join(' · ') : 'Not recorded'}</dd>
        <dt>Waited for you</dt><dd>{record && record.waits ? duration(record.waits.totalMs) : '—'}</dd>
      </dl>
    </section>

    <section class="card runpage__feed" aria-labelledby="run-feed">
      <header class="chead"><div class="chead__text"><h2 id="run-feed">What happened</h2><p>Every gate the Run passed, in order, with the time since it started.</p></div></header>
      <ol class="feed">
        {#each rows as row, index (index)}
          <li class="feed__row st-{row.stage}" class:is-back={row.back}>
            <span class="feed__time">{row.offset}</span>
            <span class="feed__dot" aria-hidden="true"></span>
            <span class="cell"><b>{row.label}</b><small>{fullTime(row.at)}{row.actor ? ` · ${row.actor}` : ''}{row.gate ? ` · ${row.gate}` : ''}</small></span>
          </li>
        {:else}
          <li class="empty">{detail ? 'No gate passed yet.' : 'Reading the Run…'}</li>
        {/each}
      </ol>
      {#if open && summary}
        <div class="working" class:is-wait={waiting}>
          <span class="live" class:is-brand={waiting}></span>
          <span class="cell"><b>{waiting ? 'Waiting for you' : 'Agent working'}</b><small>{waiting ? WAIT_KIND[waiting.kind] || 'Answer in your agent host' : `${STAGE_NAMES[(ring.find((item) => item.status === 'now') || {}).stage] || 'Loop'} · in your agent host`}</small></span>
          <span class="muted">{duration(summary.elapsedMs)}</span>
        </div>
      {/if}
    </section>

    <aside class="runpage__out" aria-label="Output">
      {#if waiting}
        <section class="card card--needs">
          <header class="chead"><div class="chead__text"><h2>Needs you</h2><p>{WAIT_KIND[waiting.kind] || 'The agent asks you something'}{waiting.since ? ` · since ${relative(waiting.since, studio.now)}` : ''}</p></div></header>
          {#if waiting.kind === 'freeze'}
            <button type="button" class="btn btn--primary" onclick={(event) => onfreeze({ projectId, runId, goalHash: waiting.goalHash, origin: { x: event.clientX, y: event.clientY } })}><Icon name="freeze" />{studio.me.actorValid ? `Freeze as ${studio.me.actor}` : 'Freeze…'}</button>
          {:else}
            <p class="muted">Answer this in your agent host.</p>
          {/if}
        </section>
      {/if}

      <section class="card">
        <header class="chead"><div class="chead__text"><h2>Pull request</h2><p>{detail && detail.pr ? (detail.pr.merged ? 'Merged' : 'Branch pushed, not merged') : record && record.mr ? 'Opened' : 'Not opened yet'}</p></div><Icon name="merge" /></header>
        <dl class="kv">
          <dt>Branch</dt><dd class="mono">{(detail && detail.pr && detail.pr.branch) || (record && record.branch) || '—'}</dd>
          <dt>Link</dt><dd>{#if record && record.mr && record.mr.url}<a class="linkbtn" href={record.mr.url} target="_blank" rel="noopener noreferrer">!{record.mr.iid || 'open'}</a>{:else if detail && detail.pr && detail.pr.url}<a class="linkbtn" href={detail.pr.url} target="_blank" rel="noopener noreferrer">Open</a>{:else}None yet{/if}</dd>
          <dt>Judge</dt><dd>{(record && record.verdict) || 'Not judged yet'}</dd>
          <dt>Receipt</dt><dd>{detail ? (detail.receipt === 'written' ? 'Written' : 'Not yet') : '—'}</dd>
        </dl>
      </section>

      <section class="card card--flush">
        <header class="chead"><div class="chead__text"><h2>Findings</h2><p>{findings.length ? `${findings.length} from review${findings.some((item) => item.blocking) ? `, ${findings.filter((item) => item.blocking).length} blocking` : ''}` : 'No review yet'}</p></div></header>
        {#if findings.length}
          <ul class="flist">
            {#each findings.slice(0, 12) as finding, index (finding.id || index)}
              <li class="finding" class:is-blocking={finding.blocking}>
                <span class="tag is-{finding.blocking ? 'bad' : 'quiet'}">{finding.severity || '—'}</span>
                <span class="cell"><b>{finding.scenario || finding.id}</b><small class="mono">{finding.location || ''}{finding.disposition ? ` · ${finding.disposition}` : ''}</small></span>
              </li>
            {/each}
          </ul>
        {/if}
      </section>

      {#if detail && detail.unconfirmed && detail.unconfirmed.length}
        <section class="card">
          <header class="chead"><div class="chead__text"><h2>Unconfirmed assumptions</h2></div></header>
          <ul class="bullets">{#each detail.unconfirmed as item, index (index)}<li>{item}</li>{/each}</ul>
        </section>
      {/if}

      {#if open}
        <button type="button" class="btn btn--ghost" onclick={(event) => oncancel({ projectId, runId, title, origin: { x: event.clientX, y: event.clientY } })}><Icon name="stop" />Cancel Run</button>
      {/if}
    </aside>
  </div>

  <section class="card mt-14">
    <RunChanges {projectId} {runId} />
    {#if detail && detail.goalMarkdown}
      <div class="advanced">
        <button type="button" aria-expanded={goalOpen ? 'true' : 'false'} onclick={() => (goalOpen = !goalOpen)}><Icon name={goalOpen ? 'chevD' : 'chevR'} size="sm" />Goal</button>
        {#if goalOpen}<div class="prose mt-14">{@html renderMarkdown(detail.goalMarkdown)}</div>{/if}
      </div>
    {/if}
  </section>
  {/if}
</div>
