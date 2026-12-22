<script>
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import Seg from '../components/Seg.svelte';
  import Select from '../components/Select.svelte';
  import { studio, pinnedFirst } from '../store.svelte.js';
  import { route, go } from '../router.svelte.js';
  import { css } from '../css.js';
  import { fetchUsage } from '../../js/api.js';
  import { tokens } from '../../js/workspace-format.js';

  // Usage (studio/DESIGN.md §4.19): the tokens your agents used, from each
  // project's usage ledger. Counts only: Studio knows no prices, and a Run
  // with no ledger entry is "not recorded", never zero.
  let usage = $state(null);
  let error = $state(null);
  const days = $derived([7, 30, 90].includes(Number(route.params.days)) ? Number(route.params.days) : 30);
  const project = $derived(route.params.project || 'all');
  const projectOptions = $derived([{ id: 'all', label: 'All projects' }, ...pinnedFirst(studio.projects).map((item) => ({ id: item.id, label: item.name }))]);
  const peak = $derived(usage ? Math.max(1, ...usage.byDay.map((day) => day.total)) : 1);
  const ROLE = { maker: 'Maker', reviewer: 'Review', judge: 'Judge', verification: 'Verification', unlabeled: 'Not labelled' };
  const set = (next) => go('usage', { ...route.params, ...next });

  $effect(() => {
    const query = { days, project: project === 'all' ? null : project };
    fetchUsage(query).then((next) => { usage = next; error = null; }).catch((failure) => { error = failure.message; });
  });

</script>

<div class="page">
  <PageHead title="Usage">
    {#snippet sub()}Tokens your agents used, read from each project's usage ledger. Studio shows counts, not prices.{/snippet}
  </PageHead>

  <div class="toolbar">
    <Select label="Project" icon="folder" value={project} options={projectOptions} searchAt={6} onchange={(next) => set({ project: next })} />
    <span class="grow"></span>
    <Seg value={String(days)} label="Window" onchange={(next) => set({ days: next })} options={[{ id: '7', label: '7d' }, { id: '30', label: '30d' }, { id: '90', label: '90d' }]} />
  </div>

  {#if error}<p class="notice">Could not read usage: {error}</p>{/if}

  {#if usage && !usage.entries}
    <div class="card"><p class="empty"><b>No usage recorded in the last {days} days.</b>Runs record tokens at the Judge and delivery gates, or with <span class="mono">ael budget record --from-transcript</span>.</p></div>
  {:else if usage}
    <div class="grid">
      <section class="card s-5 xl-12" aria-labelledby="usage-total">
        <header class="chead"><div class="chead__text"><h2 id="usage-total">Total</h2><p>{usage.runs} Run{usage.runs === 1 ? '' : 's'} with usage, last {days} days</p></div></header>
        <p class="bigfig">{tokens(usage.total)}<small>tokens</small></p>
        <dl class="usage-split">
          <div><dt>Input</dt><dd>{tokens(usage.input)}</dd></div>
          <div><dt>Output</dt><dd>{tokens(usage.output)}</dd></div>
          <div><dt>Read from cache</dt><dd>{usage.cacheRead ? tokens(usage.cacheRead) : '—'}</dd></div>
        </dl>
        <span class="section-label">By role</span>
        <ul class="shares">
          {#each usage.byRole as row (row.key)}
            <li><span class="shares__label">{ROLE[row.key] || row.key}</span><span class="shares__bar"><i use:css={{ '--f': row.total / Math.max(1, usage.total) }}></i></span><span class="shares__fig">{tokens(row.total)} · {Math.round((row.total / Math.max(1, usage.total)) * 100)}%</span></li>
          {/each}
        </ul>
      </section>

      <section class="card s-7 xl-12" aria-labelledby="usage-days">
        <header class="chead"><div class="chead__text"><h2 id="usage-days">By day</h2><p>UTC days, {usage.from.slice(0, 10)} to {usage.to.slice(0, 10)}</p></div></header>
        <div class="daybars" role="img" aria-label={`Tokens per day, highest ${tokens(peak)}`}>
          {#each usage.byDay as day (day.day)}
            <span class="daybars__col" data-tip={`${day.day} · ${tokens(day.total)} tokens · ${day.runs} Run${day.runs === 1 ? '' : 's'}`}><i use:css={{ '--f': day.total / peak }}></i></span>
          {/each}
        </div>
      </section>

      <section class="card card--flush s-6 xl-12" aria-labelledby="usage-models">
        <header class="chead"><div class="chead__text"><h2 id="usage-models">By model</h2></div><span class="muted">{usage.byModel.length}</span></header>
        <table class="utable">
          <thead><tr><th>Model</th><th>Tokens</th><th>Input</th><th>Output</th><th>Cache</th></tr></thead>
          <tbody>{#each usage.byModel as row (row.key)}<tr><td class="mono">{row.label}</td><td>{tokens(row.total)}</td><td>{tokens(row.input)}</td><td>{tokens(row.output)}</td><td>{row.cacheRead ? tokens(row.cacheRead) : '—'}</td></tr>{/each}</tbody>
        </table>
      </section>

      <section class="card card--flush s-6 xl-12" aria-labelledby="usage-projects">
        <header class="chead"><div class="chead__text"><h2 id="usage-projects">By project</h2></div><span class="muted">{usage.byProject.length}</span></header>
        <table class="utable">
          <thead><tr><th>Project</th><th>Tokens</th><th>Share</th></tr></thead>
          <tbody>{#each usage.byProject as row (row.key)}<tr><td>{row.label}</td><td>{tokens(row.total)}</td><td>{Math.round((row.total / Math.max(1, usage.total)) * 100)}%</td></tr>{/each}</tbody>
        </table>
      </section>

      <section class="card card--flush s-12" aria-labelledby="usage-runs">
        <header class="chead"><div class="chead__text"><h2 id="usage-runs">Runs that used the most</h2></div></header>
        <div class="flist">
          {#each usage.byRun as row (row.key)}
            {@const record = studio.runs.find((run) => run.projectId === row.projectId && run.runId === row.runId)}
            <button type="button" class="frow" onclick={() => go('run', { project: row.projectId, id: row.runId })}>
              <span class="frow__ico"><Icon name="runs" /></span>
              <span class="cell"><b>{record ? record.title : row.runId}</b><small>{record ? record.projectName : row.projectId} · {row.entries} record{row.entries === 1 ? '' : 's'}</small></span>
              <span class="frow__end">{tokens(row.total)}</span>
            </button>
          {/each}
        </div>
      </section>
    </div>
  {:else if !error}
    <p class="empty">Reading the usage ledgers…</p>
  {/if}
</div>
