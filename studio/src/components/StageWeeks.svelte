<script>
  // Time in stage per week (Linear's time-in-status): a stacked bar per week,
  // one shade per stage, so a stage that keeps growing stands out.
  import { CHART_STAGES } from '../../js/charts.js';
  import { duration, STAGE_NAMES } from '../../js/workspace-format.js';

  let { data } = $props();

  let width = $state(640);
  const W = $derived(Math.max(320, width));
  const H = 200;
  const PAD = { l: 8, r: 8, t: 8, b: 24 };
  const slot = $derived((W - PAD.l - PAD.r) / Math.max(1, data.rows.length));
  const bar = $derived(Math.min(44, slot * 0.6));
  const scale = (ms) => (data.max ? (ms / data.max) * (H - PAD.t - PAD.b) : 0);
  const label = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
</script>

<div class="chart-box" bind:clientWidth={width}>
<svg class="chart" width={W} height={H} viewBox="0 0 {W} {H}" role="img" aria-label="Time in each stage per week">
  <line class="chart__grid" x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} />
  {#each data.rows as row, index (row.start)}
    {@const cx = PAD.l + slot * index + slot / 2}
    {@const tip = `Week of ${label(row.start)} · ${row.runs} Run${row.runs === 1 ? '' : 's'} · ${CHART_STAGES.filter((stage) => row.stages[stage]).map((stage) => `${STAGE_NAMES[stage]} ${duration(row.stages[stage])}`).join(' · ') || 'no stage time'}${row.wait ? ` · waited for you ${duration(row.wait)}` : ''}`}
    <g data-tip={tip}>
      <rect class="chart__hit" x={cx - slot / 2} y={PAD.t} width={slot} height={H - PAD.t - PAD.b} />
      {#each CHART_STAGES as stage, s (stage)}
        {@const below = CHART_STAGES.slice(0, s).reduce((sum, name) => sum + row.stages[name], 0)}
        {#if row.stages[stage]}<rect class="chart__stack s-{s}" x={cx - bar / 2} y={H - PAD.b - scale(below + row.stages[stage])} width={bar} height={Math.max(1, scale(row.stages[stage]) - 1)} rx="3" />{/if}
      {/each}
    </g>
    <text class="chart__axis" x={cx} y={H - 6} text-anchor="middle">{label(row.start)}</text>
  {/each}
</svg>
</div>
<p class="chart__legend">{#each CHART_STAGES as stage, s (stage)}<span><i class="chart__key s-{s}"></i>{STAGE_NAMES[stage]}</span>{/each}</p>
