<script>
  import { studio, liveRuns, waits } from '../store.svelte.js';

  // The status bar under every page (studio/DESIGN.md §3.1): the keys that
  // work here on the left, the connection and what is running on the right.
  const running = $derived(liveRuns(studio.projects).length);
  const waiting = $derived(waits(studio.projects).length);
  const state = $derived(studio.live === 'live' ? 'Live' : studio.live === 'offline' ? 'Offline' : 'Connecting');

  const KEYS = [
    { keys: ['⌘', 'K'], label: 'search' },
    { keys: ['G', 'S I R P'], label: 'go to' },
    { keys: ['N'], label: 'oldest wait' },
    { keys: ['['], label: 'sidebar' }
  ];
</script>

<footer class="sbar">
  <ul class="sbar__keys" aria-label="Keyboard shortcuts">
    {#each KEYS as hint (hint.label)}
      <li>{#each hint.keys as key}<span class="kbd">{key}</span>{/each}<span>{hint.label}</span></li>
    {/each}
  </ul>
  <p class="sbar__state" aria-live="polite">
    <span class="live" class:is-off={studio.live !== 'live'}></span>
    <span>{state}</span>
    <span class="muted">· {running} running{#if waiting} · {waiting} waiting{/if}</span>
  </p>
</footer>
