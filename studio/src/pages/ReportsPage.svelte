<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import Seg from '../components/Seg.svelte';
  import Select from '../components/Select.svelte';
  import Spark from '../components/Spark.svelte';
  import { studio, pinnedFirst } from '../store.svelte.js';
  import { route, go } from '../router.svelte.js';
  import { page, tiles } from '../motion.js';
  import { fetchReport, reportExportUrl } from '../../js/api.js';
  import { metricValue, trendLabel } from '../../js/workspace-format.js';

  let root = $state();
  let report = $state(null);
  let problem = $state(null);
  let grid = $state();

  const project = $derived(route.params.project || null);
  const weeks = $derived([4, 8, 12].includes(Number(route.params.weeks)) ? Number(route.params.weeks) : 8);
  const projectOptions = $derived([{ id: 'all', label: 'All projects' }, ...pinnedFirst(studio.projects).map((item) => ({ id: item.id, label: item.name, hint: studio.pinned.includes(item.id) ? 'pinned' : undefined }))]);
  const set = (params) => go('reports', Object.fromEntries(Object.entries({ project, weeks, ...params }).filter(([, value]) => value && value !== 'all' && value !== 8)));
  
  const highlights = $derived(report ? report.metrics.filter((metric) => metric.good !== null && metric.samples >= 3).sort((a, b) => Number(b.good === false) - Number(a.good === false)).slice(0, 3) : []);

  $effect(() => {
    const wanted = { project, weeks };
    problem = null;
    fetchReport(wanted).then((next) => {
      report = next;
      queueMicrotask(() => grid && tiles([...grid.querySelectorAll('.kpi')], { delay: 0 }));
    }).catch((error) => { problem = error.message; });
  });

  // Sparkline points with a label each; empty windows are skipped.
  function spark(metric) {
    const shown = report.weeks.map((week, index) => ({ week, value: metric.series[index] })).filter((item) => item.value !== null);
    return { values: shown.map((item) => item.value), tips: shown.map((item) => `7 days to ${new Date(item.week.end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}: ${metricValue(metric, item.value)}`) };
  }

  onMount(() => page(root));
</script>

<div class="page" bind:this={root}>
  <PageHead title="Reports" mark={3}>
    {#snippet sub()}{report ? `The last 7 days against the ${Math.min(4, weeks - 1)} weeks before. Computed from your run log; no AI involved.` : 'How the loop is going, week by week.'}{/snippet}
    {#snippet actions()}
      <a class="btn" href={reportExportUrl({ project, weeks, format: 'md' })} download><Icon name="file" />Markdown</a>
      <a class="btn" href={reportExportUrl({ project, weeks, format: 'csv' })} download><Icon name="file" />CSV</a>
    {/snippet}
  </PageHead>

  <div class="toolbar">
    <Select label="Project" icon="folder" value={project || 'all'} options={projectOptions} searchAt={6} onchange={(next) => set({ project: next })} />
    <Seg value={weeks} label="Weeks" onchange={(next) => set({ weeks: next })} options={[{ id: 4, label: '4 weeks' }, { id: 8, label: '8 weeks' }, { id: 12, label: '12 weeks' }]} />
  </div>

  {#if problem}<p class="notice">{problem}</p>{/if}

  {#if report}
    {#if highlights.length}
      <section class="card card--ink report-lead" aria-label="The last 7 days in short">
        <span class="eyebrow">The last 7 days in short</span>
        <ul>{#each highlights as metric (metric.id)}<li class:is-bad={metric.good === false}>{metric.text}</li>{/each}</ul>
      </section>
    {/if}
    <section class="kpis kpis--report" aria-label="Metrics" bind:this={grid}>
      {#each report.metrics as metric (metric.id)}
        {@const trend = trendLabel(metric)}
        <article class="kpi">
          <span class="kpi__label">{metric.label}</span>
          <span class="kpi__value">{metricValue(metric)}</span>
          <span class="kpi__foot">
            {#if trend}<span class="chip-mini" class:is-good={metric.good} class:is-bad={metric.good === false}>{trend}</span>{/if}
            <span>{metric.baseline !== null ? `before: ${metricValue(metric, metric.baseline)}` : 'no earlier data'}</span>
            <Spark {...spark(metric)} />
          </span>
          <p class="kpi__note">{metric.explain} · {metric.samples} sample{metric.samples === 1 ? '' : 's'}{metric.id === 'leadTime' && !metric.samples ? ' (needs Runs linked to GitLab cards Studio has seen)' : ''}</p>
        </article>
      {/each}
    </section>
    <section class="card card--flush list-card mt-14" aria-label="Weeks">
      <div class="day">By week<small>Runs that ended in each 7-day window</small></div>
      <div class="rtable" role="table" aria-label="Metrics by week">
        <div class="rtable__row rtable__head" role="row"><span role="columnheader">7 days to</span><span role="columnheader">Runs</span>{#each report.metrics as metric (metric.id)}<span role="columnheader">{metric.label}</span>{/each}</div>
        {#each [...report.weeks].reverse() as week, index (week.start)}
          {@const at = report.weeks.length - 1 - index}
          <div class="rtable__row" role="row"><span role="cell">{new Date(week.end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span><span role="cell">{week.runs}</span>{#each report.metrics as metric (metric.id)}<span role="cell">{metricValue(metric, metric.series[at])}</span>{/each}</div>
        {/each}
      </div>
    </section>
  {:else if !problem}
    <p class="empty">Reading the run log…</p>
  {/if}
</div>
