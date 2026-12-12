<!-- Advanced editing: the text read from the page, to mask by word, line or search, and labels for the masks. -->
<script lang="ts">
  import { config } from '../config';
  import { isManual, isPicked, type ReviewItem } from '../core/review/model';
  import { isMasked, textLines } from '../core/review/text';
  import { chipLabel } from './format';
  import type { ReviewSession } from './review.svelte';

  let { session }: { session: ReviewSession } = $props();

  let tab = $state<'text' | 'labels'>('text');
  let query = $state('');
  let hidden = $state<Set<number>>(new Set());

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
      return { id: item.id, name: `${base} ${n}`, label: item.label ?? '', enabled: item.enabled };
    });
  });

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
    <button type="button" aria-pressed={tab === 'labels'} onclick={() => (tab = 'labels')}>Labels</button>
  </div>

  {#if tab === 'text'}
    <p class="note">What the app read on page {session.page + 1}. Press a word to mask it, press it again to show it. The downloaded file holds no text.</p>
    <div class="find">
      <input type="search" bind:value={query} placeholder="Find on all pages" aria-label="Find on all pages" autocomplete="off" spellcheck="false" />
      <button type="button" class="btn btn-outlined" disabled={!openCount} onclick={() => session.maskAll(found.open)}>Mask {openCount || ''} {openCount === 1 ? 'match' : 'matches'}</button>
    </div>
    <p class="note" role="status" data-testid="find-status">
      {#if query.trim().length >= 2}
        {found.total ? `Found ${found.total} on ${found.pages} ${found.pages === 1 ? 'page' : 'pages'}, ${openCount} not masked.` : 'Not found.'}
      {/if}
    </p>
    {#if lines.length}
      <ol class="lines">
        {#each lines as line, i (i)}
          {@const all = line.every((w) => isMasked(w, rects))}
          <li>
            <button type="button" class="line-btn" aria-label={`${all ? 'Show' : 'Mask'} line ${i + 1}`} onclick={() => session.toggleWords(line)}>{all ? 'Show' : 'Mask'} line</button>
            <span class="words">
              {#each line as w (w.id)}
                <button type="button" class="word" class:hidden-word={hidden.has(w.id)} aria-pressed={isMasked(w, rects)} title={hidden.has(w.id) ? 'Stored in the file but not visible on the page' : undefined} onclick={() => session.toggleWords([w])}>{w.text}</button>
              {/each}
            </span>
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
          </li>
        {/each}
      </ul>
    {:else}
      <p class="note">No masks on this page.</p>
    {/if}
  {/if}
</aside>
