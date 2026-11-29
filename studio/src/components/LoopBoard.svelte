<script>
  import Icon from './Icon.svelte';
  import { css } from '../css.js';
  import { STAGE_NAMES } from '../../js/workspace-format.js';

  let { items = [], onopen } = $props();
  const STAGES = ['goal', 'maker', 'verify', 'review', 'judge', 'deliver'];
  const ROW = 50;

  const rows = $derived(items.map(({ project, run, targetId }, index) => {
    const ring = run.ring || [];
    const now = ring.findIndex((item) => item.status === 'now');
    const done = ring.filter((item) => item.status === 'done').length;
    const reach = now >= 0 ? now : Math.max(0, done - 1);
    return { project, run, targetId, index, reach, waiting: Boolean(run.waiting), back: (run.iteration || 1) > 1 };
  }));
  const counts = $derived(STAGES.map((stage, position) => rows.filter((row) => row.reach === position).length));
</script>

<div class="loop" role="region" aria-label="Runs across the loop">
  <div class="loop__grid">
    <div class="loop__corner">Run</div>
    {#each STAGES as stage, position (stage)}<div class="loop__stage">{STAGE_NAMES[stage]}{#if counts[position]}<b>{counts[position]}</b>{/if}</div>{/each}
    {#each rows as row (row.targetId + row.run.runId)}
      <div class="loop__row">
        <div class="loop__name"><span class="cell"><b>{row.project.name}</b><small>{row.run.worktreeId ? 'worktree' : `iteration ${row.run.iteration || 1}`}</small></span></div>
        {#each STAGES as stage (stage)}<div class="loop__cell"></div>{/each}
      </div>
    {/each}
    <div class="loop__bars">
      {#each rows as row (row.targetId + row.run.runId)}
        <button type="button" class="loop__bar" class:is-waiting={row.waiting} class:is-back={row.back && !row.waiting} data-row={row.index}
          use:css={{ top: `${row.index * ROW + 8}px`, left: '4px', width: `calc(${((row.reach + 1) / 6) * 100}% - 8px)` }}
          aria-label={`${row.run.task || row.run.runId}, ${row.project.name}, ${row.waiting ? 'waiting for you' : `at ${STAGE_NAMES[STAGES[row.reach]]}`}`}
          onclick={() => onopen(row)}>
          <span class="loop__bar-ico"><Icon name={row.waiting ? 'bolt' : row.back ? 'back' : 'runs'} size="sm" /></span>
          <span>{row.run.task || row.run.runId}</span>
          {#if row.back}<small>×{row.run.iteration}</small>{/if}
        </button>
      {/each}
    </div>
  </div>
  {#if !rows.length}<p class="empty"><b>No Run is moving right now.</b>Start one in your agent host with <span class="mono">ael run "&lt;task&gt;"</span>.</p>{/if}
</div>
