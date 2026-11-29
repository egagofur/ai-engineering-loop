<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import Seg from '../components/Seg.svelte';
  import { studio, openLayer, loadInbox, readInbox, pinnedFirst } from '../store.svelte.js';
  import { page } from '../motion.js';
  import { groupByDay, relative, worked } from '../../js/workspace-format.js';

  let root = $state();
  let tab = $state('cards');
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
  <PageHead title="Inbox" mark={2}>
    {#snippet sub()}Cards assigned to you in GitLab, checked every 2 minutes{studio.inbox.polledAt ? ` · last check ${relative(new Date(studio.inbox.polledAt).toISOString(), studio.now)}` : ''}.{/snippet}
    {#snippet actions()}
      <button type="button" class="btn" onclick={refresh} disabled={refreshing}><Icon name="refresh" />{refreshing ? 'Checking…' : 'Check now'}</button>
      {#if studio.inbox.unread}<button type="button" class="btn btn--primary" onclick={() => readInbox()}><Icon name="check" />Mark all read</button>{/if}
    {/snippet}
  </PageHead>

  {#each studio.inbox.errors as error (error.source)}
    <p class="notice">{error.source}: {error.message}{#if error.fix} — run <code>{error.fix}</code>{/if}</p>
  {/each}

  <div class="toolbar">
    <Seg value={tab} label="Inbox view" onchange={(next) => (tab = next)} options={[{ id: 'cards', label: 'Cards', count: cards.length }, { id: 'activity', label: 'Activity', count: studio.inbox.unread || null }]} />
    <span class="grow"></span>
    {#if tab === 'cards'}<Seg value={filter} label="Card filter" onchange={(next) => (filter = next)} options={[{ id: 'all', label: 'All' }, { id: 'todo', label: 'Not started' }, { id: 'worked', label: 'Worked' }]} />{/if}
  </div>

  {#if tab === 'cards'}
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
        <div class="day">{day.label}<small>{day.items.length}</small></div>
        {#each day.items as event (event.id)}
          <button type="button" class="lrow" class:is-unread={!event.read} onclick={() => { readInbox([event.id]); openLayer({ type: 'card', key: event.key }); }}>
            <span class="lrow__ico" class:is-ink={event.kind === 'new'}><Icon name={event.kind === 'new' ? 'plus' : 'arrowR'} /></span>
            <span class="cell"><b>{event.title}</b><small>{EVENT[event.kind] || event.kind} · {event.project}{event.kind === 'moved' ? ` · ${event.from || 'no column'} → ${event.column || 'no column'}` : event.column ? ` · ${event.column}` : ''}</small></span>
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
