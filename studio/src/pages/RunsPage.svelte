<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import Seg from '../components/Seg.svelte';
  import { studio, openLayer, loadRuns } from '../store.svelte.js';
  import { route, go } from '../router.svelte.js';
  import { page } from '../motion.js';
  import { clock, duration, groupByDay, outcome, runSentence } from '../../js/workspace-format.js';

  let root = $state();
  let status = $state('all');

  const project = $derived(route.params.project || null);
  const projectName = $derived(project ? (studio.projects.find((item) => item.id === project) || {}).name : null);
  const cardRuns = $derived(studio.runs.reduce((map, run) => (run.card ? map.set(run.card.key, (map.get(run.card.key) || 0) + 1) : map), new Map()));
  const list = $derived(studio.runs.filter((run) => (!project || run.projectId === project) && (status === 'all' || (status === 'live' ? run.outcome === 'in_progress' : status === 'done' ? run.outcome === 'delivered' : !['in_progress', 'delivered'].includes(run.outcome)))));
  const days = $derived(groupByDay(list, studio.now));

  onMount(() => {
    loadRuns();
    return page(root);
  });
</script>

<div class="page" bind:this={root}>
  <PageHead title="Runs" mark={3}>
    {#snippet sub()}Every Run, when it happened and how it went{projectName ? ` · ${projectName}` : ''}. {studio.runs.length} recorded.{/snippet}
    {#snippet actions()}
      {#if project}<button type="button" class="btn" onclick={() => go('runs')}><Icon name="close" />All projects</button>{/if}
      <button type="button" class="btn" onclick={loadRuns}><Icon name="refresh" />Refresh</button>
    {/snippet}
  </PageHead>

  <div class="toolbar">
    <Seg value={status} label="Run status" onchange={(next) => (status = next)} options={[{ id: 'all', label: 'All' }, { id: 'live', label: 'Running' }, { id: 'done', label: 'Delivered' }, { id: 'other', label: 'Stopped' }]} />
  </div>

  <section class="card card--flush list-card" aria-label="Run log">
    {#each days as day (day.label)}
      <div class="day">{day.label}<small>{day.items.length} Run{day.items.length === 1 ? '' : 's'}</small></div>
      {#each day.items as run (run.projectId + run.runId)}
        {@const result = outcome(run)}
        <button type="button" class="lrow" onclick={() => openLayer({ type: 'run', projectId: run.projectId, runId: run.runId })}>
          <span class="frow__ico is-{result.tone}"><Icon name={result.icon} /></span>
          <span class="cell"><b>{run.title}</b><small>{run.projectName}{run.card ? ` · #${run.card.iid}` : ''} · {runSentence(run)}</small></span>
          <span class="lrow__side">
            {#if run.card && cardRuns.get(run.card.key) > 1}<span class="tag is-warn" title="This card has more than one Run">card worked {cardRuns.get(run.card.key)}×</span>{/if}
            {#if run.findings && run.findings.blocking}<span class="tag is-bad">{run.findings.blocking} blocking</span>{/if}
            <span class="tag is-{result.tone}">{result.label}</span>
          </span>
          <span class="lrow__time">{clock(run.startedAt)}<br /><small class="muted">{run.durationMs != null ? duration(run.durationMs) : ''}</small></span>
        </button>
      {/each}
    {:else}
      <p class="empty">{studio.runsLoaded ? 'No Run matches.' : 'Reading the run log…'}</p>
    {/each}
  </section>
</div>
