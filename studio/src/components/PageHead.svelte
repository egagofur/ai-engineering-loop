<script>
  import { onMount } from 'svelte';
  import { title as rise } from '../motion.js';

  // The page's own head under the breadcrumb bar: a plain title, one sentence
  // of live facts and the page's actions. No highlighter mark (DESIGN.md §4.3).
  let { title, sub, actions } = $props();
  let heading = $state();

  onMount(() => rise(heading));
</script>

<header class="phead">
  <div class="phead__text">
    <h1 class="phead__title" bind:this={heading} data-text={title} aria-label={title}></h1>
    {#if sub}<p class="phead__sub">{@render sub()}</p>{/if}
  </div>
  {#if actions}<div class="phead__actions">{@render actions()}</div>{/if}
</header>
