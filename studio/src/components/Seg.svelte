<script>
  import { onMount } from 'svelte';
  import { pill } from '../motion.js';

  let { value, options, label, onchange, ink = false } = $props();
  let box = $state();
  let thumb = $state();
  let ready = false;

  $effect(() => {
    void value;
    queueMicrotask(() => {
      if (box) pill(thumb, box.querySelector('[aria-pressed="true"]'), { animate: ready });
      ready = true;
    });
  });

  onMount(() => {
    const observer = new ResizeObserver(() => pill(thumb, box.querySelector('[aria-pressed="true"]'), { animate: false }));
    observer.observe(box);
    return () => observer.disconnect();
  });
</script>

<div class="seg" class:seg--ink={ink} role="group" aria-label={label} bind:this={box}>
  <span class="seg__thumb" bind:this={thumb}></span>
  {#each options as option (option.id)}
    <button type="button" aria-pressed={option.id === value ? 'true' : 'false'} onclick={() => onchange(option.id)}>{option.label}{#if option.count != null}<span class="muted">{option.count}</span>{/if}</button>
  {/each}
</div>
