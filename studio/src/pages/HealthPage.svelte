<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import { studio } from '../store.svelte.js';
  import { fetchHealth } from '../../js/api.js';
  import { duration, relative } from '../../js/workspace-format.js';

  // Health (studio/DESIGN.md §4.20): whether Studio and what it reads are
  // working, each with a state and, when it is not fine, the fix.
  let health = $state(null);
  let error = $state(null);

  async function load() {
    try {
      health = await fetchHealth();
      error = null;
    } catch (failure) {
      error = failure.message;
    }
  }

  const rows = $derived(health ? [
    { id: 'live', icon: 'pulse', title: 'Live updates', state: studio.live === 'live' ? 'good' : studio.live === 'offline' ? 'bad' : 'warn', value: studio.live === 'live' ? 'Live' : studio.live === 'offline' ? 'Offline' : 'Reconnecting', note: studio.live === 'live' ? `Studio reads your projects every ${Math.round(health.studio.pollMs / 1000)} s and pushes changes to ${health.studio.tabs} open tab${health.studio.tabs === 1 ? '' : 's'}.` : 'The page lost the server. It comes back on its own once Studio answers; if not, run ael studio again.' },
    { id: 'projects', icon: 'folder', title: 'Projects', state: health.projects.missing ? 'warn' : health.projects.watched ? 'good' : 'warn', value: `${health.projects.watched} watched`, note: health.projects.missing ? `${health.projects.missing} project folder${health.projects.missing === 1 ? ' is' : 's are'} missing. Remove ${health.projects.missing === 1 ? 'it' : 'them'} with ael projects remove, or put the folder back.` : health.projects.watched ? `${health.projects.worktrees} worktree${health.projects.worktrees === 1 ? '' : 's'} included.` : 'No project yet. Add one on Projects, or run ael init in a repository.' },
    { id: 'gitlab', icon: 'card', title: 'GitLab inbox', state: health.gitlab.errors ? 'bad' : health.gitlab.polledAt ? 'good' : 'quiet', value: health.gitlab.polledAt ? `Checked ${relative(health.gitlab.polledAt, studio.now)}` : 'Not checked', note: health.gitlab.errors ? `${health.gitlab.errors} source${health.gitlab.errors === 1 ? '' : 's'} failed; the Inbox's Cards view says why and how to fix it.` : health.gitlab.polledAt ? `${health.gitlab.cards} card${health.gitlab.cards === 1 ? '' : 's'} assigned to you, checked every 2 minutes through your glab login.` : 'No registered project has a GitLab remote, or glab is not signed in.' },
    { id: 'notify', icon: 'bell', title: 'Notifications', state: health.notifications.on ? 'good' : 'quiet', value: health.notifications.on ? 'On' : 'Off', note: health.notifications.on ? 'macOS and Linux notify you when a Run starts waiting for you. ael studio --background keeps them coming with the tab closed.' : 'Studio was started with --no-notify. Start it again without the flag to be notified when a Run waits.' }
  ] : []);

  onMount(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10_000);
    return () => clearInterval(timer);
  });
</script>

<div class="page">
  <PageHead title="Health">
    {#snippet sub()}{health ? `AEL ${health.studio.version} · Node ${health.studio.node} · up ${duration(health.studio.uptimeMs)}` : 'Whether Studio and what it reads are working.'}{/snippet}
    {#snippet actions()}<button type="button" class="btn" onclick={load}><Icon name="refresh" />Check again</button>{/snippet}
  </PageHead>
  {#if error}<p class="notice">Could not read Studio's health: {error}</p>{/if}
  <div class="health-grid">
    {#each rows as row (row.id)}
      <section class="card hcard" aria-labelledby={`health-${row.id}`}>
        <header class="hcard__head">
          <span class="hcard__ico"><Icon name={row.icon} /></span>
          <h2 id={`health-${row.id}`}>{row.title}</h2>
          <span class="health is-{row.state}"><i></i>{row.value}</span>
        </header>
        <p class="muted">{row.note}</p>
      </section>
    {:else}
      {#if !error}<p class="empty">Checking…</p>{/if}
    {/each}
  </div>
</div>
