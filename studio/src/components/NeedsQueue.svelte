<script>
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import { studio, openLayer, readInbox } from '../store.svelte.js';
  import { go } from '../router.svelte.js';
  import { relative } from '../../js/workspace-format.js';

  // The Inbox queue (studio/DESIGN.md §4.18): what needs you, one item at a
  // time, each with one main action. J and K move, Y does the main action,
  // N marks a card read. A Run's wait cannot be dismissed; it ends when you
  // answer it (Freeze here, the rest in your agent host).
  let { items = [], onfreeze } = $props();
  let index = $state(0);
  const current = $derived(items[Math.min(index, Math.max(0, items.length - 1))] || null);
  const oldest = $derived(items.reduce((min, item) => Math.min(min, Date.parse(item.at) || Infinity), Infinity));
  const age = (at) => relative(at, studio.now).replace(/ ago$/, '');

  const WAIT = {
    freeze: { label: 'Goal waits for Freeze', body: 'The agent drafted the Goal and waits for you to freeze it before it builds.', action: 'Freeze', icon: 'freeze' },
    question: { label: 'The agent asks you', body: 'The agent asked a question in your agent host. Answer it there; open the Run to see where it stands.', action: 'Open Run', icon: 'comment' },
    approval: { label: 'Delivery waits for approval', body: 'The Judge passed this Run. Approve delivery in your agent host; open the Run to read the findings and the receipt first.', action: 'Open Run', icon: 'merge' }
  };
  const meta = (item) => (item.kind === 'wait' ? WAIT[item.wait] || WAIT.question : { label: item.event === 'new' ? 'New card' : 'Card moved', body: item.event === 'new' ? `Assigned to you${item.column ? ` in ${item.column}` : ''}.` : `Moved ${item.from ? `from ${item.from} ` : ''}to ${item.column || 'no column'}.`, action: 'Open card', icon: 'card' });

  function move(step) {
    if (!items.length) return;
    index = (Math.min(index, items.length - 1) + step + items.length) % items.length;
  }

  function primary(item, event) {
    if (!item) return;
    if (item.kind === 'wait' && item.wait === 'freeze') onfreeze({ projectId: item.projectId, runId: item.runId, goalHash: item.goalHash, origin: event ? { x: event.clientX, y: event.clientY } : null });
    else if (item.kind === 'wait') go('run', { project: item.projectId, id: item.runId });
    else {
      readInbox(item.ids);
      openLayer({ type: 'card', key: item.cardKey });
    }
  }

  function dismiss(item) {
    if (item && item.kind === 'card') readInbox(item.ids);
  }

  onMount(() => {
    const keys = (event) => {
      const typing = event.target.closest && event.target.closest('input, textarea, select, [contenteditable="true"]');
      if (typing || event.metaKey || event.ctrlKey || event.altKey || studio.layer || studio.finder) return;
      const key = event.key.toLowerCase();
      if (key === 'j') move(1);
      else if (key === 'k') move(-1);
      else if (key === 'y') primary(current);
      else if (key === 'n') dismiss(current);
      else return;
      event.preventDefault();
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  });
</script>

<section class="card queue" aria-labelledby="queue-h">
  <header class="chead">
    <div class="chead__text"><h2 id="queue-h">Needs you</h2></div>
    <span class="muted">{items.length ? `${items.length} need${items.length === 1 ? 's' : ''} you · oldest ${age(new Date(oldest).toISOString())}` : 'All clear'}</span>
  </header>
  {#if current}
    {@const info = meta(current)}
    <div class="queue__chips" role="tablist" aria-label="Items">
      {#each items as item, position (item.key)}
        <button type="button" role="tab" class="qchip" class:is-wait={item.kind === 'wait'} aria-selected={item === current} onclick={() => (index = position)}>{age(item.at)}{#if item === current}<span>{meta(item).label}</span>{/if}</button>
      {/each}
    </div>
    <article class="qitem" aria-live="polite">
      <header class="qitem__head">
        <span class="qitem__ico" class:is-wait={current.kind === 'wait'}><Icon name={info.icon} /></span>
        <span class="cell"><small>{info.label} · {current.project}</small><b>{current.title}</b></span>
        <span class="muted">{age(current.at)}</span>
      </header>
      <p class="qitem__body">{info.body}</p>
      <footer class="qitem__meta">
        <span class="mono">{current.kind === 'wait' ? current.runId : current.cardKey}</span>
        {#if current.kind === 'wait'}<button type="button" class="linkbtn" onclick={() => go('run', { project: current.projectId, id: current.runId })}>Open Run<Icon name="chevR" size="sm" /></button>{/if}
      </footer>
    </article>
    <footer class="queue__foot">
      <button type="button" class="btn btn--ghost" onclick={() => move(1)}>Later<span class="kbd">J</span></button>
      <span class="grow"></span>
      {#if current.kind === 'card'}<button type="button" class="btn" onclick={() => dismiss(current)}>Mark read<span class="kbd">N</span></button>{/if}
      <button type="button" class="btn btn--primary" onclick={(event) => primary(current, event)}><Icon name={info.icon} />{current.kind === 'wait' && current.wait === 'freeze' && studio.me.actorValid ? `Freeze as ${studio.me.actor}` : info.action}<span class="kbd">Y</span></button>
    </footer>
  {:else}
    <p class="empty"><b>Nothing needs you.</b>Freezes, questions, delivery approvals and new cards land here, one at a time.</p>
  {/if}
</section>
