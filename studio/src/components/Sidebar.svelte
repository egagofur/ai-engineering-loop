<script>
  import Icon from './Icon.svelte';
  import BotMark from './BotMark.svelte';
  import { NAV_GROUPS, navOf, route } from '../router.svelte.js';
  import { studio, waits } from '../store.svelte.js';

  // The left sidebar (studio/DESIGN.md §3.1): brand, search, pages in groups,
  // and you, the theme and the collapse button at the foot. Collapsed, it is a
  // rail of icons; each item keeps its name as a tip and an accessible name.
  let { rail = false, onsearch, ontheme, ontoggle } = $props();

  const waiting = $derived(waits(studio.projects).length);
  const counts = $derived({ inbox: studio.inbox.unread, studio: waiting });
  const isDark = $derived(studio.theme === 'dark' || (studio.theme === 'system' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches));
  // Badges stay badge-sized; the exact count is in the aria-label and on the page.
  const badge = (n) => (n > 99 ? '99+' : String(n));
  const initial = $derived((studio.me.actor || '?').trim().charAt(0).toUpperCase() || '?');
</script>

<aside class="side" class:is-rail={rail} aria-label="Studio">
  <a class="brand" href="#/studio" aria-label="AEL Studio" data-tip={rail ? 'AEL Studio' : undefined}>
    <span class="brand__mark brand__mark--bot"><BotMark size={28} /></span>
    <span class="brand__text side__label"><b>AEL Studio</b></span>
  </a>
  <button type="button" class="side__search" onclick={onsearch} aria-label="Search" data-tip="Search  ⌘K">
    <Icon name="search" size="sm" /><span class="side__label">Search</span><span class="side__keys side__label"><span class="kbd">⌘</span><span class="kbd">K</span></span>
  </button>
  <nav class="snav" aria-label="Pages">
    {#each NAV_GROUPS as group (group.label)}
      <div class="snav__group">
        <span class="snav__heading side__label">{group.label}</span>
        {#each group.pages as page (page.id)}
          <a class="snav__item" href="#/{page.id}" aria-current={navOf(route.page) === page.id ? 'page' : undefined} aria-label={counts[page.id] ? `${page.label}, ${counts[page.id]}` : undefined} data-tip={rail ? page.label : undefined}>
            <Icon name={page.icon} size="sm" /><span class="side__label">{page.label}</span>
            {#if counts[page.id]}<span class="snav__count" class:is-brand={page.id === 'studio'}>{badge(counts[page.id])}</span>{/if}
          </a>
        {/each}
      </div>
    {/each}
  </nav>
  <div class="side__foot">
    <span class="side__me" data-tip={rail ? studio.me.actor || 'You' : undefined}><span class="avatar" aria-hidden="true">{initial}</span><span class="side__label side__name">{studio.me.actorValid ? studio.me.actor : 'You'}</span></span>
    <button type="button" class="ibtn ibtn--flat ibtn--sm side__label" onclick={(event) => ontheme(event.currentTarget)} aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'} data-tip={isDark ? 'Light mode' : 'Dark mode'}><Icon name={isDark ? 'sun' : 'moon'} /></button>
    <button type="button" class="ibtn ibtn--flat ibtn--sm" onclick={ontoggle} aria-label={rail ? 'Expand the sidebar' : 'Collapse the sidebar'} aria-pressed={rail} data-tip={rail ? 'Expand  [' : 'Collapse  ['}><Icon name="panel" /></button>
  </div>
</aside>
