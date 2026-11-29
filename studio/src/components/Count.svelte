<script>
  import { count, flash } from '../motion.js';

  let { value = 0, format = (n) => String(Math.round(n)), className = '' } = $props();
  let el = $state();
  let previous = null;

  $effect(() => {
    const next = Number(value) || 0;
    if (!el) return;
    count(el, next, format);
    if (previous !== null && previous !== next) flash(el);
    previous = next;
  });
</script>

<span class={className} bind:this={el}>{format(0)}</span>
