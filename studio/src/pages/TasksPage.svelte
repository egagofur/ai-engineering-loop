<script>
  // GitLab cards as a board. Dragging a card (or Alt+←/→ on a focused card)
  // only asks for a preview of the move; nothing reaches GitLab until the
  // owner confirms what will be sent.
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import Seg from '../components/Seg.svelte';
  import Modal from '../components/Modal.svelte';
  import { studio, openLayer, loadInbox, toast } from '../store.svelte.js';
  import { page } from '../motion.js';
  import { performCardAction, previewCardAction } from '../../js/api.js';
  import { canMove, relative, taskBoard, taskFilter, worked } from '../../js/workspace-format.js';

  let root = $state();
  let project = $state('all');
  let label = $state('all');
  let state = $state('all');
  let query = $state('');
  let dragging = $state(null);
  let over = $state(null);
  let pending = $state(null);
  let busy = $state(false);
  let refreshing = $state(false);

  const cards = $derived(studio.inbox.cards.filter((card) => card.watched !== false));
  const projects = $derived([...new Map(cards.map((card) => [card.project, card.projectName || card.project])).entries()]);
  const labels = $derived([...new Set(cards.flatMap((card) => card.labels || []))].sort());
  const shown = $derived(taskFilter(cards, { project, label, worked: state, query }));
  const board = $derived(taskBoard(shown));

  async function ask(card, to, origin = null) {
    if (!canMove(card, to)) return;
    pending = { card, to, origin, preview: null, problem: null };
    try {
      pending.preview = await previewCardAction({ key: card.key, action: 'move', to });
    } catch (error) {
      if (pending) pending.problem = error.fix ? `${error.message}. ${error.fix}` : error.message;
    }
  }

  async function send() {
    if (!pending || !pending.preview || busy) return;
    busy = true;
    try {
      const result = await performCardAction(pending.preview.confirm);
      toast(`${result.summary} — sent to GitLab`);
      pending = null;
      await loadInbox({ refresh: true });
    } catch (error) {
      pending.problem = error.fix ? `${error.message}. ${error.fix}` : error.message;
    } finally {
      busy = false;
    }
  }

  function key(event, card) {
    if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const names = board.filter((column) => column.droppable).map((column) => column.name);
    const at = names.indexOf(card.column);
    const next = names[at < 0 ? 0 : at + (event.key === 'ArrowRight' ? 1 : -1)];
    if (next) ask(card, next);
  }

  function drop(event, column) {
    event.preventDefault();
    const card = dragging;
    dragging = null;
    over = null;
    if (card && column.droppable) ask(card, column.name, { x: event.clientX, y: event.clientY });
  }

  async function refresh() {
    refreshing = true;
    await loadInbox({ refresh: true });
    refreshing = false;
  }

  onMount(() => page(root));
</script>

<div class="page" bind:this={root}>
  <PageHead title="Tasks" mark={2}>
    {#snippet sub()}{shown.length} of {cards.length} cards assigned to you. Drag a card to move it; you see exactly what goes to GitLab first.{/snippet}
    {#snippet actions()}
      <button type="button" class="btn" onclick={refresh} disabled={refreshing}><Icon name="refresh" />{refreshing ? 'Checking…' : 'Check now'}</button>
    {/snippet}
  </PageHead>

  <div class="toolbar">
    <label class="selectwrap"><span class="sr-only">Project</span><select class="input input--select" bind:value={project}><option value="all">All projects</option>{#each projects as [id, name] (id)}<option value={id}>{name}</option>{/each}</select></label>
    <label class="selectwrap"><span class="sr-only">Label</span><select class="input input--select" bind:value={label}><option value="all">Any label</option>{#each labels as item (item)}<option value={item}>{item}</option>{/each}</select></label>
    <Seg value={state} label="Worked" onchange={(next) => (state = next)} options={[{ id: 'all', label: 'All' }, { id: 'todo', label: 'Not started' }, { id: 'worked', label: 'Worked' }]} />
    <input class="input grow" type="search" placeholder="Search title, #iid, label…" aria-label="Search cards" bind:value={query} />
  </div>

  {#if board.length}
    <div class="kanban" role="list" aria-label="Board" aria-describedby="kanban-help">
      {#each board as column (column.name)}
        <section class="kanban__col" class:is-over={over === column.name && column.droppable} class:is-locked={dragging && !canMove(dragging, column.name) && dragging.column !== column.name} role="listitem" aria-label={`${column.name}, ${column.items.length} cards`}
          ondragover={(event) => { if (dragging && column.droppable && canMove(dragging, column.name)) { event.preventDefault(); over = column.name; } }}
          ondragleave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) over = null; }}
          ondrop={(event) => drop(event, column)}>
          <header class="kanban__head"><b>{column.name}</b><span class="kanban__count">{column.items.length}</span></header>
          <div class="kanban__list">
            {#each column.items as card (card.key)}
              <button type="button" class="kcard" class:is-dragging={dragging && dragging.key === card.key} draggable="true"
                ondragstart={(event) => { dragging = card; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', card.key); }}
                ondragend={() => { dragging = null; over = null; }}
                onkeydown={(event) => key(event, card)}
                onclick={() => openLayer({ type: 'card', key: card.key })}>
                <span class="kcard__top"><span class="mono">#{card.iid}</span><span>{card.projectName || card.project}</span></span>
                <b class="kcard__title">{card.title}</b>
                <span class="kcard__foot">
                  {#each (card.labels || []).filter((item) => item !== card.column).slice(0, 2) as item (item)}<span class="tag">{item}</span>{/each}
                  <span class="tag" class:is-brand={!card.runs.length} class:is-good={card.runs.some((run) => run.outcome === 'delivered')}>{worked(card.runs)}</span>
                  <small class="muted kcard__when">{relative(card.updatedAt, studio.now)}</small>
                </span>
              </button>
            {:else}
              <p class="kanban__empty">{column.droppable ? 'Drop a card here' : 'Nothing here'}</p>
            {/each}
          </div>
        </section>
      {/each}
    </div>
    <p id="kanban-help" class="muted kanban__help">Keyboard: focus a card, then Alt+← or Alt+→ to move it one column.</p>
  {:else}
    <div class="card"><p class="empty"><b>{studio.inboxLoaded ? (cards.length ? 'No card matches these filters.' : 'No open card is assigned to you.') : 'Checking GitLab…'}</b>Cards come from the issues assigned to you in every registered project with a GitLab remote.</p></div>
  {/if}
</div>

{#if pending}
  <Modal title="Move this card?" sub={`${pending.card.title} · #${pending.card.iid}`} origin={pending.origin} onclose={() => (pending = null)}>
    {#if pending.preview}
      <div class="preview" role="status"><b>{pending.preview.summary}</b><pre>{pending.preview.sends}</pre></div>
      <p class="muted">Only these labels change. The description, assignees and state stay as they are.</p>
    {:else if !pending.problem}
      <p class="muted">Preparing the preview…</p>
    {/if}
    {#if pending.problem}<p class="notice">{pending.problem}</p>{/if}
    {#snippet foot()}
      <button type="button" class="btn" onclick={() => (pending = null)}>Keep it</button>
      <button type="button" class="btn btn--primary" disabled={!pending.preview || busy} onclick={send}><Icon name="check" />{busy ? 'Sending…' : 'Send to GitLab'}</button>
    {/snippet}
  </Modal>
{/if}
