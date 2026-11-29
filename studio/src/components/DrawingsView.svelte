<script>
  // A project's drawings in one place: Excalidraw files and diagram images,
  // as a gallery; open one on a pan/pinch-zoom canvas.
  import { onMount, tick } from 'svelte';
  import Drawer from './Drawer.svelte';
  import Icon from './Icon.svelte';
  import Seg from './Seg.svelte';
  import ExcalidrawSvg from './ExcalidrawSvg.svelte';
  import { css } from '../css.js';
  import { panzoom } from '../panzoom.js';
  import { fetchDrawings, fetchDrawingScene, drawingFileUrl } from '../../js/api.js';
  import { sceneToSvg } from '../../js/excalidraw.js';
  import { relative } from '../../js/workspace-format.js';
  import { studio } from '../store.svelte.js';

  let { projectId, projectName, onclose } = $props();
  let data = $state(null);
  let problem = $state(null);
  let scenes = $state({});
  let open = $state(null);
  let where = $state('all');
  let pz = null;
  let zoom = $state(1);
  let natural = $state(null);

  const list = $derived(data ? data.drawings.filter((item) => where === 'all' || item.where === where) : []);
  const isImage = (item) => item.kind !== 'excalidraw';

  async function loadScene(item) {
    if (scenes[item.key]) return scenes[item.key];
    try {
      const drawing = sceneToSvg(await fetchDrawingScene(projectId, item.key));
      scenes = { ...scenes, [item.key]: drawing };
      return drawing;
    } catch (error) {
      scenes = { ...scenes, [item.key]: { error: error.message } };
      return null;
    }
  }

  async function show(item) {
    open = item;
    natural = null;
    if (!isImage(item)) {
      const drawing = await loadScene(item);
      if (drawing) natural = { width: drawing.width, height: drawing.height };
    }
    await tick();
    if (natural && pz) pz.fit(natural.width, natural.height, { most: 1.5 });
  }

  function imageLoaded(event) {
    natural = { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight };
    if (pz) pz.fit(natural.width, natural.height, { most: 1.5 });
  }

  onMount(async () => {
    try {
      data = await fetchDrawings(projectId);
      for (const item of data.drawings.filter((entry) => !isImage(entry)).slice(0, 24)) loadScene(item);
    } catch (error) {
      problem = error.message;
    }
  });
</script>

<Drawer title={open ? open.name : 'Drawings'} sub={open ? `${open.where === 'workspace' ? `${data.workspace}/` : `${projectName}/`}${open.path}` : projectName} wide {onclose}>
  {#if problem}<p class="notice">{problem}</p>{/if}
  {#if open}
    <div class="erd__tools" role="toolbar" aria-label="Zoom">
      <button type="button" class="btn btn--sm" onclick={() => (open = null)}><Icon name="chevL" size="sm" />All drawings</button>
      <span class="grow"></span>
      <button type="button" class="ibtn ibtn--sm" aria-label="Zoom out" onclick={() => pz && pz.zoomBy(1 / 1.25)}><Icon name="minus" size="sm" /></button>
      <span class="erd__zoom">{Math.round(zoom * 100)}%</span>
      <button type="button" class="ibtn ibtn--sm" aria-label="Zoom in" onclick={() => pz && pz.zoomBy(1.25)}><Icon name="plus" size="sm" /></button>
      <button type="button" class="btn btn--sm" onclick={() => pz && natural && pz.fit(natural.width, natural.height, { most: 1.5 })}>Fit</button>
    </div>
    <!-- The canvas takes focus so arrow keys, + / - and 0 work (panzoom.js). -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="erd drawing" role="application" aria-roledescription="canvas" aria-label={`${open.name}. Drag to move, pinch to zoom.`} tabindex="0" use:panzoom={{ onready: (api) => { pz = api; }, onchange: (view) => { zoom = view.k; } }}>
      <div class="erd__canvas">
        {#if isImage(open)}
          <img src={drawingFileUrl(projectId, open.key)} alt={open.name} draggable="false" onload={imageLoaded} />
        {:else if scenes[open.key] && scenes[open.key].error}
          <p class="notice">{scenes[open.key].error}</p>
        {:else if scenes[open.key]}
          <ExcalidrawSvg drawing={scenes[open.key]} label={open.name} />
        {/if}
      </div>
    </div>
  {:else if data && data.drawings.length}
    <div class="toolbar">
      {#if data.workspace}<Seg value={where} label="Where" onchange={(next) => (where = next)} options={[{ id: 'all', label: 'All' }, { id: 'project', label: 'In the project' }, { id: 'workspace', label: `In ${data.workspace}/` }]} />{/if}
      <span class="muted drawings__count">{list.length} drawing{list.length === 1 ? '' : 's'} · Excalidraw files and diagram images</span>
    </div>
    <div class="drawings">
      {#each list as item (item.key)}
        <button type="button" class="dcard" onclick={() => show(item)}>
          <span class="dcard__thumb">
            {#if isImage(item)}
              <img src={drawingFileUrl(projectId, item.key)} alt="" loading="lazy" draggable="false" />
            {:else if scenes[item.key] && !scenes[item.key].error}
              <ExcalidrawSvg drawing={scenes[item.key]} width="100%" height="100%" label={item.name} />
            {:else}
              <Icon name="sketch" />
            {/if}
          </span>
          <span class="cell"><b>{item.name}</b><small class="mono">{item.where === 'workspace' ? `${data.workspace}/` : ''}{item.path}</small></span>
          <span class="dcard__meta"><span class="tag">{item.kind === 'excalidraw' ? 'Excalidraw' : item.kind.toUpperCase()}</span><small>{relative(item.modifiedAt, studio.now)}</small></span>
        </button>
      {/each}
    </div>
  {:else if data}
    <div class="empty"><b>No drawings yet.</b>Studio collects <span class="mono">.excalidraw</span> files anywhere in the project, images in folders such as <span class="mono">docs/</span>, <span class="mono">design/</span> or <span class="mono">diagrams/</span>, and Excalidraw files next to the project{data.workspace ? ` (in ${data.workspace}/)` : ''}. Keep new drawings in <span class="mono">docs/diagrams/</span> so they stay with the code.</div>
  {:else if !problem}
    <p class="empty">Looking for drawings…</p>
  {/if}
</Drawer>
