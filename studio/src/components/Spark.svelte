<script>
  // Sparkline. With `tips` (one label per value) each point can be hovered
  // or focused to read its value.
  let { values = [], tips = null, width = 92, height = 30 } = $props();
  let hover = $state(null);
  const points = $derived.by(() => {
    if (values.length < 2) return null;
    const max = Math.max(...values, 1);
    const step = width / (values.length - 1);
    return values.map((value, index) => [index * step, height - (value / max) * (height - 3) - 1.5]);
  });
  const line = $derived(points ? points.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ') : '');
  const area = $derived(points ? `${line} L${width} ${height} L0 ${height} Z` : '');
  const slot = $derived(points ? width / points.length : 0);
</script>

{#if points}
  <svg class="spark" class:is-live={tips} viewBox="0 0 {width} {height}" role="img" aria-hidden={tips ? undefined : 'true'} aria-label={tips ? tips.join('; ') : undefined} onpointerleave={() => (hover = null)}>
    <path class="spark__area" d={area} /><path d={line} />
    {#if tips}
      {#if hover !== null}<circle class="spark__dot" cx={points[hover][0]} cy={points[hover][1]} r="3" />{/if}
      {#each points as point, index (index)}
        <!-- Pointer-only hover; the values are in the svg's aria-label. -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <rect class="spark__hit" x={Math.max(0, point[0] - slot / 2)} y="0" width={slot} height={height} data-tip={tips[index]} onpointerenter={() => (hover = index)} />
      {/each}
    {/if}
  </svg>
{/if}
