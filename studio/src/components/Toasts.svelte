<script>
  import Icon from './Icon.svelte';
  import { studio, dismissToast } from '../store.svelte.js';
  import { toastIn } from '../motion.js';

  const enter = (node) => toastIn(node);
</script>

<div class="toasts" aria-live="polite">
  {#each studio.toasts as item (item.id)}
    <div class="toast is-{item.tone}" use:enter>
      <Icon name={item.tone === 'good' ? 'check' : 'alert'} />
      <span>{item.message}</span>
      <button type="button" class="ibtn ibtn--flat ibtn--sm" aria-label="Dismiss" onclick={() => dismissToast(item.id)}><Icon name="close" size="sm" /></button>
    </div>
  {/each}
</div>
