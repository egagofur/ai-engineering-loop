<script>
  import { onMount } from 'svelte';
  import { title as rise } from '../motion.js';

  let { title, mark = 1, sub, actions } = $props();
  let heading = $state();
  let markEl = $state();

  onMount(() => rise(heading, markEl));
</script>

<header class="phead">
  <div class="phead__text">
    <div class="phead__title">
      <span class="phead__mark mk-{mark}" bind:this={markEl} aria-hidden="true"></span>
      <h1 bind:this={heading} data-text={title} aria-label={title}></h1>
    </div>
    {#if sub}<p class="phead__sub">{@render sub()}</p>{/if}
  </div>
  {#if actions}<div class="phead__actions">{@render actions()}</div>{/if}
</header>
