<script>
  import { STAGE_NAMES } from '../../js/workspace-format.js';

  let { ring = [], waiting = false } = $props();
  const label = $derived(ring.map((item) => `${STAGE_NAMES[item.stage] || item.stage} ${item.status === 'now' ? (waiting ? 'waiting for you' : 'in progress') : item.status}`).join(', '));
</script>

<span class="sdots" role="img" aria-label={label}>{#each ring as item (item.stage)}<i class:is-done={item.status === 'done'} class:is-now={item.status === 'now' && !waiting} class:is-wait={item.status === 'now' && waiting} class:is-skipped={item.status === 'skipped'}></i>{/each}</span>
