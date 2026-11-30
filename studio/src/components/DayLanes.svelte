<script>
  // One day as lanes: a row per project, a bar per Run on an hour axis.
  // Positions come from dayLanes() as fractions; the css action maps them.
  import { css } from '../css.js';
  import Icon from './Icon.svelte';
  import { clock, duration, outcome } from '../../js/workspace-format.js';

  let { plan, onopen } = $props();
  const ROW = 34;
  const WAIT = { freeze: 'Freeze', question: 'answer', approval: 'delivery approval' };
</script>

<p class="lanes__legend"><span><i class="lanes__key"></i>Run (orange while running)</span><span><i class="lanes__key lanes__key--done"></i>Green with a check: delivered</span><span><i class="lanes__key lanes__key--wait"></i>Striped: the Run waited for you (Freeze, a question, delivery approval)</span></p>
<div class="lanes" role="group" aria-label="Runs by project and hour">
  <div class="lanes__axis" aria-hidden="true">
    <span class="lanes__name"></span>
    <span class="lanes__track">{#each plan.hours as tick (tick.at)}<i class="lanes__tick" use:css={{ left: `${tick.at * 100}%` }}>{tick.label}</i>{/each}</span>
  </div>
  {#each plan.lanes as lane (lane.projectId || lane.projectName)}
    <div class="lanes__row">
      <span class="lanes__name"><b>{lane.projectName}</b><small>{lane.bars.length} Run{lane.bars.length === 1 ? '' : 's'}</small></span>
      <span class="lanes__track" use:css={{ height: `${lane.depth * ROW + 8}px` }}>
        {#each plan.hours as tick (tick.at)}<i class="lanes__grid" aria-hidden="true" use:css={{ left: `${tick.at * 100}%` }}></i>{/each}
        {#each lane.bars as bar (bar.record.runId)}
          {@const result = outcome(bar.record)}
          {@const until = bar.live ? 'now' : clock(new Date(bar.end).toISOString())}
          <button type="button" class="lanes__bar is-{result.tone}" class:is-live={bar.live} class:is-ended={bar.ended}
            use:css={{ left: `${bar.left * 100}%`, width: `${bar.width * 100}%`, top: `${bar.row * ROW + 4}px` }}
            aria-label={`${bar.record.title}, ${clock(new Date(bar.start).toISOString())} to ${until}, ${result.label}`}
            data-tip={`${bar.record.title} · ${clock(new Date(bar.start).toISOString())}–${until} · ${duration(bar.end - bar.start)}${bar.ended ? ` · ${result.label} ${until}` : ''}`}
            onclick={() => onopen(bar.record)}>
            {#each bar.waits as wait, index (index)}<i class="lanes__wait" aria-hidden="true" use:css={{ left: `${wait.left * 100}%`, width: `${wait.width * 100}%` }} data-tip={`Waited for your ${WAIT[wait.kind] || 'answer'} · ${duration(Math.round(wait.width * (bar.end - bar.start)))}`}></i>{/each}
            {#if bar.ended}<Icon name={result.icon} size="sm" />{/if}
            <span class="lanes__label">{bar.record.title}</span>
          </button>
        {/each}
        {#if plan.now != null}<i class="lanes__now" aria-hidden="true" use:css={{ left: `${plan.now * 100}%` }}></i>{/if}
      </span>
    </div>
  {:else}
    <p class="empty"><b>Nothing ran on this day.</b>Pick another day, or start a Run in any agent host.</p>
  {/each}
</div>
