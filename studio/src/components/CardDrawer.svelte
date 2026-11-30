<script>
  import Drawer from './Drawer.svelte';
  import Icon from './Icon.svelte';
  import Seg from './Seg.svelte';
  import { studio, openLayer, toast, loadInbox } from '../store.svelte.js';
  import { performCardAction, previewCardAction } from '../../js/api.js';
  import { outcome, relative, worked } from '../../js/workspace-format.js';

  let { cardKey, onclose } = $props();
  let drawer = $state();
  let action = $state('comment');
  let text = $state('');
  let to = $state('');
  let mr = $state('');
  let preview = $state(null);
  let busy = $state(false);
  let problem = $state(null);

  const card = $derived(studio.inbox.cards.find((item) => item.key === cardKey) || null);
  const runs = $derived(studio.runs.filter((run) => run.card && run.card.key === cardKey));
  const labels = $derived([...new Set(studio.inbox.cards.flatMap((item) => item.labels || []))].sort());
  const ACTIONS = [
    { id: 'comment', label: 'Comment' },
    { id: 'move', label: 'Move' },
    { id: 'assign', label: 'Assign me' },
    { id: 'link', label: 'Link MR' }
  ];

  $effect(() => {
    void action;
    preview = null;
    problem = null;
  });

  async function makePreview() {
    problem = null;
    try {
      preview = await previewCardAction({ key: cardKey, action, text, to, mr });
    } catch (error) {
      problem = error.fix ? `${error.message}. ${error.fix}` : error.message;
    }
  }

  async function send() {
    busy = true;
    try {
      const result = await performCardAction(preview.confirm);
      toast(`${result.summary} — sent to GitLab`);
      preview = null;
      text = '';
      await loadInbox({ refresh: true });
    } catch (error) {
      problem = error.fix ? `${error.message}. ${error.fix}` : error.message;
    } finally {
      busy = false;
    }
  }
</script>

<Drawer bind:this={drawer} title={card ? card.title : cardKey} sub={card ? `#${card.iid} · ${card.projectName || card.project}` : 'Card'} {onclose}>
  {#if card}
    <div class="hero-strip">
      <span class="hero-strip__chip"><Icon name="card" size="sm" />{(card.lane || card.column || 'Open').split('::').pop()}</span>
      <small>{worked(runs)}</small>
      <span class="hero-strip__time">{runs.length}×</span>
    </div>
    <dl class="facts mt-14">
      <div class="fact"><dt>Labels</dt><dd>{#each card.labels as label (label)}<span class="tag">{label}</span> {:else}None{/each}</dd></div>
      <div class="fact"><dt>Last change</dt><dd>{relative(card.updatedAt, studio.now)}</dd></div>
      {#if card.milestone}<div class="fact"><dt>Milestone</dt><dd>{card.milestone}</dd></div>{/if}
      {#if card.dueDate}<div class="fact"><dt>Due</dt><dd>{card.dueDate}</dd></div>{/if}
    </dl>
    {#if card.webUrl}<p class="mt-14"><a class="linkbtn" href={card.webUrl} target="_blank" rel="noopener noreferrer">Open in GitLab</a></p>{/if}

    {#if card.specs && card.specs.length}
      <span class="section-label">Specs for this card</span>
      <div class="flist flush">
        {#each card.specs as spec (spec.specbook + spec.path)}
          <a class="frow" href="#/specbook?book={encodeURIComponent(spec.specbook)}&doc={encodeURIComponent(spec.path)}" onclick={() => drawer.close()}>
            <span class="frow__ico is-quiet"><Icon name="book" /></span>
            <span class="cell"><b>{spec.title}</b><small class="mono">{spec.path}</small></span>
            <span class="frow__end">{spec.kind}</span>
          </a>
        {/each}
      </div>
    {/if}

    <span class="section-label">Runs on this card</span>
    {#if runs.length}
      <div class="flist flush">
        {#each runs as run (run.projectId + run.runId)}
          {@const result = outcome(run)}
          <button type="button" class="frow" onclick={() => openLayer({ type: 'run', projectId: run.projectId, runId: run.runId })}>
            <span class="frow__ico is-{result.tone}"><Icon name={result.icon} /></span>
            <span class="cell"><b>{run.title}</b><small>{relative(run.startedAt, studio.now)}{run.card.source === 'inferred' ? ' · matched, not linked' : ''}</small></span>
            <span class="frow__end">{result.label}</span>
          </button>
        {/each}
      </div>
    {:else}
      <p class="muted">No Run has worked on this card yet. Start one in your agent host with <span class="mono">ael run --issue {card.iid} "…"</span>.</p>
    {/if}

    <span class="section-label">Update in GitLab</span>
    <Seg value={action} options={ACTIONS} label="Card action" onchange={(next) => (action = next)} />
    {#if action === 'comment'}
      <div class="field"><label for="card-comment">Comment</label><textarea id="card-comment" class="textarea" bind:value={text} maxlength="4000" placeholder="Write a note for the card"></textarea></div>
    {:else if action === 'move'}
      <div class="field"><label for="card-move">Move to column (board label)</label><input id="card-move" class="input" list="card-labels" bind:value={to} placeholder="e.g. Ready to review" /><datalist id="card-labels">{#each labels as label (label)}<option value={label}></option>{/each}</datalist></div>
    {:else if action === 'link'}
      <div class="field"><label for="card-mr">Merge request number</label><input id="card-mr" class="input" inputmode="numeric" bind:value={mr} placeholder="268" /></div>
    {:else}
      <p class="muted mt-14">Adds you to the assignees and keeps everyone already there.</p>
    {/if}
    {#if problem}<p class="notice mt-14">{problem}</p>{/if}
    {#if preview}
      <div class="preview" role="status"><b>{preview.summary}</b><pre>{preview.sends}</pre></div>
    {/if}
  {:else}
    <p class="empty"><b>This card is no longer in your inbox.</b>It may have been closed or reassigned.</p>
  {/if}

  {#snippet foot()}
    {#if preview}
      <button type="button" class="btn btn--ghost" onclick={() => (preview = null)}>Edit</button>
      <button type="button" class="btn btn--primary" disabled={busy} onclick={send}><Icon name="check" />{busy ? 'Sending…' : 'Confirm and send'}</button>
    {:else}
      <button type="button" class="btn" onclick={() => drawer.close()}>Close</button>
      {#if card}<button type="button" class="btn btn--primary" onclick={makePreview}><Icon name="eye" />Preview</button>{/if}
    {/if}
  {/snippet}
</Drawer>
