<script>
  // When Runs wait for you: weekday x hour, darker = more minutes waiting.
  // Only the hours that ever had a wait are drawn, so the grid stays readable.
  import { duration } from '../../js/workspace-format.js';
  import { css } from '../css.js';

  let { data } = $props();

  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const hours = $derived.by(() => {
    const used = [];
    for (let hour = 0; hour < 24; hour += 1) if (data.grid.some((row) => row[hour] > 0)) used.push(hour);
    if (!used.length) return [];
    const out = [];
    for (let hour = used[0]; hour <= used[used.length - 1]; hour += 1) out.push(hour);
    return out;
  });
</script>

{#if hours.length}
  <div class="heat" role="table" aria-label="Waits that started by weekday and hour" use:css={{ '--cols': hours.length }}>
    <span class="heat__corner" role="presentation"></span>
    {#each hours as hour (hour)}<span class="heat__hour" role="columnheader">{hour % 3 === 0 ? String(hour).padStart(2, '0') : ''}</span>{/each}
    {#each DAYS as day, d (day)}
      <span class="heat__day" role="rowheader">{day}</span>
      {#each hours as hour (hour)}
        {@const min = data.grid[d][hour]}
        <span class="heat__cell" role="cell" use:css={{ '--a': data.max ? (min / data.max).toFixed(3) : 0 }} data-tip={`${day} ${String(hour).padStart(2, '0')}:00 · ${min ? `${min} wait${min === 1 ? '' : 's'} started · you answered in ${duration(data.median[d][hour])} (median)` : 'no wait started'}`}></span>
      {/each}
    {/each}
  </div>
{:else}
  <p class="empty">No Run waited for you in this window.</p>
{/if}
