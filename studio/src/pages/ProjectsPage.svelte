<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import StageDots from '../components/StageDots.svelte';
  import ErdView from '../components/ErdView.svelte';
  import DrawingsView from '../components/DrawingsView.svelte';
  import { studio, openLayer, toast, loadProjects, pinnedFirst, togglePin, isPinned } from '../store.svelte.js';
  import { go } from '../router.svelte.js';
  import { page } from '../motion.js';
  import { fetchCandidates, fetchInitJobs, fetchSpecbooks, startInit } from '../../js/api.js';
  import { relative, runClock } from '../../js/workspace-format.js';
  import { projectHealth, HEALTH } from '../../js/charts.js';
  import Spark from '../components/Spark.svelte';

  let root = $state();
  let candidates = $state(null);
  let jobs = $state([]);
  let manual = $state('');
  let problem = $state(null);
  let timer = null;
  let books = $state([]);
  let booksLoaded = $state(false);
  let erdFor = $state(null);
  let drawingsFor = $state(null);
  const booksFor = (id) => books.filter((book) => (book.projects || []).includes(id));

  // Group the run log once and compute each project's health once: per-card filters over every Run grew with projects × runs.
  const runsByProject = $derived.by(() => {
    const map = new Map();
    for (const run of studio.runs) {
      if (!map.has(run.projectId)) map.set(run.projectId, []);
      map.get(run.projectId).push(run);
    }
    return map;
  });
  const runsFor = (id) => runsByProject.get(id) || [];
  const healthById = $derived(new Map(studio.projects.map((project) => [project.id, projectHealth(project, runsFor(project.id), { now: studio.now })])));
  const ranked = $derived(pinnedFirst(studio.projects).map((project) => ({ project, status: healthById.get(project.id).status })));
  const active = $derived(ranked.filter((item) => item.status !== 'inactive' || studio.pinned.includes(item.project.id)).map((item) => item.project));
  const inactive = $derived(ranked.filter((item) => item.status === 'inactive' && !studio.pinned.includes(item.project.id)).map((item) => item.project));

  async function scan() {
    problem = null;
    try {
      candidates = await fetchCandidates();
    } catch (error) {
      problem = error.message;
    }
  }

  async function poll() {
    jobs = await fetchInitJobs().catch(() => jobs);
    if (jobs.some((job) => job.status === 'running')) timer = setTimeout(poll, 1500);
    else {
      timer = null;
      loadProjects();
    }
  }

  async function init(path) {
    problem = null;
    try {
      const job = await startInit(path);
      toast(`Setting up AEL in ${job.name}…`);
      manual = '';
      if (!timer) poll();
      candidates = candidates && candidates.filter((item) => item.path !== job.path);
    } catch (error) {
      problem = error.fix ? `${error.message}. ${error.fix}` : error.message;
    }
  }

  onMount(() => {
    fetchSpecbooks().then((list) => { books = list; }).catch(() => {}).finally(() => { booksLoaded = true; });
    poll();
    const stop = page(root);
    return () => {
      clearTimeout(timer);
      stop && stop();
    };
  });
</script>

