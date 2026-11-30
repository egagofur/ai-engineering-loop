<script>
  // Database diagram from the project's .dbml files.
  import { onMount } from 'svelte';
  import Drawer from './Drawer.svelte';
  import Icon from './Icon.svelte';
  import Select from './Select.svelte';
  import Seg from './Seg.svelte';
  import { css } from '../css.js';
  import { panzoom } from '../panzoom.js';
  import { tick } from 'svelte';
  import { fetchErd } from '../../js/api.js';
  import { erdLayout } from '../../js/workspace-format.js';

  let { projectId, projectName, onclose } = $props();
  let data = $state(null);
  let problem = $state(null);
  let focus = $state(null);
  let only = $state(false);
  let pz = null;
  let zoom = $state(1);
  // Tables the user dragged, kept per project and schema file.
  let positions = $state({});
  let dragging = $state(null);
  let swallowClick = false;
  const storeKey = () => `ael:erd:${projectId}:${(data && data.file) || ''}`;
  function readPositions() {
    try {
      positions = JSON.parse(localStorage.getItem(storeKey()) || '{}') || {};
    } catch {
      positions = {};
    }
  }
  function savePositions() {
    try {
      if (Object.keys(positions).length) localStorage.setItem(storeKey(), JSON.stringify(positions));
      else localStorage.removeItem(storeKey());
    } catch {}
  }
  // Fit when what is shown changes (a file, a filter), never while dragging.
  $effect(() => {
    const next = shown;
    void data;
    if (!next || !next.tables.length) return;
    tick().then(() => {
      const box = layout;
      if (pz && box) pz.fit(box.width, box.height);
    });
  });

  function tidy() {
    positions = {};
    savePositions();
    tick().then(() => pz && layout && pz.fit(layout.width, layout.height));
  }

  // Drag a table: the panzoom canvas would pan on the same pointer, so the
  // table keeps the pointer to itself. A move under 4 px is still a click.
  function grab(event, table) {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.stopPropagation();
    dragging = { name: table.name, x0: table.x, y0: table.y, px: event.clientX, py: event.clientY, moved: false, frame: 0 };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  function move(event) {
    const drag = dragging;
    if (!drag) return;
    const k = (pz && pz.view.k) || 1;
    const dx = (event.clientX - drag.px) / k;
    const dy = (event.clientY - drag.py) / k;
    if (!drag.moved && Math.hypot(dx * k, dy * k) < 4) return;
    drag.moved = true;
    drag.at = { x: Math.max(0, Math.round(drag.x0 + dx)), y: Math.max(0, Math.round(drag.y0 + dy)) };
    // At most one layout per frame, however fast the pointer reports.
    if (drag.frame) return;
    drag.frame = requestAnimationFrame(() => {
      drag.frame = 0;
      if (dragging === drag) positions = { ...positions, [drag.name]: drag.at };
    });
  }
  function drop() {
    const drag = dragging;
    dragging = null;
    if (!drag || !drag.moved) return;
    cancelAnimationFrame(drag.frame);
    positions = { ...positions, [drag.name]: drag.at };
    savePositions();
    // The click that ends a drag must not toggle the highlight; it fires in
    // this same task, so the flag is cleared right after.
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 0);
  }
  function nudge(event, table) {
    if (!event.altKey) return;
    const keys = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] };
    const step = keys[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    positions = { ...positions, [table.name]: { x: Math.max(0, table.x + step[0]), y: Math.max(0, table.y + step[1]) } };
    savePositions();
  }
  // With a table chosen, "Connected" draws only it and its neighbours.
  const shown = $derived.by(() => {
    if (!data || !data.schema) return null;
    if (!only || !focus || !near) return data.schema;
    return { tables: data.schema.tables.filter((table) => near.has(table.name)), refs: data.schema.refs.filter((ref) => near.has(ref.from.table) && near.has(ref.to.table)) };
  });
  const layout = $derived(shown ? erdLayout(shown, { positions }) : null);
  const tableOptions = $derived(data && data.schema ? [{ id: '', label: 'All tables' }, ...data.schema.tables.map((table) => ({ id: table.name, label: table.name, hint: `${table.columns.length}` }))] : []);
  const near = $derived.by(() => {
    if (!focus || !data || !data.schema) return null;
    const set = new Set([focus]);
    for (const ref of data.schema.refs) {
      if (ref.from.table === focus) set.add(ref.to.table);
      if (ref.to.table === focus) set.add(ref.from.table);
    }
    return set;
  });

  function load(file = null) {
    fetchErd(projectId, file).then((next) => { data = next; focus = null; readPositions(); }).catch((error) => { problem = error.message; });
  }

  onMount(() => load());
</script>

