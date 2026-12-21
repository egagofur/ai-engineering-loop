<script>
  import RunChanges from './RunChanges.svelte';
  import { onMount } from 'svelte';
  import Drawer from './Drawer.svelte';
  import Icon from './Icon.svelte';
  import Seg from './Seg.svelte';
  import StageDots from './StageDots.svelte';
  import { studio, openLayer, closeLayer } from '../store.svelte.js';
  import { go } from '../router.svelte.js';
  import { css } from '../css.js';
  import { diagramUrl, fetchDetail } from '../../js/api.js';
  import { renderMarkdown } from '../../js/markdown.js';
  import { SKETCH_VIEWS, recommendedView, sketchOptions } from '../../js/detail.js';
  import { duration, fullTime, outcome, relative, runSentence, stageShares } from '../../js/workspace-format.js';

  let { projectId, runId, onclose, onfreeze, oncancel = () => {} } = $props();
  let drawer = $state();
  let detail = $state(null);
  let error = $state(null);
  let advanced = $state(false);
  let goalOpen = $state(false);
  let view = $state(null);

  const record = $derived(studio.runs.find((run) => run.runId === runId) || null);
  const summary = $derived(detail ? detail.summary : null);
  const result = $derived(outcome(record || { outcome: 'in_progress' }));
  const shares = $derived(record ? stageShares(record) : []);
  const waiting = $derived(summary && summary.waiting);
  const options = $derived(sketchOptions(detail));
  const title = $derived((record && record.title) || (summary && summary.task) || runId);
  const WAIT_KIND = { freeze: 'Freeze', question: 'Question', approval: 'Delivery approval' };

  onMount(async () => {
    try {
      detail = await fetchDetail(projectId, runId);
      view = recommendedView(detail);
    } catch (failure) {
      error = failure.message;
    }
  });
</script>

