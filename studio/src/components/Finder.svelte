<script>
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import { PAGES, go } from '../router.svelte.js';
  import { studio, liveRuns, openLayer } from '../store.svelte.js';
  import { overlayIn, overlayOut, rows } from '../motion.js';

  let { onclose } = $props();
  let query = $state('');
  let index = $state(0);
  let scrim = $state();
  let panel = $state();
  let list = $state();
  let closing = false;
  const opener = document.activeElement;

  const items = $derived.by(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (text) => words.every((word) => text.toLowerCase().includes(word));
    const groups = [
      { label: 'Needs you and live Runs', items: liveRuns(studio.projects).map(({ project, run, targetId }) => ({ id: `run:${targetId}:${run.runId}`, icon: run.waiting ? 'bolt' : 'runs', title: run.task || run.runId, sub: `${project.name} · ${run.waiting ? 'waiting for you' : run.stage || 'running'}`, run: () => openLayer({ type: 'run', projectId: targetId, runId: run.runId }) })) },
      { label: 'Cards', items: studio.inbox.cards.map((card) => ({ id: `card:${card.key}`, icon: 'card', title: card.title, sub: `#${card.iid} · ${card.projectName || card.project}${card.column ? ` · ${card.column}` : ''}`, run: () => openLayer({ type: 'card', key: card.key }) })) },
      { label: 'Projects', items: studio.projects.map((project) => ({ id: `project:${project.id}`, icon: 'folder', title: project.name, sub: project.run ? project.run.task : 'No active Run', run: () => go('runs', { project: project.id }) })) },
      { label: 'Go to', items: PAGES.map((page) => ({ id: `page:${page.id}`, icon: page.icon, title: page.label, sub: 'Page', run: () => go(page.id) })) }
    ];
    return groups.map((group) => ({ ...group, items: group.items.filter((item) => !words.length || hit(`${item.title} ${item.sub}`)).slice(0, 8) })).filter((group) => group.items.length);
  });
  const flat = $derived(items.flatMap((group) => group.items));

  $effect(() => {
    void query;
    index = 0;
  });

  async function close() {
    if (closing) return;
    closing = true;
    await overlayOut(scrim, panel, { from: 'anchor' });
    onclose();
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  }

  async function choose(item) {
    if (!item) return;
    await close();
    item.run();
  }

  function keydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      index = Math.min(flat.length - 1, index + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      index = Math.max(0, index - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(flat[index]);
    }
  }

  $effect(() => {
    const selected = list && list.querySelector('[aria-selected="true"]');
    if (selected) selected.scrollIntoView({ block: 'nearest' });
  });

  onMount(() => {
    overlayIn(scrim, panel, { from: 'anchor', origin: '50% 0%' });
    rows([...panel.querySelectorAll('.finder__item')].slice(0, 8), { delay: 0, y: 6, stagger: 0.02 });
    panel.querySelector('input').focus();
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="scrim" bind:this={scrim} onclick={close}></div>
<div class="finder" role="dialog" aria-modal="true" aria-label="Search" bind:this={panel}>
  <div class="finder__in">
    <Icon name="search" />
    <input type="text" placeholder="Search Runs, cards, projects, pages…" aria-label="Search" bind:value={query} onkeydown={keydown} role="combobox" aria-expanded="true" aria-controls="finder-list" aria-activedescendant={flat[index] ? `fi-${index}` : undefined} />
    <span class="kbd">esc</span>
  </div>
  <div class="finder__list" id="finder-list" role="listbox" bind:this={list}>
    {#if !flat.length}<p class="empty">Nothing matches “{query}”.</p>{/if}
    {#each items as group (group.label)}
      <div class="finder__group">{group.label}</div>
      {#each group.items as item (item.id)}
        {@const position = flat.indexOf(item)}
        <button type="button" class="finder__item" role="option" id="fi-{position}" aria-selected={position === index ? 'true' : 'false'} onclick={() => choose(item)} onpointermove={() => (index = position)}>
          <span class="finder__ico"><Icon name={item.icon} size="sm" /></span>
          <span class="cell"><b>{item.title}</b><small>{item.sub}</small></span>
          <Icon name="arrowR" size="sm" />
        </button>
      {/each}
    {/each}
  </div>
  <div class="finder__foot"><span><span class="kbd">↑↓</span> move</span><span><span class="kbd">↵</span> open</span><span><span class="kbd">esc</span> close</span></div>
</div>
