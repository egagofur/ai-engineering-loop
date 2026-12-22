<script>
  import { onMount, tick } from 'svelte';
  import Sidebar from './components/Sidebar.svelte';
  import AppHeader from './components/AppHeader.svelte';
  import StatusBar from './components/StatusBar.svelte';
  import Icon from './components/Icon.svelte';
  import Finder from './components/Finder.svelte';
  import Toasts from './components/Toasts.svelte';
  import Tooltip from './components/Tooltip.svelte';
  import Modal from './components/Modal.svelte';
  import RunDrawer from './components/RunDrawer.svelte';
  import CardDrawer from './components/CardDrawer.svelte';
  import StudioPage from './pages/StudioPage.svelte';
  import InboxPage from './pages/InboxPage.svelte';
  import RunsPage from './pages/RunsPage.svelte';
  import ProjectsPage from './pages/ProjectsPage.svelte';
  import SpecbookPage from './pages/SpecbookPage.svelte';
  import TasksPage from './pages/TasksPage.svelte';
  import PlannerPage from './pages/PlannerPage.svelte';
  import ReportsPage from './pages/ReportsPage.svelte';
  import TimelinePage from './pages/TimelinePage.svelte';
  import RunPage from './pages/RunPage.svelte';
  import ActivityPage from './pages/ActivityPage.svelte';
  import UsagePage from './pages/UsagePage.svelte';
  import HealthPage from './pages/HealthPage.svelte';
  import { PAGES, route, startRouter, go, pageIndex } from './router.svelte.js';
  import { studio, connect, loadInbox, loadMe, loadPins, loadProjects, loadRuns, openLayer, closeLayer, freeze, setActor, toast, waits } from './store.svelte.js';
  import { enter, leave, pill, switchTheme } from './motion.js';
  import { cancelRun } from '../js/api.js';

  const VIEWS = { studio: StudioPage, tasks: TasksPage, inbox: InboxPage, runs: RunsPage, planner: PlannerPage, specbook: SpecbookPage, timeline: TimelinePage, reports: ReportsPage, projects: ProjectsPage, run: RunPage, activity: ActivityPage, usage: UsagePage, health: HealthPage };
  // Phones show four pages in the tab bar; the rest sit behind More.
  const TAB_PAGES = PAGES.slice(0, 4);
  const MORE_PAGES = PAGES.slice(4);

  let shown = $state(route.page);
  let view = $state();
  let tabbar = $state();
  let tabPill = $state();
  let moreOpen = $state(false);
  // The sidebar collapses to a rail of icons; the choice is kept per browser.
  let rail = $state(false);
  // Tablets (761-1100px) always get the rail, so the page keeps its width.
  let narrow = $state(false);
  const railed = $derived(rail || narrow);
  let nameDraft = $state('');
  let cancelReason = $state('');
  let cancelLive = $state(null);
  let cancelBusy = $state(false);
  let busy = false;

  const Current = $derived(VIEWS[shown] || StudioPage);

  $effect(() => {
    const next = route.page;
    if (next === shown || busy) return;
    travel(next);
  });

  // Fast clicks during a transition used to be dropped (the effect bailed out
  // while busy and never ran again). Now the transition always lands on the
  // latest route, however many tabs were clicked on the way.
  async function travel(next) {
    busy = true;
    const direction = pageIndex(next) >= pageIndex(shown) ? 1 : -1;
    const leaving = await leave(view, direction);
    shown = route.page;
    scrollTo({ top: 0 });
    await tick();
    enter(view, direction, leaving);
    busy = false;
    if (route.page !== shown) travel(route.page);
  }


  $effect(() => {
    void shown;
    queueMicrotask(() => tabbar && pill(tabPill, tabbar.querySelector('[aria-current="page"]'), { radius: 16 }));
  });

  function applyTheme(theme) {
    studio.theme = theme;
    const resolved = theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
    document.documentElement.dataset.theme = resolved;
    try {
      localStorage.setItem('ael:theme', theme);
    } catch {}
  }

  function toggleRail() {
    rail = !rail;
    try {
      localStorage.setItem('ael:sidebar', rail ? 'rail' : 'open');
    } catch {}
  }

  function toggleTheme(origin) {
    const dark = document.documentElement.dataset.theme === 'dark';
    switchTheme(() => applyTheme(dark ? 'light' : 'dark'), origin);
  }

  async function doFreeze({ projectId, runId, goalHash, origin }) {
    if (!goalHash) {
      toast('There is no Goal draft to freeze. Reload the page.', { tone: 'bad' });
      return;
    }
    if (!studio.me.actorValid) {
      nameDraft = '';
      openLayer({ type: 'name', projectId, runId, goalHash, origin });
      return;
    }
    try {
      await freeze(projectId, runId, goalHash);
      closeLayer();
    } catch (error) {
      toast(error.code === 'GOAL_DRAFT_CONFLICT' ? 'The Goal changed since you opened it. Read the new draft, then freeze again.' : error.message, { tone: 'bad' });
    }
  }

  async function submitName(layer) {
    const name = nameDraft.trim();
    if (!name) return;
    try {
      await setActor(name);
      await freeze(layer.projectId, layer.runId, layer.goalHash);
      closeLayer();
    } catch (error) {
      toast(error.message, { tone: 'bad' });
    }
  }

  function askCancel({ projectId, runId, title, origin }) {
    cancelReason = '';
    cancelLive = null;
    openLayer({ type: 'cancel', projectId, runId, title, origin });
  }

  async function submitCancel(layer) {
    const reason = cancelReason.trim();
    if (!reason || cancelBusy) return;
    cancelBusy = true;
    try {
      const result = await cancelRun(layer.projectId, layer.runId, { reason, forceLive: cancelLive != null });
      closeLayer();
      toast(result.dismissed ? `The Run was already finished; its open question is closed.` : `Run cancelled. Its data is kept in the run log.`);
      loadProjects();
      loadRuns();
    } catch (error) {
      if (error.code === 'RUN_LIVE' && cancelLive == null) cancelLive = error.message;
      else toast(error.fix ? `${error.message}. ${error.fix}` : error.message, { tone: 'bad' });
    } finally {
      cancelBusy = false;
    }
  }

  function openNeeds() {
    const first = waits(studio.projects)[0];
    if (first) openLayer({ type: 'run', projectId: first.run.targetId, runId: first.run.runId });
  }

  let gAt = 0;
  function keydown(event) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      studio.finder = true;
      return;
    }
    const typing = event.target.closest && event.target.closest('input, textarea, select, [contenteditable="true"]');
    if (typing || event.metaKey || event.ctrlKey || event.altKey || studio.layer || studio.finder) return;
    const key = event.key.toLowerCase();
    if (key === 'escape' && route.page === 'run') go('runs');
    else if (key === '[') toggleRail();
    else if (key === '/') {
      event.preventDefault();
      studio.finder = true;
    } else if (key === 'g') gAt = performance.now();
    else if (performance.now() - gAt < 900) {
      const target = { s: 'studio', i: 'inbox', r: 'runs', b: 'specbook', p: 'projects' }[key];
      if (target) go(target);
      gAt = 0;
    } else if (key === 'n') openNeeds();
  }

  onMount(() => {
    let saved = 'system';
    try {
      saved = localStorage.getItem('ael:theme') || 'system';
    } catch {}
    applyTheme(saved);
    try {
      rail = localStorage.getItem('ael:sidebar') === 'rail';
    } catch {}
    const tablet = matchMedia('(761px <= width <= 1100px)');
    const syncNarrow = () => (narrow = tablet.matches);
    syncNarrow();
    tablet.addEventListener('change', syncNarrow);
    const stopRouter = startRouter();
    const stopLive = connect();
    loadMe();
    loadPins();
    loadProjects();
    loadInbox();
    loadRuns();
    const tabObserver = new ResizeObserver(() => tabbar && pill(tabPill, tabbar.querySelector('[aria-current="page"]'), { radius: 16, animate: false }));
    tabObserver.observe(tabbar);
    const runsTimer = setInterval(() => { if (document.visibilityState === 'visible') loadRuns(); }, 60_000);
    return () => {
      stopRouter();
      stopLive();
      clearInterval(runsTimer);
      tablet.removeEventListener('change', syncNarrow);
      tabObserver.disconnect();
    };
  });
