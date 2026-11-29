<script>
  // What a Run changed, by area, against the files its impact map predicted.
  import { onMount } from 'svelte';
  import { css } from '../css.js';
  import { fetchRunChanges } from '../../js/api.js';

  let { projectId, runId } = $props();
  let changes = $state(undefined);
  let open = $state(null);
  const max = $derived(changes ? Math.max(1, ...changes.areas.map((area) => area.added + area.removed)) : 1);
  const STATUS = { added: 'new', deleted: 'deleted', renamed: 'renamed', modified: '' };

  onMount(() => {
    fetchRunChanges(projectId, runId).then((next) => { changes = next; }).catch(() => { changes = null; });
  });
</script>

{#if changes}
  <section class="changes" aria-label="What changed">
    <span class="section-label">What changed <small>{changes.totals.files} file{changes.totals.files === 1 ? '' : 's'} · +{changes.totals.added} −{changes.totals.removed}</small></span>
    {#if changes.impact}
      <p class="changes__impact">
        <span class="tag is-good">{changes.impact.hit} of {changes.impact.predicted} predicted files touched</span>
        {#if changes.impact.outside.length}<span class="tag is-warn" title={changes.impact.outside.slice(0, 12).join('\n')}>{changes.impact.outside.length} outside the impact map</span>{/if}
      </p>
    {/if}
    {#each changes.areas as area (area.name)}
      <button type="button" class="changes__area" aria-expanded={open === area.name} onclick={() => (open = open === area.name ? null : area.name)}>
        <span class="changes__name mono">{area.name}</span>
        <span class="changes__bar" aria-hidden="true" data-tip={`${area.name}: +${area.added} added, −${area.removed} removed in ${area.files.length} file${area.files.length === 1 ? '' : 's'}`}><i class="is-add" use:css={{ width: `${(area.added / max) * 100}%` }}></i><i class="is-del" use:css={{ width: `${(area.removed / max) * 100}%` }}></i></span>
        <span class="changes__num">{area.files.length} · +{area.added} −{area.removed}</span>
      </button>
      {#if open === area.name}
        <ul class="changes__files">
          {#each area.files as file (file.path)}
            <li><span class="mono">{file.path.slice(area.name === '(root)' ? 0 : area.name.length + 1)}</span>{#if STATUS[file.status]}<span class="tag">{STATUS[file.status]}</span>{/if}{#if file.predicted}<span class="tag is-good">predicted</span>{/if}<small>+{file.added} −{file.removed}</small></li>
          {/each}
        </ul>
      {/if}
    {/each}
  </section>
{/if}
