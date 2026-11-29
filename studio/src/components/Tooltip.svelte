<script>
  import { onMount } from 'svelte';
  import { tipIn } from '../motion.js';
  import { css } from '../css.js';

  let tip = $state(null);
  let el = $state();

  $effect(() => {
    if (tip && el) tipIn(el);
  });

  onMount(() => {
    const show = (event) => {
      const target = event.target.closest?.('[data-tip]');
      if (!target || !target.dataset.tip) return;
      const inTop = Boolean(target.closest('.top'));
      if (inTop && innerWidth <= 760) return;
      if (target.classList.contains('tnav__item') && innerWidth >= 1280) return;
      const box = target.getBoundingClientRect();
      // Below the top bar; above anything else (charts sit under the pointer).
      const below = inTop || box.top < 60;
      const next = { text: target.dataset.tip, x: Math.min(Math.max(box.left + box.width / 2, 80), innerWidth - 80), y: below ? box.bottom + 10 : box.top - 10, above: !below };
      queueMicrotask(() => { tip = next; });
    };
    // focusout fires synchronously while Svelte removes a focused element;
    // changing state then is unsafe, so it waits for a microtask.
    const hide = () => queueMicrotask(() => { tip = null; });
    document.addEventListener('pointerover', show);
    document.addEventListener('focusin', show);
    document.addEventListener('pointerout', hide);
    document.addEventListener('focusout', hide);
    return () => {
      document.removeEventListener('pointerover', show);
      document.removeEventListener('focusin', show);
      document.removeEventListener('pointerout', hide);
      document.removeEventListener('focusout', hide);
    };
  });
</script>

{#if tip}<div class="tip" role="tooltip" bind:this={el} use:css={{ left: `${tip.x}px`, top: `${tip.y}px`, translate: tip.above ? '-50% -100%' : '-50% 0' }}>{tip.text}</div>{/if}
