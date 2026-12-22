<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import { studio, openLayer, loadRunsSoon } from '../store.svelte.js';
  import { go } from '../router.svelte.js';
  import { fetchAudit } from '../../js/api.js';
  import { activityFeed, clock, groupByDay } from '../../js/workspace-format.js';

  // Activity (studio/DESIGN.md §4.21): everything that happened, newest
  // first: Runs starting and ending, waits asked and answered, cards, and
  // what you did in Studio (freezes, cancels, card actions).
  let audit = $state([]);
  const feed = $derived(activityFeed(studio.runs, studio.inbox.events, audit));
  const days = $derived(groupByDay(feed, studio.now, 'at'));
  const TONE = { wait: 'brand', answer: 'good', delivered: 'good', escalated: 'bad', cancelled: 'quiet', reported: 'info', card: 'info', audit: 'quiet', run: 'quiet' };

  function open(row) {
    if (row.runId) go('run', { project: row.projectId, id: row.runId });
    else if (row.cardKey) openLayer({ type: 'card', key: row.cardKey });
  }

  onMount(() => {
    loadRunsSoon();
    fetchAudit().then((entries) => { audit = entries || []; }).catch(() => { audit = []; });
  });
</script>

<div class="page">
  <PageHead title="Activity">
    {#snippet sub()}Everything that happened across your projects, newest first.{/snippet}
  </PageHead>
  <section class="card card--flush list-card" aria-label="Activity">
    {#each days as day (day.label)}
      <div class="day">{day.label}<small>{day.items.length}</small></div>
      {#each day.items as row (row.id)}
        <button type="button" class="lrow" onclick={() => open(row)} disabled={!row.runId && !row.cardKey}>
          <span class="frow__ico is-{TONE[row.kind] || 'quiet'}"><Icon name={row.icon} /></span>
          <span class="cell"><b>{row.label}</b><small>{row.title}{row.project ? ` · ${row.project}` : ''}</small></span>
          <span class="lrow__side"></span>
          <span class="lrow__time">{clock(row.at)}</span>
        </button>
      {/each}
    {:else}
      <p class="empty">{studio.runsLoaded ? 'Nothing has happened yet.' : 'Reading the run log…'}</p>
    {/each}
  </section>
</div>