<Drawer bind:this={drawer} {title} sub={record ? `${record.projectName} · started ${relative(record.startedAt, studio.now)}` : 'Run'} {onclose}>
  <div class="hero-strip">
    <span class="hero-strip__chip"><Icon name={waiting ? 'bolt' : result.icon} size="sm" />{waiting ? `Waiting for your ${WAIT_KIND[waiting.kind] || 'answer'}` : result.label}</span>
    {#if summary}<StageDots ring={summary.ring} waiting={Boolean(waiting)} />{/if}
    <span class="hero-strip__time">{record && record.durationMs != null ? duration(record.durationMs) : summary ? duration(summary.elapsedMs) : '—'}</span>
  </div>

  {#if record}<p class="mt-14">{runSentence(record)}</p>{/if}
  {#if error}<p class="notice mt-14">Could not load this Run: {error}</p>{/if}

  <span class="section-label">When</span>
  <dl class="facts">
    <div class="fact"><dt>Started</dt><dd>{record ? fullTime(record.startedAt) : '—'}</dd></div>
    <div class="fact"><dt>Finished</dt><dd>{record && record.endedAt ? fullTime(record.endedAt) : 'Still going'}</dd></div>
  </dl>

  {#if record && record.durationMs !== 0}
    <span class="section-label">Time per stage</span>
    <div class="strip" aria-hidden="true">{#each shares as item (item.stage)}<i use:css={{ flex: `${item.share} 0 0` }} data-tip={`${item.name} · ${duration(item.ms)} · ${Math.round(item.share * 100)}%`}></i>{/each}</div>
    <dl class="kv mt-14">
      {#each shares as item (item.stage)}<dt>{item.name}</dt><dd>{duration(item.ms)}</dd>{/each}
      {#each record.waits.items as wait, index (index)}<dt>Waited for {WAIT_KIND[wait.kind] || wait.kind}</dt><dd>{wait.ms == null ? 'still waiting' : duration(wait.ms)}</dd>{/each}
    </dl>
  {/if}

  <span class="section-label">Work</span>
  <dl class="facts">
    <div class="fact"><dt>Card</dt><dd>{#if record && record.card}<button type="button" class="linkbtn" onclick={() => openLayer({ type: 'card', key: record.card.key })}>#{record.card.iid}</button>{#if record.card.source === 'inferred'} <span class="tag is-quiet" title={`Matched from the ${record.card.from}`}>inferred</span>{/if}{:else}Not linked{/if}</dd></div>
    <div class="fact"><dt>Merge request</dt><dd>{#if record && record.mr}<a class="linkbtn" href={record.mr.url} target="_blank" rel="noopener noreferrer">!{record.mr.iid || 'open'}</a>{:else}None yet{/if}</dd></div>
    <div class="fact"><dt>Judge</dt><dd>{(record && record.verdict) || 'Not judged yet'}</dd></div>
    <div class="fact"><dt>Findings</dt><dd>{#if record && record.findings}{record.findings.total} found{#if record.findings.blocking} · <span class="tag is-bad">{record.findings.blocking} blocking</span>{/if}{:else}No review yet{/if}</dd></div>
    <div class="fact"><dt>Formal proof</dt><dd>{#if detail && detail.formal}{detail.formal.complete} of {detail.formal.targets.length} complete{#if !detail.formal.bound} · <span class="tag is-bad">older diff</span>{/if}{:else}Not used{/if}</dd></div>
  </dl>
  {#if detail && detail.formal && detail.formal.targets.length}
    <dl class="kv mt-14">
      {#each detail.formal.targets as target (target.model)}<dt class="mono">{target.model}</dt><dd>{target.engine} · {target.status === 'complete' ? 'complete' : target.status}{#if target.problems.length} · <span class="tag is-bad">{target.problems.join(', ')}</span>{/if}</dd>{/each}
    </dl>
  {/if}

  <RunChanges {projectId} {runId} />

  {#if detail && detail.goalMarkdown}
    <div class="advanced">
      <button type="button" aria-expanded={goalOpen ? 'true' : 'false'} onclick={() => (goalOpen = !goalOpen)}><Icon name={goalOpen ? 'chevD' : 'chevR'} size="sm" />Goal</button>
      {#if goalOpen}<div class="prose mt-14">{@html renderMarkdown(detail.goalMarkdown)}</div>{/if}
    </div>
  {/if}

  {#if options.length && waiting && waiting.kind === 'freeze'}
    <span class="section-label">Order sketch</span>
    <Seg value={view} options={options.map((option) => ({ id: option.view, label: SKETCH_VIEWS[option.view] }))} label="Sketch view" onchange={(next) => (view = next)} />
    {#key view}<iframe class="sketch-frame mt-14" title="{SKETCH_VIEWS[view]} sketch of the Goal" sandbox="" referrerpolicy="no-referrer" src={diagramUrl(projectId, runId, view, detail.goalHash)}></iframe>{/key}
  {/if}

  <div class="advanced">
    <button type="button" aria-expanded={advanced ? 'true' : 'false'} onclick={() => (advanced = !advanced)}><Icon name={advanced ? 'chevD' : 'chevR'} size="sm" />Show advanced</button>
    {#if advanced}
      <dl class="kv mt-14">
        <dt>Run id</dt><dd class="mono">{runId}</dd>
        <dt>State</dt><dd class="mono">{(record && record.state) || (summary && summary.state)}</dd>
        <dt>Tier</dt><dd>{(record && record.tier) || (summary && summary.tier) || '—'}</dd>
        <dt>Iterations</dt><dd>{record ? record.iterations : summary ? summary.iteration : '—'}</dd>
        <dt>Branch</dt><dd class="mono">{(record && record.branch) || (detail && detail.pr && detail.pr.branch) || '—'}</dd>
        <dt>Agent host</dt><dd>{record && record.host ? [record.host.id, record.host.model].filter(Boolean).join(' · ') : 'Not recorded'}</dd>
        <dt>Receipt</dt><dd>{detail ? (detail.receipt === 'written' ? 'Written' : 'Not yet') : '—'}</dd>
        {#if record && record.card}<dt>Card source</dt><dd>{record.card.source === 'explicit' ? 'ael run --issue' : `inferred from the ${record.card.from}`}</dd>{/if}
        {#if detail && detail.unconfirmed && detail.unconfirmed.length}<dt>Unconfirmed</dt><dd>{detail.unconfirmed.join(' · ')}</dd>{/if}
      </dl>
    {/if}
  </div>

  {#snippet foot()}
    {#if waiting && waiting.kind === 'freeze'}
      <button type="button" class="btn btn--primary" onclick={(event) => onfreeze({ projectId, runId, goalHash: waiting.goalHash, origin: { x: event.clientX, y: event.clientY } })}><Icon name="freeze" />{studio.me.actorValid ? `Freeze as ${studio.me.actor}` : 'Freeze…'}</button>
    {:else if waiting}
      <span class="muted">Answer this in your agent host.</span>
    {/if}
    {#if waiting || !record || record.outcome === 'in_progress'}
      <button type="button" class="btn btn--ghost" onclick={(event) => oncancel({ projectId, runId, title, origin: { x: event.clientX, y: event.clientY } })}><Icon name="stop" />Cancel Run</button>
    {/if}
    <button type="button" class="btn" onclick={() => { closeLayer(); go('run', { project: projectId, id: runId }); }}><Icon name="arrowR" />Open page</button>
    <button type="button" class="btn" onclick={() => drawer.close()}>Close</button>
  {/snippet}
</Drawer>
