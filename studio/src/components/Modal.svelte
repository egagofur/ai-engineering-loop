<script>
  import { onMount } from 'svelte';
  import { trapFocus } from '../../js/sheet.js';
  import { overlayIn, overlayOut } from '../motion.js';

  let { title, sub = '', origin = null, onclose, children, foot } = $props();
  let scrim = $state();
  let panel = $state();
  let closing = false;
  const opener = typeof document === 'undefined' ? null : document.activeElement;

  export async function close() {
    if (closing) return;
    closing = true;
    await overlayOut(scrim, panel, { from: 'center' });
    onclose();
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  }

  function keydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else trapFocus(event, panel);
  }

  onMount(() => {
    let transformOrigin = null;
    if (origin && panel) {
      const box = panel.getBoundingClientRect();
      transformOrigin = `${origin.x - box.left}px ${origin.y - box.top}px`;
    }
    overlayIn(scrim, panel, { from: 'center', origin: transformOrigin });
    (panel.querySelector('[data-autofocus]') || panel.querySelector('input, textarea, button')).focus({ preventScroll: true });
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="scrim" bind:this={scrim} onclick={close}></div>
<div class="modal-wrap">
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal" role="dialog" aria-modal="true" aria-label={title} tabindex="-1" bind:this={panel} onkeydown={keydown}>
    <header class="modal__head"><h2>{title}</h2>{#if sub}<p>{sub}</p>{/if}</header>
    <div class="modal__body">{@render children()}</div>
    {#if foot}<footer class="modal__foot">{@render foot()}</footer>{/if}
  </div>
</div>
