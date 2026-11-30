<script>
  // GitLab cards as a board. Dragging a card (or Alt+←/→ on a focused card)
  // only asks for a preview of the move; nothing reaches GitLab until the
  // owner confirms what will be sent.
  import { onMount } from 'svelte';
  import { css } from '../css.js';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import Seg from '../components/Seg.svelte';
  import Modal from '../components/Modal.svelte';
  import Select from '../components/Select.svelte';
  import BurnUp from '../components/BurnUp.svelte';
  import { studio, openLayer, loadInbox, loadRuns, toast, pinnedFirst } from '../store.svelte.js';
  import { cardBurnup } from '../../js/charts.js';
  import { page } from '../motion.js';
  import { performCardAction, previewCardAction } from '../../js/api.js';
  import { columnKey, moveTarget, relative, taskBoard, taskFilter, worked } from '../../js/workspace-format.js';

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
  const count = (list, pick) => list.reduce((map, card) => { for (const key of pick(card)) map.set(key, (map.get(key) || 0) + 1); return map; }, new Map());
  const projectOptions = $derived.by(() => {
    const counts = count(cards, (card) => [card.project]);
    const names = new Map(cards.map((card) => [card.project, card.projectName || card.project]));
    const ids = new Map(cards.map((card) => [card.project, card.projectId]));
    const pinnedCount = cards.filter((card) => studio.pinned.includes(card.projectId)).length;
    const rest = pinnedFirst([...counts.entries()].sort((a, b) => b[1] - a[1]), ([id]) => ids.get(id)).map(([id, n]) => ({ id, label: names.get(id), hint: studio.pinned.includes(ids.get(id)) ? `pinned · ${n}` : String(n) }));
    return [{ id: 'all', label: 'All projects', hint: String(cards.length) }, ...(studio.pinned.length ? [{ id: 'pinned', label: 'Pinned projects', hint: String(pinnedCount) }] : []), ...rest];
  });
  // Pinned projects are the default view once something is pinned.
  let chosen = false;
  $effect(() => {
    if (!chosen && studio.pinned.length && project === 'all') project = 'pinned';
  });
  const labelOptions = $derived.by(() => {
    // "Ready to review" and "Ready to Review" are one choice.
    const inScope = cards.filter((card) => project === 'all' || (project === 'pinned' ? studio.pinned.includes(card.projectId) : card.project === project));
    const names = new Map();
    for (const card of inScope) for (const item of card.labels || []) if (!names.has(columnKey(item))) names.set(columnKey(item), item);
    const counts = count(inScope, (card) => [...new Set((card.labels || []).map(columnKey))]);
    return [{ id: 'all', label: 'Any label' }, ...[...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key, n]) => ({ id: names.get(key), label: names.get(key), hint: String(n) }))];
  });
  const shown = $derived(project === 'pinned' ? taskFilter(cards.filter((card) => studio.pinned.includes(card.projectId)), { label, worked: state, query }) : taskFilter(cards, { project, label, worked: state, query }));
  // One project: every column of its board, so a card can be dropped on an
  // empty one. All projects: only columns that hold a card.
  const board = $derived(taskBoard(shown, { keepEmpty: project !== 'all' && project !== 'pinned' }));
  const burn = $derived(cardBurnup(shown, studio.runs, { weeks: 8, now: studio.now }));
  let showBurn = $state(true);

  async function ask(card, column, origin = null) {
    const to = moveTarget(card, column);
    if (!to) return;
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
    const targets = board.filter((column) => column.droppable && (column.key === (board.find((item) => item.items.includes(card)) || {}).key || moveTarget(card, column)));
    const at = targets.findIndex((column) => column.items.includes(card));
    const next = targets[at < 0 ? 0 : at + (event.key === 'ArrowRight' ? 1 : -1)];
    if (next) ask(card, next);
  }

  function drop(event, column) {
    event.preventDefault();
    const card = dragging;
    dragging = null;
    over = null;
    if (card && column.droppable) ask(card, column, { x: event.clientX, y: event.clientY });
  }

  async function refresh() {
    refreshing = true;
    await loadInbox({ refresh: true });
    refreshing = false;
  }

  onMount(() => {
    page(root);
    if (!studio.runsLoaded) loadRuns();
  });
</script>

<div class="page" bind:this={root}>
  <PageHead title="Tasks" mark={2}>
    {#snippet sub()}{shown.length} of {cards.length} cards assigned to you. Drag a card to move it; you see exactly what goes to GitLab first.{/snippet}
    {#snippet actions()}
      <button type="button" class="btn" onclick={refresh} disabled={refreshing}><Icon name="refresh" />{refreshing ? 'Checking…' : 'Check now'}</button>
    {/snippet}
  </PageHead>

  <div class="toolbar">
    <Select label="Project" icon="folder" value={project} options={projectOptions} searchAt={2} onchange={(next) => { chosen = true; project = next; label = 'all'; }} />
    <Select label="Label" icon="flag" value={label} options={labelOptions} searchAt={2} onchange={(next) => (label = next)} />
    <Seg value={state} label="Worked" onchange={(next) => (state = next)} options={[{ id: 'all', label: 'All' }, { id: 'todo', label: 'Not started' }, { id: 'worked', label: 'Worked' }]} />
    <input class="input grow" type="search" placeholder="Search title, #iid, label…" aria-label="Search cards" bind:value={query} />
  </div>

  {#if burn.max}
    <details class="card mt-14 burn" bind:open={showBurn}>
      <summary class="chead"><div class="chead__text"><h2>Cards over 8 weeks</h2><p>Assigned, worked by a Run, delivered · the gap between the lines is work still open · follows the filters above</p></div></summary>
      <BurnUp data={burn} />
    </details>
  {/if}

  {#if board.length}
    <div class="kanban" role="list" aria-label="Board" aria-describedby="kanban-help">
      {#each board as column (column.key || column.name)}
        {@const target = dragging ? moveTarget(dragging, column) : null}
        <section class="kanban__col" class:is-empty={!column.items.length} class:is-over={over === column.key && column.droppable} class:is-locked={dragging && !target && !column.items.includes(dragging)} role="listitem" aria-label={`${column.title || column.name}, ${column.items.length} cards`}
          ondragover={(event) => { if (column.droppable && target) { event.preventDefault(); over = column.key; } }}
          ondragleave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) over = null; }}
          ondrop={(event) => drop(event, column)}>
          <header class="kanban__head"><b>{#if column.color}<i class="kanban__dot" aria-hidden="true" use:css={{ background: column.color }}></i>{/if}{column.title || column.name}</b><span class="kanban__count">{column.items.length}</span></header>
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
                  {#if card.runs.length}<span class="tag" class:is-good={card.runs.some((run) => run.outcome === 'delivered')}>{worked(card.runs)}</span>{/if}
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
