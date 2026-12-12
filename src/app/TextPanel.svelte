<!-- Advanced editing: the text read from the page, to mask by word, line or search, and options for each mask. -->
<script lang="ts">
  import { config } from '../config';
  import { isManual, isPicked, type ReviewItem } from '../core/review/model';
  import { isMasked, textLines } from '../core/review/text';
  import Offer from './Offer.svelte';
  import { chipLabel } from './format';
  import type { ReviewSession } from './review.svelte';

  let { session }: { session: ReviewSession } = $props();

  let tab = $state<'text' | 'labels'>('text');
  let query = $state('');
  let hidden = $state<Set<number>>(new Set());
  // matches the user unticks while choosing one by one
  let choosing = $state(false);
  let unticked = $state.raw<ReadonlySet<string>>(new Set());

  function newSearch() {
    session.dismissOffer();
    unticked = new Set();
  }
  function tickMatch(key: string, on: boolean) {
    const next = new Set(unticked);
    if (on) next.delete(key);
    else next.add(key);
    unticked = next;
  }

  const lines = $derived(textLines(session.doc.pages[session.page].words));
  const rects = $derived.by(() => {
    void session.version;
    return session.doc.rects(session.page);
  });
  const found = $derived.by(() => {
    void session.version;
    return session.search(query);
  });
  const openCount = $derived(found.open.reduce((n, p) => n + p.boxes.length, 0));
  const masks = $derived.by(() => {
    void session.version;
    const counts = new Map<string, number>();
    return session.doc.model.items(session.page).map((item: ReviewItem) => {
      const base = isManual(item) ? 'Drawn box' : isPicked(item) ? 'Picked text' : chipLabel(item.finding.category, config.categories.find((c) => c.id === item.finding.category)?.label ?? item.finding.category);
      const n = (counts.get(base) ?? 0) + 1;
      counts.set(base, n);
      return {
        id: item.id,
        name: `${base} ${n}`,
        label: item.label ?? '',
        enabled: item.enabled,
        keepLast: !!item.keepLast,
        canKeep: session.canKeepLast(item.id),
        canCopy: isManual(item) && item.enabled && session.doc.model.pagesWithout(session.page, item.id) > 0,
      };
    });
  });

  const ticked = $derived(found.list.filter((m) => !unticked.has(m.key)));
  const count = $derived(choosing ? ticked.length : openCount);
  const offer = $derived.by(() => {
    void session.version;
    return session.offer;
  });

  function maskFound() {
    session.maskAll(choosing ? ticked.map((m) => ({ page: m.page, boxes: [m.box] })) : found.open);
  }

  $effect(() => {
    const page = session.page;
    hidden = new Set();
    void session.hiddenWords(page).then((ids) => {
      if (page === session.page) hidden = ids;
    });
  });
</script>

<aside class="text-panel" aria-label="Page text" data-testid="text-panel">
  <div class="tabs" role="group" aria-label="Page text views">
    <button type="button" aria-pressed={tab === 'text'} onclick={() => (tab = 'text')}>Text</button>
    <button type="button" aria-pressed={tab === 'labels'} onclick={() => ((tab = 'labels'), session.dismissOffer())}>Masks</button>
  </div>

  {#if tab === 'text'}
    <p class="note">What the app read on page {session.page + 1}. Press a word to mask it, press it again to show it. Shift-press a second word to mask everything in between. The downloaded file holds no text.</p>
    <div class="find">
      <input type="search" bind:value={query} placeholder="Find on all pages" aria-label="Find on all pages" oninput={newSearch} autocomplete="off" spellcheck="false" />
      <button type="button" class="btn btn-outlined" disabled={!count} onclick={maskFound}>Mask {count || ''} {choosing ? 'ticked' : count === 1 ? 'match' : 'matches'}</button>
    </div>
    <p class="note" role="status" data-testid="find-status">
      {#if query.trim().length >= 2}
        {found.total ? `Found ${found.total} on ${found.pages} ${found.pages === 1 ? 'page' : 'pages'}, ${openCount} not masked.` : 'Not found.'}
      {/if}
    </p>
    {#if openCount}
      <label class="choose"><input type="checkbox" bind:checked={choosing} /> Choose matches one by one</label>
      {#if choosing}
        <ul class="matches" data-testid="matches">
          {#each found.list as m (m.key)}
            <li>
              <label>
                <input type="checkbox" checked={!unticked.has(m.key)} onchange={(e) => tickMatch(m.key, e.currentTarget.checked)} />
                <span><b>Page {m.page + 1}:</b> {m.before} <mark>{m.hit}</mark> {m.after}</span>
              </label>
              <button type="button" class="line-btn go" aria-label={`Show match on page ${m.page + 1}`} onclick={() => session.showPlace(m.page, m.box)}>Show</button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
    {#if lines.length}
      <ol class="lines">
        {#each lines as line, i (i)}
          {@const all = line.every((w) => isMasked(w, rects))}
          <li>
            <button type="button" class="line-btn" aria-label={`${all ? 'Show' : 'Mask'} line ${i + 1}`} onclick={() => session.press(line, line)}>{all ? 'Show' : 'Mask'} line</button>
            <span class="words">
              {#each line as w (w.id)}
                <button type="button" class="word" class:hidden-word={hidden.has(w.id)} aria-pressed={isMasked(w, rects)} title={hidden.has(w.id) ? 'Stored in the file but not visible on the page' : undefined} onclick={(e) => session.press([w], line, e.shiftKey)}>{w.text}</button>
              {/each}
            </span>
            {#if offer && offer.line !== null && line.some((w) => w.id === offer.line)}
              <Offer {session} reveal />
            {/if}
          </li>
        {/each}
      </ol>
      {#if hidden.size}<p class="note" data-testid="hidden-note">Words with a dotted outline are stored in the file but cannot be seen on the page.</p>{/if}
    {:else}
      <p class="note">No text was read on this page.</p>
    {/if}
  {:else}
    <p class="note">A label such as [NAME] is written on the mask, so a person or an AI reading the file knows what was there. Do not type the hidden value itself.</p>
    <div class="find">
      <button type="button" class="btn btn-outlined" onclick={() => session.labelAll(true)}>Label all masks</button>
      <button type="button" class="btn btn-outlined" onclick={() => session.labelAll(false)}>Remove labels</button>
    </div>
    {#if masks.length}
      <ul class="label-list">
        {#each masks as m (m.id)}
          <li class:off={!m.enabled}>
            <label>
              <span>{m.name}{m.enabled ? '' : ' (shown)'}</span>
              <input type="text" value={m.label} maxlength={config.redaction.labelMaxLength} placeholder="No label" autocomplete="off" onchange={(e) => session.setLabel(m.id, e.currentTarget.value)} />
            </label>
            {#if m.canKeep}
              <label class="keep"><input type="checkbox" checked={m.keepLast} onchange={(e) => session.setKeepLast(m.id, e.currentTarget.checked)} /> Keep last {config.review.keepLast} visible<span class="visually-hidden"> on {m.name}</span></label>
            {/if}
            {#if m.canCopy}<button type="button" class="line-btn" onclick={() => session.copyToAll(m.id)}>Copy to all pages<span class="visually-hidden">: {m.name}</span></button>{/if}
          </li>
        {/each}
      </ul>
    {:else}
      <p class="note">No masks on this page.</p>
    {/if}
  {/if}
</aside>
