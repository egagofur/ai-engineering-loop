<script>
  import Icon from './Icon.svelte';
  import BotMark from './BotMark.svelte';
  import { pageOf, route } from '../router.svelte.js';
  import { studio, waits } from '../store.svelte.js';

  // The thin bar above every page (studio/DESIGN.md §3.1): where you are, and
  // how many Runs wait for you. On a phone it also carries the brand, search
  // and the theme switch, because the sidebar is hidden there.
  let { onsearch, ontheme, onneeds } = $props();

  const page = $derived(pageOf(route.page));
  const parent = $derived(page.parent ? pageOf(page.parent) : null);
  const waiting = $derived(waits(studio.projects).length);
  const isDark = $derived(studio.theme === 'dark' || (studio.theme === 'system' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches));
</script>

<header class="head">
  <a class="head__brand" href="#/studio" aria-label="AEL Studio"><BotMark size={28} /></a>
  <nav class="crumbs" aria-label="Breadcrumb">
    <span class="crumbs__group">{page.group}</span>
    <Icon name="chevR" size="sm" />
    {#if parent}
      <a class="crumbs__link" href="#/{parent.id}">{parent.label}</a>
      <Icon name="chevR" size="sm" />
    {/if}
    <span class="crumbs__page" aria-current="page">{(parent && studio.crumb) || page.label}</span>
  </nav>
  <div class="head__tools">
    {#if waiting}
      <button type="button" class="needpill" onclick={onneeds} aria-label={`Needs you, ${waiting}`}><span class="live is-brand"></span>{waiting} need{waiting === 1 ? 's' : ''} you</button>
    {/if}
    <button type="button" class="ibtn ibtn--flat ibtn--sm head__phone" onclick={onsearch} aria-label="Search"><Icon name="search" /></button>
    <button type="button" class="ibtn ibtn--flat ibtn--sm head__phone" onclick={(event) => ontheme(event.currentTarget)} aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}><Icon name={isDark ? 'sun' : 'moon'} /></button>
  </div>
</header>
