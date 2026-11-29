<script>
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import { trapFocus } from '../../js/sheet.js';
  import { overlayIn, overlayOut } from '../motion.js';

  let { title, sub = '', onclose, children, foot, label = 'Close', wide = false } = $props();
  let scrim = $state();
  let panel = $state();
  let closing = false;
  const opener = typeof document === 'undefined' ? null : document.activeElement;

  export async function close() {
    if (closing) return;
    closing = true;
    await overlayOut(scrim, panel, { from: 'right' });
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
    overlayIn(scrim, panel, { from: 'right' });
    panel.focus({ preventScroll: true });
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="scrim" bind:this={scrim} onclick={close}></div>
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="drawer" class:drawer--wide={wide} role="dialog" aria-modal="true" aria-label={title} tabindex="-1" bind:this={panel} onkeydown={keydown}>
  <header class="drawer__head">
    <div class="grow"><h2>{title}</h2>{#if sub}<p>{sub}</p>{/if}</div>
    <button type="button" class="ibtn ibtn--flat ibtn--sm" aria-label={label} onclick={close}><Icon name="close" /></button>
  </header>
  <div class="drawer__body" data-stagger>{@render children()}</div>
  {#if foot}<footer class="drawer__foot">{@render foot()}</footer>{/if}
</div>
