<script>
  // Database diagram from the project's .dbml files.
  import { onMount } from 'svelte';
  import Drawer from './Drawer.svelte';
  import Icon from './Icon.svelte';
  import Select from './Select.svelte';
  import { css } from '../css.js';
  import { fetchErd } from '../../js/api.js';
  import { erdLayout } from '../../js/workspace-format.js';

  let { projectId, projectName, onclose } = $props();
  let data = $state(null);
  let problem = $state(null);
  let focus = $state(null);
  const layout = $derived(data && data.schema ? erdLayout(data.schema) : null);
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
    fetchErd(projectId, file).then((next) => { data = next; focus = null; }).catch((error) => { problem = error.message; });
  }

  onMount(() => load());
</script>

<Drawer title="Database" sub={data && data.file ? `${projectName} · ${data.file}` : projectName} wide {onclose}>
  {#if problem}<p class="notice">{problem}</p>{/if}
  {#if data && data.files.length > 1}
    <div class="toolbar"><Select label="Schema file" icon="file" value={data.file} options={data.files.map((file) => ({ id: file, label: file }))} onchange={(next) => load(next)} /></div>
  {/if}
  {#if layout && layout.tables.length}
    <p class="muted erd__hint">{layout.tables.length} tables · {layout.edges.length} references. * means not null. Click a table to highlight what it connects to.</p>
    <div class="erd" role="group" aria-label="Tables and references">
      <div class="erd__canvas" use:css={{ width: `${layout.width}px`, height: `${layout.height}px` }}>
        <svg class="erd__edges" width={layout.width} height={layout.height} aria-hidden="true">
          {#each layout.edges as edge (edge.id)}<path d={edge.d} class:is-on={near && near.has(edge.from.table) && near.has(edge.to.table) && (edge.from.table === focus || edge.to.table === focus)} class:is-dim={near && !(edge.from.table === focus || edge.to.table === focus)} />{/each}
        </svg>
        {#each layout.tables as table (table.name)}
          <button type="button" class="erd__table" class:is-focus={focus === table.name} class:is-dim={near && !near.has(table.name)} aria-pressed={focus === table.name}
            use:css={{ left: `${table.x}px`, top: `${table.y}px`, width: `${table.width}px`, height: `${table.height}px` }}
            onclick={() => (focus = focus === table.name ? null : table.name)}>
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
