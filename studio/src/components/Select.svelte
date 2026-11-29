<script>
  // A dropdown in Studio's own look, with a search box once the list is long.
  // Keyboard: ↑/↓ to move, Enter to pick, Esc to close; typing filters.
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';

  let { value, options = [], label, placeholder = 'Choose…', onchange, searchAt = 6, icon = null } = $props();
  let open = $state(false);
  let query = $state('');
  let active = $state(0);
  let root = $state();
  let search = $state();
  let list = $state();
  const uid = `sel-${Math.random().toString(36).slice(2, 8)}`;

  const current = $derived(options.find((option) => option.id === value) || null);
  const shown = $derived.by(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? options.filter((option) => words.every((word) => `${option.label} ${option.hint || ''}`.toLowerCase().includes(word))) : options;
  });

  async function show() {
    open = true;
    query = '';
    active = Math.max(0, options.findIndex((option) => option.id === value));
    await tick();
    if (search) search.focus();
    else if (list) list.focus();
    scrollActive();
  }

  function hide(focusTrigger = true) {
    open = false;
    if (focusTrigger) root?.querySelector('.select__trigger')?.focus();
  }

  function pick(option) {
    if (!option) return;
    hide();
    if (option.id !== value) onchange(option.id);
  }

  function scrollActive() {
    list?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function keys(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      active = (active + step + shown.length) % Math.max(shown.length, 1);
      scrollActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      pick(shown[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      hide();
    } else if (event.key === 'Tab') {
      hide(false);
    }
  }

  $effect(() => {
    void query;
    active = 0;
  });

  $effect(() => {
    if (!open) return;
    const away = (event) => { if (root && !root.contains(event.target)) hide(false); };
    addEventListener('pointerdown', away, true);
    return () => removeEventListener('pointerdown', away, true);
  });
</script>

<div class="select" class:is-open={open} bind:this={root}>
  <button type="button" class="select__trigger" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${current ? current.label : placeholder}`}
    onclick={() => (open ? hide() : show())}
    onkeydown={(event) => { if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); show(); } }}>
    {#if icon}<Icon name={icon} size="sm" />{/if}
    <span class="select__value" class:is-placeholder={!current}>{current ? current.label : placeholder}</span>
    <span class="select__chev"><Icon name="chevD" size="sm" /></span>
  </button>
  {#if open}
    <div class="select__pop" role="presentation">
      {#if options.length >= searchAt}
        <div class="select__search">
          <Icon name="search" size="sm" />
          <input bind:this={search} bind:value={query} type="text" placeholder="Search…" aria-label={`Search ${label}`} aria-controls={uid} aria-activedescendant={shown[active] ? `${uid}-${active}` : undefined} onkeydown={keys} autocomplete="off" spellcheck="false" />
        </div>
      {/if}
      <ul class="select__list" id={uid} role="listbox" aria-label={label} tabindex="-1" bind:this={list} onkeydown={keys}>
        {#each shown as option, index (option.id)}
          <!-- Keys are handled by the listbox and the search box (aria-activedescendant). -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li id={`${uid}-${index}`} role="option" aria-selected={option.id === value} data-index={index} class="select__opt" class:is-active={index === active}
            onpointermove={() => (active = index)} onclick={() => pick(option)}>
            <span class="select__label">{option.label}</span>
            {#if option.hint}<small class="select__hint">{option.hint}</small>{/if}
            {#if option.id === value}<span class="select__check"><Icon name="check" size="sm" /></span>{/if}
          </li>
        {:else}
          <li class="select__none">No match</li>
        {/each}
      </ul>
    </div>
  {/if}
</div>
