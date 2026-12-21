<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import Seg from '../components/Seg.svelte';
  import Select from '../components/Select.svelte';
  import DayLanes from '../components/DayLanes.svelte';
  import { studio, loadRuns, loadRunsSoon, pinnedFirst, waits } from '../store.svelte.js';
  import { route, go } from '../router.svelte.js';
  import { page } from '../motion.js';
  import { boardMove, clock, dayLanes, daySentence, duration, groupByDay, outcome, runSentence, stageColumns } from '../../js/workspace-format.js';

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
  // Waiting Runs from the live project scan, fresher than the run log.
  const liveWaiting = $derived(new Set(waits(studio.projects).flatMap(({ project, run }) => [`${project.id}:${run.runId}`, `${run.targetId}:${run.runId}`])));
  const columns = $derived(stageColumns(list, liveWaiting));
  const timeline = $derived(days.slice(0, 7).map((day) => ({ label: day.label, plan: dayLanes(day.items, Date.parse(day.date), studio.now) })));
  const openRun = (run) => go('run', { project: run.projectId, id: run.runId });
  let board = $state();

  // J/K (or arrows) move within a column, H/L across columns; Enter opens.
  function boardKeys(event) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const card = event.target.closest && event.target.closest('.kcard');
    if (!card) return;
    const cols = [...board.querySelectorAll('.kanban__col')].map((col) => [...col.querySelectorAll('.kcard')]);
    const column = cols.findIndex((items) => items.includes(card));
    const next = boardMove(cols.map((items) => items.length), [column, cols[column].indexOf(card)], event.key);
    if (!next) return;
    event.preventDefault();
    cols[next[0]][next[1]].focus();
  }

  onMount(() => {
    loadRunsSoon();
    return page(root);
  });
</script>

<div class="page" bind:this={root}>
  <PageHead title="Runs">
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
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div class="kanban kanban--runs" aria-label="Runs by loop stage" role="region" bind:this={board} onkeydown={boardKeys}>
      {#each columns as column (column.id)}
        <section class="kanban__col" class:is-empty={!column.items.length} aria-label={`${column.label}, ${column.items.length}`}>
          <header class="kanban__head"><b><span class="kanban__dot st-{column.id}"></span>{column.label}</b><span class="kanban__count">{column.items.length}</span></header>
          <div class="kanban__list">
            {#each column.items.slice(0, 60) as run (run.projectId + run.runId)}
              {@const result = outcome(run)}
              {@const wait = column.kind === 'needs'}
              <button type="button" class="kcard kcard--static kcard--run" onclick={() => openRun(run)}>
                <span class="kcard__top"><span class="mono">{run.runId.slice(-8)}</span><span>{run.host ? [run.host.id, run.host.model].filter(Boolean).join(' · ') : run.projectName}</span></span>
                <b class="kcard__title">{run.title}</b>
                <span class="kcard__foot">
                  <span class="tag is-{wait ? 'brand' : result.tone}"><Icon name={wait ? 'bolt' : column.kind === 'stage' ? 'runs' : result.icon} size="sm" />{wait ? 'Needs you' : column.kind === 'stage' ? 'Working' : result.label}</span>
                  {#if (run.iterations || 1) > 1}<span class="tag">×{run.iterations}</span>{/if}
                  {#if run.findings && run.findings.blocking}<span class="tag is-bad">{run.findings.blocking} blocking</span>{/if}
                  {#if run.card}<span class="tag">#{run.card.iid}</span>{/if}
                  <small class="muted kcard__when">{run.durationMs != null ? duration(run.durationMs) : clock(run.startedAt)}</small>
                </span>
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
        <button type="button" class="lrow" onclick={() => openRun(run)}>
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
