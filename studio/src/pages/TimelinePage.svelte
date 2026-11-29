<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import Seg from '../components/Seg.svelte';
  import Select from '../components/Select.svelte';
  import { css } from '../css.js';
  import { studio, openLayer, pinnedFirst } from '../store.svelte.js';
  import { route, go } from '../router.svelte.js';
  import { page } from '../motion.js';
  import { fetchTimeline } from '../../js/api.js';
  import { ganttLayout, relative, TIMELINE_STATUS } from '../../js/workspace-format.js';

  let root = $state();
  let data = $state(null);
  let problem = $state(null);
  let scroller = $state();

  const zoom = $derived(route.params.zoom === 'month' ? 'month' : 'week');
  const layout = $derived(data && data.timeline ? ganttLayout(data.timeline, { now: studio.now, zoom }) : null);
  const counts = $derived(data && data.timeline ? data.timeline.counts : null);
  const projectOptions = $derived(data ? pinnedFirst(data.projects).map((item) => ({ id: item.id, label: item.name })) : []);
  const set = (params) => go('timeline', Object.fromEntries(Object.entries({ project: data && data.project, zoom, ...params }).filter(([key, value]) => value && !(key === 'zoom' && value === 'week'))));
  const fmt = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

  $effect(() => {
    const wanted = route.params.project || null;
    problem = null;
    fetchTimeline(wanted).then((next) => {
      data = next;
      queueMicrotask(() => {
        if (scroller && layout && layout.today != null) scroller.scrollLeft = Math.max(0, layout.today - scroller.clientWidth * 0.7);
      });
    }).catch((error) => { problem = error.message; });
  });

  function openRow(row) {
    const run = row.runs[row.runs.length - 1];
    if (run) openLayer({ type: 'run', projectId: run.projectId, runId: run.runId });
  }

  onMount(() => page(root));
</script>

<div class="page" bind:this={root}>
  <PageHead title="Timeline" mark={4}>
    {#snippet sub()}{data && data.timeline ? `${data.timeline.source}${data.timeline.sheet ? ` · ${data.timeline.sheet}` : ''} · imported ${relative(data.timeline.importedAt, studio.now)} · plan against the Runs that did the work` : 'Your project plan from Excel, next to what actually ran.'}{/snippet}
    {#snippet actions()}
      {#if counts}
        <span class="statchip"><span class="statchip__dot"><Icon name="calendar" size="sm" /></span><span><b>{counts.done} done · {counts.in_progress} in progress · {counts.not_started} not started</b><small>{counts.late ? `${counts.late} late` : 'nothing late'}{counts.unconfirmed ? ` · ${counts.unconfirmed} to confirm` : ''}</small></span></span>
      {/if}
    {/snippet}
  </PageHead>

  {#if problem}<p class="notice">{problem}</p>{/if}

  {#if data && data.timeline}
    <div class="toolbar">
      {#if projectOptions.length > 1}<Select label="Project" icon="folder" value={data.project} options={projectOptions} searchAt={6} onchange={(next) => set({ project: next })} />{/if}
      <Seg value={zoom} label="Zoom" onchange={(next) => set({ zoom: next })} options={[{ id: 'week', label: 'Weeks' }, { id: 'month', label: 'Months' }]} />
      <span class="grow"></span>
      <span class="gantt__legend"><i class="gantt__key gantt__key--plan"></i>Plan<i class="gantt__key gantt__key--actual"></i>Actual<i class="gantt__key gantt__key--late"></i>Late</span>
    </div>

    <section class="card card--flush gantt" aria-label="Plan against actual">
      <div class="gantt__names">
        <div class="gantt__corner">Task</div>
        {#each layout.groups as group, index (group.name + index)}
          {#if group.name}<div class="gantt__group">{group.name}</div>{/if}
          {#each group.rows as row (row.id)}
            {@const status = TIMELINE_STATUS[row.status]}
            <button type="button" class="gantt__name" disabled={!row.runs.length} onclick={() => openRow(row)} title={row.runs.length ? 'Open the latest Run' : 'No Run linked yet'}>
              <span class="cell"><b>{row.task}</b><small>{fmt(row.start)} – {fmt(row.end)}{row.owner ? ` · ${row.owner}` : ''}{row.card ? ` · #${row.card}` : ''}</small></span>
              <span class="gantt__tags">
                {#if row.needsConfirmation}<span class="tag is-warn" title="Matched to a Run by its title, not by card number">check match</span>{/if}
                {#if row.lateDays && row.status === 'done'}<span class="tag is-warn">Done · {row.lateDays}d late</span>{:else if row.lateDays}<span class="tag is-bad">{row.lateDays}d late</span>{:else}<span class="tag is-{status.tone}">{status.label}</span>{/if}
              </span>
            </button>
          {/each}
        {/each}
      </div>
      <div class="gantt__scroll" bind:this={scroller}>
        <div class="gantt__canvas" use:css={{ width: `${layout.width}px` }}>
          <div class="gantt__axis" aria-hidden="true">{#each layout.ticks as tick (tick.x)}<span class="gantt__tick" use:css={{ left: `${tick.x}px` }}>{tick.label}</span>{/each}</div>
          {#each layout.ticks as tick (tick.x)}<i class="gantt__line" aria-hidden="true" use:css={{ left: `${tick.x}px` }}></i>{/each}
          {#if layout.today != null}<i class="gantt__today" aria-hidden="true" use:css={{ left: `${layout.today}px` }}></i>{/if}
          {#each layout.groups as group, index (group.name + index)}
            {#if group.name}<div class="gantt__grouprow" aria-hidden="true"></div>{/if}
            {#each group.rows as row (row.id)}
              <div class="gantt__row">
                <i class="gantt__plan" use:css={{ left: `${row.plan.left}px`, width: `${row.plan.width}px` }} data-tip={`Plan · ${fmt(row.start)} – ${fmt(row.end)}`}></i>
                {#if row.actualBar}<i class="gantt__actual" class:is-open={row.actualBar.open} class:is-late={row.lateDays > 0} class:is-done={row.status === 'done'} use:css={{ left: `${row.actualBar.left}px`, width: `${row.actualBar.width}px` }} data-tip={`Actual · ${new Date(row.actual.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${row.actual.end ? new Date(row.actual.end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'now'}${row.lateDays ? ` · ${row.lateDays}d late` : ''}`}></i>{/if}
              </div>
            {/each}
          {/each}
        </div>
      </div>
    </section>
    {#if data.timeline.warnings && data.timeline.warnings.length}
      <details class="card mt-14 gantt__warn"><summary>{data.timeline.warnings.length} note{data.timeline.warnings.length === 1 ? '' : 's'} from the import</summary><ul>{#each data.timeline.warnings as warning, index (index)}<li>{warning}</li>{/each}</ul></details>
    {/if}
  {:else if data}
    <section class="card" aria-label="Import a plan">
      <header class="chead"><div class="chead__text"><h2>No plan imported yet</h2><p>Import the project's Excel or CSV plan once. Studio then shows each row next to the Runs that worked on it.</p></div></header>
      <p class="muted">In the project folder:</p>
      <pre class="codeblock">ael timeline import plan.xlsx</pre>
      <p class="muted">Studio finds the header itself (Task or Pekerjaan, Start or Mulai, End or Selesai, and optional PIC, Issue and Phase). A row with an issue number links to that card's Runs; other rows are matched by title and marked "check match".</p>
    </section>
  {:else if !problem}
    <p class="empty">Reading the plan…</p>
  {/if}
</div>