<div class="page" bind:this={root}>
  <PageHead title="Projects" mark={4}>
    {#snippet sub()}{studio.projects.length} project{studio.projects.length === 1 ? '' : 's'} watched by Studio. Add another and AEL sets it up in the background.{/snippet}
    {#snippet actions()}<button type="button" class="btn btn--primary" onclick={scan}><Icon name="plus" />Add project</button>{/snippet}
  </PageHead>

  {#if problem}<p class="notice">{problem}</p>{/if}

  {#if candidates || jobs.length}
    <section class="card card--flush list-card" aria-label="Add a project">
      <header class="chead"><div class="chead__text"><h2>Add a project</h2><p>Git repositories found in your development folder that AEL does not watch yet</p></div></header>
      {#each jobs as job (job.id)}
        <div class="lrow">
          <span class="frow__ico" class:is-good={job.status === 'done'} class:is-bad={job.status === 'failed'}><Icon name={job.status === 'running' ? 'refresh' : job.status === 'done' ? 'check' : 'alert'} /></span>
          <span class="cell"><b>{job.name}</b><small>{job.status === 'running' ? 'Running ael init…' : job.status === 'done' ? 'Ready — it now shows in your projects' : `ael init failed (exit ${job.exitCode})`}</small></span>
          <span class="lrow__side"></span><span class="lrow__time"></span>
        </div>
      {/each}
      {#each candidates || [] as item (item.path)}
        <div class="lrow">
          <span class="lrow__ico"><Icon name="folder" /></span>
          <span class="cell"><b>{item.name}</b><small class="mono">{item.path}</small></span>
          <span class="lrow__side">{#if item.initialized}<span class="tag">has AEL files</span>{/if}</span>
          <button type="button" class="btn btn--sm btn--primary" onclick={() => init(item.path)}>Set up</button>
        </div>
      {/each}
      {#if candidates && !candidates.length}<p class="empty">No new repositories under your scan folders.</p>{/if}
      <form class="toolbar pad-form" onsubmit={(event) => { event.preventDefault(); if (manual.trim()) init(manual.trim()); }}>
        <input class="input grow" bind:value={manual} placeholder="Or type a full path, e.g. ~/Development/my-app" aria-label="Project path" />
        <button type="submit" class="btn">Set up</button>
      </form>
    </section>
  {/if}

  {#snippet projectCard(project)}
    {@const runs = runsFor(project.id)}
    {@const health = healthById.get(project.id)}
      <section class="card s-4 xl-6 lg-12 card--col" aria-label={project.name}>
        <header class="chead">
          <div class="chead__text"><h2>{project.name}</h2><p><span class="health is-{HEALTH[health.status].tone}"><i></i>{HEALTH[health.status].label}</span>{health.lastAt ? ` · last Run ${relative(new Date(health.lastAt).toISOString(), studio.now)}` : ''}</p></div>
          <button type="button" class="ibtn ibtn--sm pinbtn" class:is-on={isPinned(project.id)} aria-pressed={isPinned(project.id)} aria-label={isPinned(project.id) ? `Unpin ${project.name}` : `Pin ${project.name}`} data-tip={isPinned(project.id) ? 'Pinned: listed first everywhere' : 'Pin: list it first everywhere'} onclick={() => togglePin(project.id)}><Icon name="pin" size="sm" /></button>
        </header>
        {#if project.run}
          <button type="button" class="frow" onclick={() => openLayer({ type: 'run', projectId: project.id, runId: project.run.runId })}>
            <span class="cell"><b>{project.run.task || 'Untitled Run'}</b><small>{runClock(project.run)}</small></span>
            <StageDots ring={project.run.ring} waiting={Boolean(project.run.waiting)} />
          </button>
        {:else}
          <p class="muted">No active Run.</p>
        {/if}
        <dl class="kv mt-14">
          <dt>Runs recorded</dt><dd>{runs.length}</dd>
          <dt>Delivered</dt><dd>{runs.filter((run) => run.outcome === 'delivered').length}{health.deliveredRate != null ? ` · ${Math.round(health.deliveredRate * 100)}% of the last 30 days` : ''}</dd>
          {#if health.weekly.some(Boolean)}<dt>Runs per week</dt><dd><Spark values={health.weekly} tips={health.weekly.map((n, index) => `${8 - index === 1 ? 'This week' : `${8 - index - 1} weeks ago`}: ${n} Run${n === 1 ? '' : 's'}`)} /></dd>{/if}
          {#if (project.worktreeRuns || []).length}<dt>Worktree Runs</dt><dd>{project.worktreeRuns.length}</dd>{/if}
        </dl>
        <div class="toolbar mt-14 toolbar--tight">
          <button type="button" class="btn btn--sm" onclick={() => go('runs', { project: project.id })}>Run log<Icon name="arrowR" size="sm" /></button>
          <button type="button" class="btn btn--sm" onclick={() => (erdFor = project)}><Icon name="sketch" size="sm" />Database</button>
          <button type="button" class="btn btn--sm" onclick={() => (drawingsFor = project)}><Icon name="file" size="sm" />Drawings</button>
          {#each booksFor(project.id) as book (book.id)}
            <button type="button" class="btn btn--sm btn--fit" title={book.name} onclick={() => go('specbook', { project: project.id, book: book.id })}><Icon name="book" size="sm" /><span class="btn__text">{book.name}</span></button>
          {/each}
        </div>
      </section>
  {/snippet}

  <!-- Health ranks the cards and the run log sizes them: wait for both so cards do not reorder and grow after paint. -->
  {#if !studio.runsLoaded || !booksLoaded}
    <div class="card mt-14"><p class="empty">Reading the run log…</p></div>
  {:else}
  <div class="grid mt-14">
    {#each active as project (project.id)}{@render projectCard(project)}{/each}
  </div>
  {/if}
  {#if studio.runsLoaded && booksLoaded && inactive.length}
    <details class="inactive-group">
      <summary>Inactive · {inactive.length} project{inactive.length === 1 ? '' : 's'} with no Run in 14 days</summary>
      <div class="grid">{#each inactive as project (project.id)}{@render projectCard(project)}{/each}</div>
    </details>
  {/if}
</div>

{#if erdFor}<ErdView projectId={erdFor.id} projectName={erdFor.name} onclose={() => (erdFor = null)} />{/if}
{#if drawingsFor}<DrawingsView projectId={drawingsFor.id} projectName={drawingsFor.name} onclose={() => (drawingsFor = null)} />{/if}
