<script>
  // Dev-only data switch. Plain chrome on purpose: it is not part of the design under test.
  import { MODES, currentMode } from './worst-case.js';
  const mode = currentMode();
  function pick(id) {
    const url = new URL(location.href);
    if (id === 'demo') url.searchParams.delete('data');
    else url.searchParams.set('data', id);
    location.href = url.toString();
  }
</script>

<div class="dev-data" role="group" aria-label="Dev data set">
  {#each MODES as [id, label] (id)}
    <button type="button" aria-pressed={mode === id} onclick={() => pick(id)}>{label}</button>
  {/each}
</div>

<style>
  .dev-data {
    position: fixed;
    left: 50%;
    bottom: 12px;
    transform: translateX(-50%);
    z-index: 2147483647;
    display: flex;
    gap: 2px;
    padding: 3px;
    border-radius: 999px;
    background: #e5e5e5;
    font: 12px/1 system-ui, sans-serif;
    box-shadow: 0 1px 4px rgb(0 0 0 / 0.2);
  }
  button {
    border: 0;
    border-radius: 999px;
    padding: 6px 10px;
    background: transparent;
    color: #444;
    cursor: pointer;
    font: inherit;
  }
  button[aria-pressed='true'] {
    background: #fff;
    color: #111;
  }
</style>
