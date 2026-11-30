<script>
  // Cycle time scatter (Linear Insights): a dot per finished Run, x = when it
  // ended, y = how long it took on a log scale so a three-day outlier does not
  // flatten every 20-minute Run. Dashed lines mark P50 and P85.
  import { duration, outcome } from '../../js/workspace-format.js';

  let { plot, onopen } = $props();

  let width = $state(640);
  const W = $derived(Math.max(320, width));
  const H = 210;
  const PAD = { l: 52, r: 12, t: 10, b: 24 };
  const MIN = 60_000;
  const TICKS = [10 * MIN, 30 * MIN, 60 * MIN, 4 * 60 * MIN, 24 * 60 * MIN, 7 * 24 * 60 * MIN];

  const lo = $derived(Math.log(Math.max(MIN, Math.min(...plot.points.map((p) => p.ms), 5 * MIN))));
  const hi = $derived(Math.log(Math.max(plot.max, 60 * MIN)));
  const x = (ms) => PAD.l + ((ms - plot.from) / Math.max(1, plot.to - plot.from)) * (W - PAD.l - PAD.r);
  const y = (ms) => H - PAD.b - ((Math.log(Math.max(ms, MIN)) - lo) / Math.max(0.001, hi - lo)) * (H - PAD.t - PAD.b);
  const ticks = $derived(TICKS.filter((ms) => Math.log(ms) >= lo && Math.log(ms) <= hi));
  const days = $derived.by(() => {
    const out = [];
    for (let at = plot.from; at <= plot.to; at += 7 * 86_400_000) out.push(at);
    return out;
  });
  const label = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
</script>

<div class="chart-box" bind:clientWidth={width}>
<svg class="chart" width={W} height={H} viewBox="0 0 {W} {H}" role="img" aria-label={`Cycle time of ${plot.points.length} finished Runs. Median ${duration(plot.p50)}, 85th percentile ${duration(plot.p85)}.`}>
  {#each ticks as ms (ms)}
    <line class="chart__grid" x1={PAD.l} x2={W - PAD.r} y1={y(ms)} y2={y(ms)} />
    <text class="chart__axis" x={PAD.l - 8} y={y(ms) + 4} text-anchor="end">{duration(ms)}</text>
  {/each}
  {#each days as at (at)}<text class="chart__axis" x={x(at)} y={H - 6} text-anchor="middle">{label(at)}</text>{/each}
  {#if plot.p85 != null}
    <line class="chart__pct chart__pct--85" x1={PAD.l} x2={W - PAD.r} y1={y(plot.p85)} y2={y(plot.p85)} />
    <text class="chart__pctlabel" x={W - PAD.r} y={y(plot.p85) - 4} text-anchor="end">P85 {duration(plot.p85)}</text>
  {/if}
  {#if plot.p50 != null}
    <line class="chart__pct" x1={PAD.l} x2={W - PAD.r} y1={y(plot.p50)} y2={y(plot.p50)} />
    <text class="chart__pctlabel" x={W - PAD.r} y={y(plot.p50) + 13} text-anchor="end">P50 {duration(plot.p50)}</text>
  {/if}
  {#each plot.points as point (point.runId + point.projectId)}
    {@const result = outcome(point)}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <circle class="chart__dot is-{result.tone}" cx={x(point.at)} cy={y(point.ms)} r="5" data-tip={`${point.title} · ${point.projectName || ''} · ${result.label} in ${duration(point.ms)}`} onclick={() => onopen && onopen(point)} />
  {/each}
</svg>
</div>