<Drawer title="Database" sub={data && data.file ? `${projectName} · ${data.file}` : projectName} wide {onclose}>
  {#if problem}<p class="notice">{problem}</p>{/if}
  {#if data && data.schema}
    <div class="toolbar">
      {#if data.files.length > 1}<Select label="Schema file" icon="file" value={data.file} options={data.files.map((file) => ({ id: file, label: file }))} onchange={(next) => load(next)} />{/if}
      <Select label="Table" icon="search" value={focus || ''} placeholder="Find a table" options={tableOptions} searchAt={2} onchange={(next) => { focus = next || null; only = Boolean(next) && data.schema.tables.length > 12; }} />
      {#if focus}<Seg value={only ? 'near' : 'all'} label="Show" onchange={(next) => (only = next === 'near')} options={[{ id: 'all', label: 'All tables' }, { id: 'near', label: 'Connected only' }]} />{/if}
    </div>
  {/if}
  {#if layout && layout.tables.length}
    <p class="muted erd__hint">{data.schema.tables.length} tables · {data.schema.refs.length} references{only ? ` · showing ${layout.tables.length} connected to ${focus}` : ''}. * means not null. Click a table to highlight what it connects to.</p>
    <div class="erd__tools" role="toolbar" aria-label="Zoom">
      <button type="button" class="ibtn ibtn--sm" aria-label="Zoom out" onclick={() => pz && pz.zoomBy(1 / 1.25)}><Icon name="minus" size="sm" /></button>
      <span class="erd__zoom">{Math.round(zoom * 100)}%</span>
      <button type="button" class="ibtn ibtn--sm" aria-label="Zoom in" onclick={() => pz && pz.zoomBy(1.25)}><Icon name="plus" size="sm" /></button>
      <button type="button" class="btn btn--sm" onclick={() => pz && pz.fit(layout.width, layout.height)}>Fit</button>
      <button type="button" class="btn btn--sm" onclick={tidy} disabled={!Object.keys(positions).length} data-tip="Put every table back in the tidy layout">Tidy</button>
      <span class="muted erd__help">Drag a table to move it · drag the background to pan · pinch or ⌘/Ctrl + scroll to zoom</span>
    </div>
    <!-- The canvas takes focus so arrow keys, + / - and 0 work (panzoom.js). -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="erd" role="application" aria-roledescription="canvas" aria-label="Tables and references. Arrow keys move, plus and minus zoom, 0 fits." tabindex="0" use:panzoom={{ onready: (api) => { pz = api; }, onchange: (view) => { zoom = view.k; } }}>
      <div class="erd__canvas" use:css={{ width: `${layout.width}px`, height: `${layout.height}px` }}>
        <svg class="erd__edges" width={layout.width} height={layout.height} aria-hidden="true">
          {#each layout.edges as edge (edge.id)}<path d={edge.d} class:is-on={near && near.has(edge.from.table) && near.has(edge.to.table) && (edge.from.table === focus || edge.to.table === focus)} class:is-dim={near && !(edge.from.table === focus || edge.to.table === focus)} />{/each}
        </svg>
        {#each layout.tables as table (table.name)}
          <button type="button" class="erd__table" class:is-focus={focus === table.name} class:is-dim={near && !near.has(table.name)} class:is-dragging={dragging && dragging.moved && dragging.name === table.name} aria-pressed={focus === table.name}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight" data-pan-ignore
            onpointerdown={(event) => grab(event, table)} onpointermove={move} onpointerup={drop} onpointercancel={drop} onkeydown={(event) => nudge(event, table)}
            use:css={{ left: `${table.x}px`, top: `${table.y}px`, width: `${table.width}px`, height: `${table.height}px` }}
            onclick={() => { if (swallowClick) { swallowClick = false; return; } focus = focus === table.name ? null : table.name; if (!focus) only = false; }}>
            <span class="erd__head"><Icon name="file" size="sm" />{table.name}</span>
            {#each table.columns as column (column.name)}
              <span class="erd__col" title={[column.pk && 'primary key', column.fk && 'foreign key', column.notNull && 'not null', column.unique && 'unique'].filter(Boolean).join(', ') || null}><span class="erd__key">{column.pk ? 'PK' : column.fk ? 'FK' : ''}</span><b>{column.name}{column.notNull ? '*' : ''}</b><small>{column.type}</small></span>
            {/each}
          </button>
        {/each}
      </div>
    </div>
  {:else if data}
    <div class="empty"><b>No database schema found.</b>Studio draws the diagram from <span class="mono">.dbml</span> files in this project (up to four folders deep). Export one from your database tool or ORM, for example <span class="mono">db/schema.dbml</span>.</div>
  {:else if !problem}
    <p class="empty">Reading the schema…</p>
  {/if}
</Drawer>
