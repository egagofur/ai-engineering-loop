<script>
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import BotMark from './BotMark.svelte';
  import { PAGES, route } from '../router.svelte.js';
  import { studio, waits } from '../store.svelte.js';
  import { initials } from '../../js/workspace-format.js';
  import { magnetic, pill } from '../motion.js';

  let { onsearch, ontheme, onbell, onneeds } = $props();

  let nav = $state();
  let pillEl = $state();
  let stuck = $state(false);
  let first = true;

  const waiting = $derived(waits(studio.projects).length);
  const counts = $derived({ inbox: studio.inbox.unread, studio: waiting });
  const isDark = $derived(studio.theme === 'dark' || (studio.theme === 'system' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches));

  const mag = (node) => ({ destroy: magnetic(node) });

  function place(animate) {
    if (!nav || !pillEl) return;
    pill(pillEl, nav.querySelector('[aria-current="page"]'), { animate });
  }

  $effect(() => {
    void route.page;
    queueMicrotask(() => {
      place(!first);
      first = false;
    });
  });

  onMount(() => {
    const observer = new ResizeObserver(() => place(false));
    observer.observe(nav);
    document.fonts?.ready.then(() => place(false));
    const onScroll = () => { stuck = scrollY > 4; };
    addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      removeEventListener('scroll', onScroll);
    };
  });
</script>

<header class="top" class:is-stuck={stuck}>
  <div class="top__in">
    <a class="brand" href="#/studio" aria-label="AEL Studio">
      <span class="brand__mark brand__mark--bot"><BotMark /></span>
      <span class="brand__text"><b>AEL</b><small>Studio workspace</small></span>
    </a>
    <nav class="tnav" aria-label="Pages" bind:this={nav}>
      <span class="tnav__pill" bind:this={pillEl}></span>
      {#each PAGES as page (page.id)}
        <a class="tnav__item" href="#/{page.id}" aria-current={route.page === page.id ? 'page' : undefined} data-tip={page.label}>
          <Icon name={page.icon} /><span class="tnav__label">{page.label}</span>
          {#if counts[page.id]}<span class="tnav__count" class:is-brand={page.id === 'studio' || page.id === 'inbox'}>{counts[page.id]}</span>{/if}
        </a>
      {/each}
    </nav>
    <div class="tools">
      <button type="button" class="ibtn search-ibtn" onclick={onsearch} aria-label="Search"><Icon name="search" /></button>
      <button type="button" class="search-pill" onclick={onsearch} aria-label="Search" data-tip="Search  ⌘K"><Icon name="search" size="sm" /><span>Search…</span><span class="kbd">⌘K</span></button>
      <button type="button" class="ibtn" onclick={(event) => ontheme(event.currentTarget)} aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'} data-tip={isDark ? 'Light mode' : 'Dark mode'}><Icon name={isDark ? 'sun' : 'moon'} /></button>
      <button type="button" class="ibtn" onclick={(event) => onbell(event.currentTarget)} aria-label={studio.inbox.unread ? `Inbox, ${studio.inbox.unread} unread` : 'Inbox'} data-tip="Inbox"><Icon name="bell" />{#if studio.inbox.unread}<span class="ibtn__badge">{studio.inbox.unread}</span>{/if}</button>
      <span class="avatar" title={studio.me.actor || 'You'} aria-label={`Signed in as ${studio.me.actor || 'unknown'}`}>{initials(studio.me.actor)}</span>
      {#if waiting}
        <button type="button" class="btn btn--brand" use:mag onclick={onneeds} aria-label={`Needs you, ${waiting}`}><Icon name="bolt" /><span class="btn__label">Needs you · </span>{waiting}</button>
      {/if}
    </div>
  </div>
</header>