</script>

<svelte:window onkeydown={(event) => { if (moreOpen && event.key === 'Escape') moreOpen = false; keydown(event); }} onpointerdown={(event) => { if (moreOpen && tabbar && !tabbar.contains(event.target)) moreOpen = false; }} />

<div class="app" class:is-rail={railed}>
  <Sidebar rail={railed} onsearch={() => (studio.finder = true)} ontheme={toggleTheme} ontoggle={toggleRail} />
  <div class="frame">
    <AppHeader onsearch={() => (studio.finder = true)} ontheme={toggleTheme} onneeds={openNeeds} />
    <main class="main" id="main">
      <div bind:this={view}>
        {#key shown}<Current onfreeze={doFreeze} oncancel={askCancel} />{/key}
      </div>
    </main>
    <StatusBar />
  </div>
  <nav class="tabbar" aria-label="Pages" bind:this={tabbar}>
    <span class="tabbar__pill" bind:this={tabPill}></span>
    {#each TAB_PAGES as page (page.id)}
      <a href="#/{page.id}" aria-current={shown === page.id ? 'page' : undefined}><Icon name={page.icon} />{page.label}</a>
    {/each}
    <button type="button" class="tabbar__more" aria-expanded={moreOpen} aria-controls="tabbar-more" aria-current={MORE_PAGES.some((page) => page.id === shown) ? 'page' : undefined} onclick={() => (moreOpen = !moreOpen)}><Icon name="more" />{(MORE_PAGES.find((page) => page.id === shown) || { label: 'More' }).label}</button>
    {#if moreOpen}
      <div class="tabbar__menu" id="tabbar-more">
        {#each MORE_PAGES as page (page.id)}
          <a href="#/{page.id}" aria-current={shown === page.id ? 'page' : undefined} onclick={() => (moreOpen = false)}><Icon name={page.icon} />{page.label}</a>
        {/each}
      </div>
    {/if}
  </nav>
</div>

{#if studio.layer && studio.layer.type === 'run'}
  {#key studio.layer.runId}<RunDrawer projectId={studio.layer.projectId} runId={studio.layer.runId} onclose={closeLayer} onfreeze={doFreeze} oncancel={askCancel} />{/key}
{:else if studio.layer && studio.layer.type === 'card'}
  {#key studio.layer.key}<CardDrawer cardKey={studio.layer.key} onclose={closeLayer} />{/key}
{:else if studio.layer && studio.layer.type === 'cancel'}
  {@const layer = studio.layer}
  <Modal title="Cancel this Run" sub={`${layer.title}. The Run stops and moves to Cancelled; nothing is deleted.`} onclose={closeLayer}>
    <form id="cancel-form" onsubmit={(event) => { event.preventDefault(); submitCancel(layer); }}>
      <div class="field"><label for="cancel-reason">Why are you cancelling it?</label><input id="cancel-reason" class="input" bind:value={cancelReason} maxlength="500" required placeholder="e.g. card moved to next sprint" data-autofocus /></div>
      <p class="muted">Recorded as {studio.me.actorValid ? studio.me.actor : 'you'} in the Run history and the audit log.</p>
      {#if cancelLive}<p class="notice">{cancelLive} Cancel anyway only if no agent is still on it.</p>{/if}
    </form>
    {#snippet foot()}
      <button type="button" class="btn" onclick={closeLayer}>Keep running</button>
      <button type="submit" form="cancel-form" class="btn btn--danger" disabled={cancelBusy || !cancelReason.trim() || !studio.me.actorValid}><Icon name="stop" />{cancelLive ? 'Cancel anyway' : 'Cancel Run'}</button>
    {/snippet}
  </Modal>
{:else if studio.layer && studio.layer.type === 'name'}
  {@const layer = studio.layer}
  <Modal title="Freeze the Goal" sub="Freeze records who approved the Goal. Type your name once; Studio remembers it." onclose={closeLayer}>
    <form id="name-form" onsubmit={(event) => { event.preventDefault(); submitName(layer); }}>
      <div class="field"><label for="actor-name">Your name</label><input id="actor-name" class="input" bind:value={nameDraft} autocomplete="name" maxlength="80" required data-autofocus /></div>
    </form>
    {#snippet foot()}
      <button type="button" class="btn" onclick={closeLayer}>Cancel</button>
      <button type="submit" form="name-form" class="btn btn--primary"><Icon name="freeze" />Freeze</button>
    {/snippet}
  </Modal>
{/if}

{#if studio.finder}<Finder onclose={() => (studio.finder = false)} />{/if}
<Toasts />
<Tooltip />
