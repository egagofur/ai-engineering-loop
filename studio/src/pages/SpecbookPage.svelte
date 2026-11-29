<script>
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import PageHead from '../components/PageHead.svelte';
  import Seg from '../components/Seg.svelte';
  import Select from '../components/Select.svelte';
  import { studio, openLayer, toast, pinnedFirst } from '../store.svelte.js';
  import { route, go } from '../router.svelte.js';
  import { page, rows } from '../motion.js';
  import { addSpecbook, linkSpecbook, fetchSpecbooks, fetchSpecOverview, fetchSpecCandidates, fetchSpecDoc, searchSpecbook } from '../../js/api.js';
  import { renderDocument } from '../../js/markdown.js';

  let root = $state();
  let books = $state(null);
  let candidates = $state([]);
  let manual = $state('');
  let kind = $state('all');
  let query = $state('');
  let hits = $state(null);
  let doc = $state(null);
  let reader = $state();
  let problem = $state(null);
  let overview = $state(null);
  const showOverview = $derived(route.params.view === 'overview');

  const KIND = { requirement: 'Requirements', fsd: 'FSD', test: 'Test scenarios', decision: 'Decisions', other: 'Other' };
  const project = $derived(books && route.params.project && books.some((entry) => (entry.projects || []).includes(route.params.project)) ? route.params.project : 'all');
  const projectName = $derived(project === 'all' ? null : (studio.projects.find((item) => item.id === project) || {}).name || 'this project');
  // Only projects that have a specbook are offered as a filter.
  const projectOptions = $derived(books ? [{ id: 'all', label: 'All projects' }, ...pinnedFirst(studio.projects).filter((item) => books.some((entry) => (entry.projects || []).includes(item.id))).map((item) => ({ id: item.id, label: item.name }))] : []);
  const linkOptions = $derived(book ? studio.projects.filter((item) => !(book.projects || []).includes(item.id)).map((item) => ({ id: item.id, label: item.name })) : []);
  const visible = $derived(books ? books.filter((item) => project === 'all' || (item.projects || []).includes(project)) : []);
  const bookId = $derived(visible.some((item) => item.id === route.params.book) ? route.params.book : (visible[0] && visible[0].id) || null);
  const nav = (params) => go('specbook', Object.fromEntries(Object.entries({ project: project === 'all' ? null : project, book: bookId, ...params }).filter(([, value]) => value)));
  const book = $derived(books ? books.find((item) => item.id === bookId) || null : null);
  const docs = $derived(book ? book.docs.filter((item) => kind === 'all' || item.kind === kind) : []);
  const groups = $derived.by(() => {
    const map = new Map();
    for (const item of hits ? hits : docs) {
      const name = KIND[item.kind] || 'Other';
      map.set(name, [...(map.get(name) || []), item]);
    }
    const order = ['FSD', 'Requirements', 'Test scenarios', 'Decisions', 'Other'];
    return [...map.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  });
  const rendered = $derived(doc ? renderDocument(doc.markdown) : null);

  async function load() {
    try {
      books = await fetchSpecbooks();
      if (!books.length) candidates = await fetchSpecCandidates();
    } catch (error) {
      problem = error.message;
    }
  }

  $effect(() => {
    const id = bookId;
    if (!showOverview || !id) return;
    overview = null;
    fetchSpecOverview(id).then((next) => { overview = next; }).catch((error) => { problem = error.message; });
  });
  const overviewHtml = $derived(overview && overview.overview ? renderDocument(overview.overview.markdown).html : null);

  async function open(path) {
    nav({ doc: path });
  }

  async function link(id, on = true, target = project) {
    const name = (studio.projects.find((item) => item.id === target) || {}).name || 'the project';
    try {
      await linkSpecbook(id, target, on);
      toast(on ? `${book ? book.name : 'Specbook'} linked to ${name}` : `Unlinked from ${name}`);
      books = await fetchSpecbooks();
    } catch (error) {
      problem = error.message;
    }
  }

  $effect(() => {
    const wanted = route.params.doc;
    const id = bookId;
    if (!wanted || !id) {
      doc = null;
      return;
    }
    fetchSpecDoc(id, wanted).then((next) => {
      doc = next;
      queueMicrotask(() => {
        if (reader) {
          reader.scrollTop = 0;
          rows([...reader.querySelectorAll('.prose > *')].slice(0, 12), { delay: 0, y: 8, stagger: 0.015 });
        }
      });
    }).catch((error) => { problem = error.message; });
  });

  let searchTimer = null;
  $effect(() => {
    const text = query.trim();
    clearTimeout(searchTimer);
    if (!text || !bookId) {
      hits = null;
      return;
    }
    searchTimer = setTimeout(() => searchSpecbook(bookId, text).then((found) => { hits = found; }).catch(() => {}), 160);
  });

  async function add(path, candidate = null) {
    try {
      const result = await addSpecbook(path, null, candidate);
      toast(`Specbook ${result.specbook.name} added`);
      manual = '';
      await load();
    } catch (error) {
      problem = error.fix ? `${error.message}. ${error.fix}` : error.message;
    }
  }

  function jump(id) {
    const target = reader && reader.querySelector(`#${CSS.escape(id)}`);
    if (target) target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }

  onMount(() => {
    load();
    return page(root);
  });
</script>

<div class="page" bind:this={root}>
  <PageHead title="Specbook" mark={1}>
    {#snippet sub()}{book ? `${book.name} · ${book.docs.length} documents · the source of truth for every card and Run` : 'Your specs, searchable, linked to cards and Runs.'}{/snippet}
    {#snippet actions()}
      {#if book}<span class="statchip"><span class="statchip__dot"><Icon name="book" size="sm" /></span><span><b>{book.counts.fsd || 0} FSD · {book.counts.requirement || 0} req · {book.counts.test || 0} tests</b><small>indexed {new Date(book.builtAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small></span></span>{/if}
    {/snippet}
  </PageHead>

  {#if problem}<p class="notice">{problem}</p>{/if}

  {#if books && books.length}
    <div class="toolbar">
      <Select label="Project" icon="folder" value={project} options={projectOptions} searchAt={6} onchange={(next) => go('specbook', next === 'all' ? {} : { project: next })} />
      {#if book}<Seg value={showOverview ? 'overview' : 'docs'} label="Specbook view" onchange={(next) => nav({ view: next === 'overview' ? 'overview' : null, doc: null })} options={[{ id: 'docs', label: 'Documents' }, { id: 'overview', label: 'Overview' }]} />{/if}
      {#if visible.length > 1}<Seg value={bookId} label="Specbook" onchange={(next) => go('specbook', project === 'all' ? { book: next } : { project, book: next })} options={visible.map((item) => ({ id: item.id, label: item.name }))} />{/if}
      <span class="grow"></span>
      {#if book && project !== 'all'}<button type="button" class="btn btn--sm btn--ghost" onclick={() => link(book.id, false)}><Icon name="close" size="sm" />Unlink from {projectName}</button>
      {:else if book && linkOptions.length}<Select label="Link to project" icon="link" value={null} placeholder="Link to a project…" options={linkOptions} searchAt={6} onchange={(next) => link(book.id, true, next)} />{/if}
    </div>
  {/if}

  {#if books && !books.length}
    <section class="card card--flush list-card" aria-label="Add a specbook">
      <header class="chead"><div class="chead__text"><h2>Add a specbook</h2><p>A folder of Markdown specs: requirements, FSDs, test scenarios. Studio indexes it without AI and links it to your cards.</p></div></header>
      {#each candidates as item (item.key)}
        <div class="lrow">
          <span class="lrow__ico"><Icon name="book" /></span>
          <span class="cell"><b>{item.name}</b><small class="mono">{item.label} · {item.files} files</small></span>
          <span class="lrow__side"></span>
          <button type="button" class="btn btn--sm btn--primary" onclick={() => add(null, item.key)}>Add</button>
        </div>
      {/each}
      <form class="toolbar pad-form" onsubmit={(event) => { event.preventDefault(); if (manual.trim()) add(manual.trim()); }}>
        <input class="input grow" bind:value={manual} placeholder="Full path, e.g. ~/Development/my-specs" aria-label="Specbook path" />
        <button type="submit" class="btn">Add</button>
      </form>
    </section>
  {:else if book && showOverview}
    <div class="grid">
      <section class="card s-7 xl-12" aria-label="Overview">
        <header class="chead"><div class="chead__text"><h2>Overview</h2><p>{overview && overview.overview ? `Written by ${overview.overview.by || 'an agent'} · ${new Date(overview.overview.writtenAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : 'Written by your agent from a short brief, then cached'}</p></div>{#if overview && overview.overview && overview.overview.stale}<span class="tag is-warn">specbook changed since</span>{/if}</header>
        {#if overviewHtml}
          <div class="prose">{@html overviewHtml}</div>
        {:else if overview}
          <p class="muted">No overview yet. In your agent host, ask it to run <span class="mono">ael specbook overview</span>: it prints a short brief (titles and ids, not the specs), writes the overview from it and saves it with <span class="mono">ael specbook overview --write overview.md</span>. Studio shows it until the specbook changes.</p>
        {/if}
        {#if overview && overview.overview && overview.overview.stale}<p class="muted mt-14">To refresh, run <span class="mono">ael specbook overview</span> again in your agent host.</p>{/if}
      </section>
      <section class="card card--flush list-card s-5 xl-12" aria-label="Map">
        <div class="day">Map<small>folders by documents; links between folders</small></div>
        {#if overview}
          {#each overview.map.folders as folder (folder.folder)}
            <div class="lrow lrow--static">
              <span class="lrow__ico"><Icon name="folder" /></span>
              <span class="cell"><b class="mono">{folder.folder}</b><small>{Object.entries(folder.kinds).map(([kind, n]) => `${n} ${KIND[kind] || kind}`).join(' · ')}{folder.features ? ` · ${folder.features} Feature IDs` : ''}</small></span>
              <span class="lrow__side"><span class="tag">{folder.docs}</span></span>
            </div>
          {/each}
          {#if overview.map.links.length}
            <div class="day">Links</div>
            {#each overview.map.links.slice(0, 12) as link (link.from + link.to)}
              <div class="lrow lrow--static"><span class="lrow__ico"><Icon name="link" /></span><span class="cell"><small class="mono">{link.from} → {link.to}</small></span><span class="lrow__side"><span class="tag">{link.count}</span></span></div>
            {/each}
          {/if}
        {:else}
          <p class="empty">Reading the index…</p>
        {/if}
      </section>
    </div>
  {:else if book}
    <div class="spec">
      <section class="card card--flush spec__nav" aria-label="Documents">
        <div class="spec__search">
          <Icon name="search" size="sm" />
          <input class="input" type="search" placeholder="Search titles, headings, Feature ID, TS-01…" aria-label="Search the specbook" bind:value={query} />
        </div>
        {#if !hits}<div class="spec__kinds"><Seg value={kind} label="Document type" onchange={(next) => (kind = next)} options={[{ id: 'all', label: 'All' }, { id: 'requirement', label: 'Req' }, { id: 'fsd', label: 'FSD' }, { id: 'test', label: 'Tests' }]} /></div>{/if}
        <div class="spec__list">
          {#each groups as [name, list] (name)}
            <div class="finder__group">{name}</div>
            {#each list as item (item.path)}
              <button type="button" class="spec__item" aria-current={doc && doc.path === item.path ? 'true' : undefined} onclick={() => open(item.path)}>
                <span class="cell"><b>{item.title}</b><small class="mono">{item.path}</small></span>
              </button>
            {/each}
          {:else}
            <p class="empty">{hits ? 'Nothing matches.' : 'No documents.'}</p>
          {/each}
        </div>
      </section>

      <section class="card spec__doc" aria-label="Document" bind:this={reader}>
        {#if doc}
          <header class="chead">
            <div class="chead__text"><h2>{doc.title}</h2><p class="mono">{doc.path}{doc.status ? ` · ${doc.status}` : ''}</p></div>
          </header>
          {#if rendered.toc.length > 2}
            <nav class="spec__toc" aria-label="Contents">{#each rendered.toc.filter((item) => item.level === 2).slice(0, 14) as item (item.id)}<button type="button" class="tag" onclick={() => jump(item.id)}>{item.text}</button>{/each}</nav>
          {/if}
          {#if doc.cards.length || doc.backlinks.length}
            <div class="spec__links">
              {#each doc.cards as card (card.key)}<button type="button" class="tag is-brand" onclick={() => openLayer({ type: 'card', key: card.key })}><Icon name="card" size="sm" />#{card.iid} {card.title.slice(0, 48)}</button>{/each}
              {#each doc.backlinks as link (link.path)}<button type="button" class="tag" onclick={() => open(link.path)}><Icon name="link" size="sm" />{link.title}</button>{/each}
            </div>
          {/if}
          <div class="prose spec__prose">{@html rendered.html}</div>
        {:else}
          <p class="empty"><b>Pick a document.</b>Search by words, a Feature ID such as <span class="mono">MDAA-001</span>, or a test id such as <span class="mono">TS-12</span>. Agents read the same index with <span class="mono">ael specbook find</span>.</p>
        {/if}
      </section>
    </div>
  {:else}
    <p class="empty">Reading specbooks…</p>
  {/if}
</div>
