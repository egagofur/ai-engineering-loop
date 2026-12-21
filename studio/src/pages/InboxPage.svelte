<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import Seg from '../components/Seg.svelte';
  import NeedsQueue from '../components/NeedsQueue.svelte';
  import { studio, openLayer, loadInbox, readInbox, pinnedFirst, waits } from '../store.svelte.js';
  import { route, go } from '../router.svelte.js';
  import { page } from '../motion.js';
  import { groupByDay, groupErrors, inboxQueue, relative, worked } from '../../js/workspace-format.js';
  import { collapseActivity } from '../../js/charts.js';

  let root = $state();
  let { onfreeze } = $props();
  const TABS = ['queue', 'cards', 'activity'];
  const tab = $derived(TABS.includes(route.params.view) ? route.params.view : 'queue');
  const queue = $derived(inboxQueue(waits(studio.projects), collapseActivity(studio.inbox.events)));
  let filter = $state('all');
  let refreshing = $state(false);

  const cards = $derived(studio.inbox.cards.filter((card) => card.watched !== false));
  const shown = $derived(cards.filter((card) => (filter === 'todo' ? !card.runs.length : filter === 'worked' ? card.runs.length > 0 : true)));
  const columns = $derived.by(() => {
    const map = new Map();
    for (const card of pinnedFirst(shown, (item) => item.projectId)) {
      const name = card.column || 'Assigned to you';
      map.set(name, [...(map.get(name) || []), card]);
    }
    return [...map.entries()];
  });
  const days = $derived(groupByDay(studio.inbox.events, studio.now, 'at'));
  const EVENT = { new: 'New card', moved: 'Moved' };

  async function refresh() {
    refreshing = true;
    await loadInbox({ refresh: true });
    refreshing = false;
  }

  onMount(() => page(root));
</script>

<div class="page" bind:this={root}>
  <PageHead title="Inbox">
    {#snippet sub()}What needs you, one at a time, and the cards assigned to you in GitLab, checked every 2 minutes{studio.inbox.polledAt ? ` · last check ${relative(new Date(studio.inbox.polledAt).toISOString(), studio.now)}` : ''}.{/snippet}
    {#snippet actions()}
      <button type="button" class="btn" onclick={refresh} disabled={refreshing}><Icon name="refresh" />{refreshing ? 'Checking…' : 'Check now'}</button>
      <button type="button" class="btn btn--primary" onclick={() => readInbox()} disabled={!studio.inbox.unread}><Icon name="check" />Mark all read</button>
    {/snippet}
  </PageHead>

  {#each groupErrors(studio.inbox.errors) as group (group.message + group.fix)}
    <div class="notice">
      <p>{group.message}{#if group.fix} — run <code>{group.fix}</code>{/if}</p>
      {#if group.sources.length > 1}
        <details class="notice__more"><summary>{group.sources.length} projects</summary><ul>{#each group.sources as source (source)}<li class="mono">{source}</li>{/each}</ul></details>
      {:else}
        <small class="mono">{group.sources[0]}</small>
      {/if}
    </div>
  {/each}

  <div class="toolbar">
    <Seg value={tab} label="Inbox view" onchange={(next) => go('inbox', { view: next })} options={[{ id: 'queue', label: 'Needs you', count: queue.length || null }, { id: 'cards', label: 'Cards', count: cards.length }, { id: 'activity', label: 'Activity', count: studio.inbox.unread || null }]} />
    <span class="grow"></span>
    {#if tab === 'cards'}<Seg value={filter} label="Card filter" onchange={(next) => (filter = next)} options={[{ id: 'all', label: 'All' }, { id: 'todo', label: 'Not started' }, { id: 'worked', label: 'Worked' }]} />{/if}
  </div>

  {#if tab === 'queue'}
    <NeedsQueue items={queue} {onfreeze} />
  {:else if tab === 'cards'}
    {#each columns as [name, list] (name)}
      <section class="card card--flush list-card mt-14" aria-label={name}>
        <div class="day">{name}<small>{list.length}</small></div>
        {#each list as card (card.key)}
          <button type="button" class="lrow" onclick={() => openLayer({ type: 'card', key: card.key })}>
            <span class="lrow__ico" class:is-ink={card.runs.length > 0}><Icon name="card" /></span>
            <span class="cell"><b>{card.title}</b><small>#{card.iid} · {card.projectName || card.project}{card.milestone ? ` · ${card.milestone}` : ''}</small></span>
            <span class="lrow__side">{#each card.labels.filter((label) => label !== card.column).slice(0, 3) as label (label)}<span class="tag">{label}</span>{/each}<span class="tag" class:is-brand={!card.runs.length} class:is-good={card.runs.some((run) => run.outcome === 'delivered')}>{worked(card.runs)}</span></span>
            <span class="lrow__time">{relative(card.updatedAt, studio.now)}</span>
          </button>
        {/each}
      </section>
    {:else}
      <div class="card"><p class="empty"><b>{studio.inboxLoaded ? 'No open card is assigned to you.' : 'Checking GitLab…'}</b>Studio reads the issues assigned to you in every registered project with a GitLab remote, through your own <span class="mono">glab</span> login.</p></div>
    {/each}
  {:else}
    <section class="card card--flush list-card" aria-label="Activity">
      {#each days as day (day.label)}
        {@const rows = collapseActivity(day.items)}
        <div class="day">{day.label}<small>{rows.length} card{rows.length === 1 ? '' : 's'}</small></div>
        {#each rows as event (event.id)}
          <button type="button" class="lrow" class:is-unread={event.unread} onclick={() => { readInbox(event.ids); openLayer({ type: 'card', key: event.key }); }}>
            <span class="lrow__ico" class:is-ink={event.kind === 'new'}><Icon name={event.kind === 'new' ? 'plus' : 'arrowR'} /></span>
            <span class="cell"><b>{event.title}</b><small>{event.isNew ? 'New card' : EVENT[event.kind] || event.kind}{event.count > 1 ? ` ${event.count}×` : ''} · {event.project}{event.kind === 'moved' ? ` · ${event.from || 'no column'} → ${event.column || 'no column'}` : event.column ? ` · ${event.column}` : ''}</small></span>
            <span class="lrow__side"></span>
            <span class="lrow__time">{relative(event.at, studio.now)}</span>
          </button>
        {/each}
      {:else}
        <p class="empty"><b>No activity yet.</b>New cards and cards moved into your columns show up here, with a notification.</p>
      {/each}
    </section>
  {/if}
</div>
