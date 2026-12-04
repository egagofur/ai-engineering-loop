<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import Seg from '../components/Seg.svelte';
  import Select from '../components/Select.svelte';
  import DayLanes from '../components/DayLanes.svelte';
  import { studio, openLayer, loadRuns, loadRunsSoon, pinnedFirst } from '../store.svelte.js';
  import { route, go } from '../router.svelte.js';
  import { page } from '../motion.js';
  import { clock, dayLanes, daySentence, duration, groupByDay, outcome, runColumns, runSentence } from '../../js/workspace-format.js';

  let root = $state();
  let status = $state('all');
  const VIEW_IDS = ['list', 'board', 'timeline'];
  const view = $derived(VIEW_IDS.includes(route.params.view) ? route.params.view : 'list');
  const setView = (next) => go('runs', { ...route.params, view: next });

  // No choice in the URL: pinned projects when there are any, else all.
  const scope = $derived(route.params.project || (studio.pinned.length ? 'pinned' : 'all'));
  const project = $derived(scope === 'all' || scope === 'pinned' ? null : scope);
  const projectOptions = $derived([{ id: 'all', label: 'All projects' }, ...(studio.pinned.length ? [{ id: 'pinned', label: 'Pinned projects' }] : []), ...pinnedFirst(studio.projects).map((item) => ({ id: item.id, label: item.name, hint: studio.pinned.includes(item.id) ? 'pinned' : undefined }))]);
  const projectName = $derived(project ? (studio.projects.find((item) => item.id === project) || {}).name : null);
  const cardRuns = $derived(studio.runs.reduce((map, run) => (run.card ? map.set(run.card.key, (map.get(run.card.key) || 0) + 1) : map), new Map()));
  // The default scope depends on pins; listing before they load shows the wrong rows, then jumps.
  const ready = $derived(studio.runsLoaded && studio.pinsLoaded);
  const list = $derived(!ready ? [] : studio.runs.filter((run) => (scope === 'pinned' ? studio.pinned.includes(run.projectId) : !project || run.projectId === project) && (status === 'all' || (status === 'live' ? run.outcome === 'in_progress' : status === 'done' ? run.outcome === 'delivered' : !['in_progress', 'delivered'].includes(run.outcome)))));
  const days = $derived(groupByDay(list, studio.now));
  const columns = $derived(runColumns(list));
  const timeline = $derived(days.slice(0, 7).map((day) => ({ label: day.label, plan: dayLanes(day.items, Date.parse(day.date), studio.now) })));
  const openRun = (run) => openLayer({ type: 'run', projectId: run.projectId, runId: run.runId });

  onMount(() => {
    loadRunsSoon();
    return page(root);
  });
</script>

<div class="page" bind:this={root}>
  <PageHead title="Runs" mark={3}>
    {#snippet sub()}Every Run, when it happened and how it went{projectName ? ` · ${projectName}` : ''}. {studio.runs.length} recorded.{/snippet}
    {#snippet actions()}
      <button type="button" class="btn" onclick={loadRuns}><Icon name="refresh" />Refresh</button>
    {/snippet}
  </PageHead>

  <div class="toolbar">
    <Select label="Project" icon="folder" value={scope} options={projectOptions} searchAt={6} onchange={(next) => go('runs', { ...route.params, project: next })} />
    <Seg value={view} label="Run view" onchange={setView} options={[{ id: 'list', label: 'List' }, { id: 'board', label: 'Board' }, { id: 'timeline', label: 'Timeline' }]} />
    <span class="grow"></span>
    <Seg value={status} label="Run status" onchange={(next) => (status = next)} options={[{ id: 'all', label: 'All' }, { id: 'live', label: 'Running' }, { id: 'done', label: 'Delivered' }, { id: 'other', label: 'Stopped' }]} />
  </div>

  {#if view === 'board'}
    <div class="kanban" aria-label="Runs by outcome">
      {#each columns as column (column.id)}
        <section class="kanban__col" class:is-empty={!column.items.length} aria-label={`${column.label}, ${column.items.length}`}>
          <header class="kanban__head"><b>{column.label}</b><span class="kanban__count">{column.items.length}</span></header>
          <div class="kanban__list">
            {#each column.items.slice(0, 60) as run (run.projectId + run.runId)}
              <button type="button" class="kcard kcard--static" onclick={() => openRun(run)}>
                <span class="kcard__top"><span>{run.projectName}</span><span>{clock(run.startedAt)}</span></span>
                <b class="kcard__title">{run.title}</b>
                <span class="kcard__foot">{#if run.card}<span class="tag">#{run.card.iid}</span>{/if}{#if run.findings && run.findings.blocking}<span class="tag is-bad">{run.findings.blocking} blocking</span>{/if}<small class="muted kcard__when">{run.durationMs != null ? duration(run.durationMs) : 'running'}</small></span>
              </button>
            {:else}
              <p class="kanban__empty">None</p>
            {/each}
          </div>
        </section>
      {/each}
    </div>
  {:else if view === 'timeline'}
    {#each timeline as day (day.label)}
      <section class="card mt-14" aria-label={day.label}>
        <header class="chead"><div class="chead__text"><h2>{day.label}</h2><p>{daySentence(day.plan)}</p></div></header>
        <DayLanes plan={day.plan} onopen={openRun} />
      </section>
    {:else}
      <p class="empty">{ready ? 'No Run matches.' : 'Reading the run log…'}</p>
    {/each}
  {:else}
  <section class="card card--flush list-card" aria-label="Run log">
    {#each days as day (day.label)}
      <div class="day">{day.label}<small>{day.items.length} Run{day.items.length === 1 ? '' : 's'}</small></div>
      {#each day.items as run (run.projectId + run.runId)}
        {@const result = outcome(run)}
        <button type="button" class="lrow" onclick={() => openLayer({ type: 'run', projectId: run.projectId, runId: run.runId })}>
          <span class="frow__ico is-{result.tone}"><Icon name={result.icon} /></span>
          <span class="cell"><b>{run.title}</b><small>{run.projectName}{run.card ? ` · #${run.card.iid}` : ''} · {runSentence(run, { brief: true })}</small></span>
          <span class="lrow__side">
            {#if run.card && cardRuns.get(run.card.key) > 1}<span class="tag is-warn" title="This card has more than one Run">card worked {cardRuns.get(run.card.key)}×</span>{/if}
            {#if run.findings && run.findings.blocking}<span class="tag is-bad">{run.findings.blocking} blocking</span>{/if}
            <span class="tag is-{result.tone}">{result.label}</span>
          </span>
          <span class="lrow__time">{clock(run.startedAt)}<br /><small class="muted">{run.durationMs != null ? duration(run.durationMs) : ''}</small></span>
        </button>
      {/each}
    {:else}
      <p class="empty">{ready ? 'No Run matches.' : 'Reading the run log…'}</p>
    {/each}
  </section>
  {/if}
</div>
