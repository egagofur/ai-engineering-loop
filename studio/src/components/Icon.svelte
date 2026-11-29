<script>
  import { ICONS } from '../icons.js';

  let { name, size = '' } = $props();
  const paths = $derived(ICONS[name] || ICONS.dot);
</script>

<svg class="ico{size ? ` ico--${size}` : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{#each paths as d}<path {d} />{/each}</svg>
