<script>
  import Icon from './Icon.svelte';
  import { toast } from '../store.svelte.js';
  import { runCommand } from '../../js/workspace-format.js';

  // Home's composer (studio/DESIGN.md §4.17). Studio never starts a Run: you
  // describe the change, Studio writes the `ael run` command, and you paste
  // it in your agent host in the project's folder.
  let task = $state('');
  const STARTERS = [
    { icon: 'alert', label: 'Fix a bug', text: 'Fix the bug where ' },
    { icon: 'check', label: 'Add tests', text: 'Add tests for ' },
    { icon: 'plus', label: 'Build a feature', text: 'Add ' },
    { icon: 'refresh', label: 'Upgrade a dependency', text: 'Upgrade ' }
  ];
  const command = $derived(runCommand(task));
  let field = $state();

  function start(text) {
    task = text;
    queueMicrotask(() => {
      field?.focus();
      field?.setSelectionRange(task.length, task.length);
    });
  }

  async function copy() {
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      toast('Copied. Paste it in your agent host, in the project folder.');
    } catch {
      toast('Could not copy. Select the command and copy it yourself.', { tone: 'bad' });
    }
  }
</script>

<div class="composer">
  <label class="vh" for="composer-task">Describe a change</label>
  <textarea id="composer-task" class="composer__input" rows="3" maxlength="500" placeholder="Describe a change, and your agent runs it through the loop…" bind:value={task} bind:this={field}></textarea>
  <div class="composer__out">
    <code class="composer__cmd" aria-live="polite">{command || 'ael run "<task>"'}</code>
    <button type="button" class="btn btn--primary" onclick={copy} disabled={!command}><Icon name="file" />Copy command</button>
  </div>
</div>
<div class="starters" aria-label="Start from">
  {#each STARTERS as starter (starter.label)}
    <button type="button" class="starter" onclick={() => start(starter.text)}><Icon name={starter.icon} size="sm" />{starter.label}</button>
  {/each}
</div>
<p class="composer__note muted">Studio does not start Runs. Paste the command in your agent host, in the project's folder.</p>
