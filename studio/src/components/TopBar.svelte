<script>
  import { onMount, tick } from 'svelte';
  import Icon from './Icon.svelte';
  import BotMark from './BotMark.svelte';
  import { PAGES, route } from '../router.svelte.js';
  import { studio, waits } from '../store.svelte.js';
  import { magnetic, pill } from '../motion.js';

  let { onsearch, ontheme, onbell, onneeds } = $props();

  let nav = $state();
  let pillEl = $state();
  let stuck = $state(false);
  let compact = $state(false);
  let fullWidth = 0;
  let first = true;

  const waiting = $derived(waits(studio.projects).length);
  const counts = $derived({ inbox: studio.inbox.unread, studio: waiting });
  const isDark = $derived(studio.theme === 'dark' || (studio.theme === 'system' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches));

  const mag = (node) => ({ destroy: magnetic(node) });
  // Badges stay badge-sized; the exact count is in the aria-label and on the Inbox page.
  const badge = (n) => (n > 99 ? '99+' : String(n));

  function place(animate) {
    if (!nav || !pillEl) return;
    pill(pillEl, nav.querySelector('[aria-current="page"]'), { animate });
  }

  // Labels show only when the whole nav fits between the brand and the tools.
  // Measured, not guessed from a breakpoint: the tools grow when "Needs you"
  // appears, and an overflowing nav would spill over the brand and search.
  async function fit() {
    if (!nav) return;
    const row = nav.parentElement;
    if (!compact) fullWidth = nav.scrollWidth;
    const others = [...row.children].filter((el) => el !== nav && el.offsetParent !== null);
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    const room = row.clientWidth - parseFloat(getComputedStyle(row).paddingLeft) - parseFloat(getComputedStyle(row).paddingRight)
      - others.reduce((sum, el) => sum + el.offsetWidth, 0) - gap * others.length;
    const next = fullWidth > room;
    if (next !== compact) {
      compact = next;
      await tick();
    }
    place(false);
  }

  $effect(() => {
    void route.page;
    queueMicrotask(() => {
      place(!first);
      first = false;
    });
  });

  onMount(() => {
    // Watch the row, the brand and tools, and every nav item: a web font that
    // lands after first paint narrows the labels without resizing the row,
    // and the pill must follow the item, not the fallback font's width.
    const observer = new ResizeObserver(() => fit());
    observer.observe(nav.parentElement);
    for (const el of nav.parentElement.children) if (el !== nav) observer.observe(el);
    for (const item of nav.querySelectorAll('.tnav__item')) observer.observe(item);
    document.fonts?.ready.then(() => fit());
    const onFonts = () => fit();
    document.fonts?.addEventListener?.('loadingdone', onFonts);
    const onScroll = () => { stuck = scrollY > 4; };
    addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener?.('loadingdone', onFonts);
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
    <nav class="tnav" class:is-compact={compact} aria-label="Pages" bind:this={nav}>
      <span class="tnav__pill" bind:this={pillEl}></span>
      {#each PAGES as page (page.id)}
        <a class="tnav__item" href="#/{page.id}" aria-current={route.page === page.id ? 'page' : undefined} data-tip={counts[page.id] > 99 ? `${page.label}, ${counts[page.id]}` : page.label}>
          <Icon name={page.icon} /><span class="tnav__label">{page.label}</span>
          {#if counts[page.id]}<span class="tnav__count" class:is-brand={page.id === 'studio' || page.id === 'inbox'}>{badge(counts[page.id])}</span>{/if}
        </a>
      {/each}
    </nav>
    <div class="tools">
      <button type="button" class="ibtn search-ibtn" onclick={onsearch} aria-label="Search"><Icon name="search" /></button>
      <button type="button" class="search-pill" onclick={onsearch} aria-label="Search" data-tip="Search  ⌘K"><Icon name="search" size="sm" /><span>Search…</span><span class="kbd">⌘K</span></button>
      <button type="button" class="ibtn" onclick={(event) => ontheme(event.currentTarget)} aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'} data-tip={isDark ? 'Light mode' : 'Dark mode'}><Icon name={isDark ? 'sun' : 'moon'} /></button>
      <button type="button" class="ibtn" onclick={(event) => onbell(event.currentTarget)} aria-label={studio.inbox.unread ? `Inbox, ${studio.inbox.unread} unread` : 'Inbox'} data-tip="Inbox"><Icon name="bell" />{#if studio.inbox.unread}<span class="ibtn__badge">{badge(studio.inbox.unread)}</span>{/if}</button>
      {#if waiting}
        <button type="button" class="btn btn--brand" use:mag onclick={onneeds} aria-label={`Needs you, ${waiting}`}><Icon name="bolt" /><span class="btn__label">Needs you · </span>{waiting}</button>
      {/if}
    </div>
  </div>
</header>
