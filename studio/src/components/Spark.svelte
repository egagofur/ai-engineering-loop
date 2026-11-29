<script>
  let { values = [], width = 92, height = 30 } = $props();
  const points = $derived.by(() => {
    if (values.length < 2) return null;
    const max = Math.max(...values, 1);
    const step = width / (values.length - 1);
    return values.map((value, index) => [index * step, height - (value / max) * (height - 3) - 1.5]);
  });
  const line = $derived(points ? points.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ') : '');
  const area = $derived(points ? `${line} L${width} ${height} L0 ${height} Z` : '');
</script>

{#if points}<svg class="spark" viewBox="0 0 {width} {height}" aria-hidden="true"><path class="spark__area" d={area} /><path d={line} /></svg>{/if}
