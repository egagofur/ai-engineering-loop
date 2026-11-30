<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import DayLanes from '../components/DayLanes.svelte';
  import { studio, openLayer, loadRunsSoon, pinnedFirst } from '../store.svelte.js';
  import { route, go } from '../router.svelte.js';
  import { page } from '../motion.js';
  import { dayLanes, daySentence, dayLabel } from '../../js/workspace-format.js';

  let root = $state();
  const DAY = 86_400_000;
  const midnight = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const iso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const day = $derived.by(() => {
    const wanted = /^\d{4}-\d{2}-\d{2}$/.test(route.params.day || '') ? new Date(`${route.params.day}T12:00:00`).getTime() : NaN;
    return Number.isFinite(wanted) ? midnight(wanted) : midnight(studio.now);
  });
  const plan = $derived.by(() => {
    const next = dayLanes(studio.runs, day, studio.now);
    return { ...next, lanes: pinnedFirst(next.lanes, (lane) => lane.projectId) };
  });
  const today = $derived(day === midnight(studio.now));
  const pick = (ms) => go('planner', ms === midnight(studio.now) ? {} : { day: iso(ms) });

  onMount(() => {
    loadRunsSoon();
    return page(root);
  });
</script>

<div class="page" bind:this={root}>
  <PageHead title="Planner" mark={2}>
    {#snippet sub()}{dayLabel(new Date(day).toISOString(), studio.now)} · {daySentence(plan)}{/snippet}
    {#snippet actions()}
      <button type="button" class="ibtn" aria-label="Previous day" onclick={() => pick(day - DAY)}><Icon name="chevL" /></button>
      <input class="input input--date" type="date" aria-label="Day" value={iso(day)} max={iso(studio.now)} onchange={(event) => event.currentTarget.value && pick(midnight(new Date(`${event.currentTarget.value}T12:00:00`).getTime()))} />
      <button type="button" class="ibtn" aria-label="Next day" disabled={today} onclick={() => pick(day + DAY)}><Icon name="chevR" /></button>
      {#if !today}<button type="button" class="btn" onclick={() => pick(midnight(studio.now))}>Today</button>{/if}
    {/snippet}
  </PageHead>

  <section class="card" aria-label="Day planner">
    <header class="chead"><div class="chead__text"><h2>Who ran where</h2><p>Each bar is a Run; the striped part is time it waited for you. Click a bar for its log.</p></div></header>
    <DayLanes {plan} onopen={(run) => openLayer({ type: 'run', projectId: run.projectId, runId: run.runId })} />
  </section>
</div>
