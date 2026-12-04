<script>
  import { onMount } from 'svelte';
  import { tipIn } from '../motion.js';
  import { css } from '../css.js';

  let tip = $state(null);
  let el = $state();
  // Once a tip has been open, the next one within this window appears at once:
  // sweeping across the toolbar should not replay the fade on every icon.
  const WARM_MS = 400;
  let warmUntil = 0;
  let warm = false;

  $effect(() => {
    if (tip && el && !warm) tipIn(el);
  });

  // Text cut off with an ellipsis or a line clamp gets its full value as a tip,
  // so a long title, path or email is never unreadable. Elements with their own
  // data-tip or a native title keep those.
  function truncated(start) {
    for (let el = start, depth = 0; el && el.nodeType === 1 && depth < 3; el = el.parentElement, depth += 1) {
      if (el.closest('[data-tip], [title]')) return null;
      const style = getComputedStyle(el);
      const clamp = style.webkitLineClamp && style.webkitLineClamp !== 'none';
      const cut = (style.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) || (clamp && el.scrollHeight > el.clientHeight + 1);
      if (cut) return el;
    }
    return null;
  }

  onMount(() => {
    const show = (event) => {
      const tagged = event.target.closest?.('[data-tip]');
      const cut = !tagged && event.type === 'pointerover' ? truncated(event.target) : null;
      const target = tagged || cut;
      const text = tagged ? tagged.dataset.tip : cut ? cut.textContent.trim() : '';
      if (!target || !text) return;
      const inTop = Boolean(target.closest('.top'));
      if (inTop && innerWidth <= 760) return;
      if (target.classList.contains('tnav__item') && innerWidth >= 1280) return;
      const box = target.getBoundingClientRect();
      // Half the widest tip (420px) plus a margin, so a long tip never runs off the screen.
      const edge = text.length > 40 ? Math.min(222, innerWidth / 2) : 80;
      // Below the top bar; above anything else (charts sit under the pointer).
      const below = inTop || box.top < 60;
      const next = { text, x: Math.min(Math.max(box.left + box.width / 2, edge), innerWidth - edge), y: below ? box.bottom + 10 : box.top - 10, above: !below };
      queueMicrotask(() => { warm = tip !== null || performance.now() < warmUntil; tip = next; });
    };
    // focusout fires synchronously while Svelte removes a focused element;
    // changing state then is unsafe, so it waits for a microtask.
    const hide = () => queueMicrotask(() => { if (tip) warmUntil = performance.now() + WARM_MS; tip = null; });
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
