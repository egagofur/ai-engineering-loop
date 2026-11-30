<script>
  // Card burn-up (Linear's cycle graph): cards assigned, worked and delivered,
  // cumulative per week. The gap between the lines is the work still open.
  let { data } = $props();

  let width = $state(640);
  const W = $derived(Math.max(320, width));
  const H = 170;
  const PAD = { l: 34, r: 12, t: 10, b: 24 };
  const LINES = [
    { id: 'assigned', label: 'Assigned' },
    { id: 'worked', label: 'Worked' },
    { id: 'delivered', label: 'Delivered' }
  ];
  const x = (index) => PAD.l + (index / Math.max(1, data.rows.length - 1)) * (W - PAD.l - PAD.r);
  const y = (value) => H - PAD.b - (data.max ? (value / data.max) * (H - PAD.t - PAD.b) : 0);
  const path = (id) => data.rows.map((row, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)} ${y(row[id]).toFixed(1)}`).join(' ');
  const label = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const last = $derived(data.rows[data.rows.length - 1]);
</script>

<div class="chart-box" bind:clientWidth={width}>
<svg class="chart" width={W} height={H} viewBox="0 0 {W} {H}" role="img" aria-label={last ? `${last.assigned} cards assigned, ${last.worked} worked, ${last.delivered} delivered` : 'No cards'}>
  {#each [0, 0.5, 1] as share (share)}
    <line class="chart__grid" x1={PAD.l} x2={W - PAD.r} y1={y(data.max * share)} y2={y(data.max * share)} />
    <text class="chart__axis" x={PAD.l - 8} y={y(data.max * share) + 4} text-anchor="end">{Math.round(data.max * share)}</text>
  {/each}
  {#each LINES as line (line.id)}<path class="chart__line is-{line.id}" d={path(line.id)} />{/each}
  {#each data.rows as row, index (row.start)}
    <rect class="chart__hit" x={x(index) - 12} y={PAD.t} width="24" height={H - PAD.t - PAD.b} data-tip={`Week of ${label(row.start)} · ${row.assigned} assigned · ${row.worked} worked · ${row.delivered} delivered`} />
    {#if index % 2 === 0 || index === data.rows.length - 1}<text class="chart__axis" x={x(index)} y={H - 6} text-anchor="middle">{label(row.start)}</text>{/if}
  {/each}
</svg>
</div>
<p class="chart__legend">{#each LINES as line (line.id)}<span><i class="chart__key is-{line.id}"></i>{line.label}{last ? ` ${last[line.id]}` : ''}</span>{/each}</p>
