<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { config } from '../config';
  import type { ProcessResult } from '../core/pipeline';
  import { chipLabel, maskedSummary } from './format';
  import { startOver } from './job.svelte';
  import Icon from './Icon.svelte';

  let { result: input }: { result: ProcessResult } = $props();
  // A new result remounts this view (see App.svelte), so the initial value is the one we want.
  const result = untrack(() => input);

  // Object URLs for the preview and the download. All are revoked when this view goes away (Start over).
  const urls: string[] = [];
  const url = (blob: Blob) => {
    const u = URL.createObjectURL(blob);
    urls.push(u);
    return u;
  };
  const maskedUrls = result.pages.map((p) => url(p.masked));
  const originalUrls: (string | undefined)[] = [];
  const downloadUrl = url(result.output);
  onDestroy(() => urls.forEach((u) => URL.revokeObjectURL(u)));

  let page = $state(0);
  let showOriginal = $state(false);
  const multi = result.pages.length > 1;

  const src = $derived(showOriginal ? (originalUrls[page] ??= url(result.pages[page].original)) : maskedUrls[page]);
  const label = (id: string) => chipLabel(id, config.categories.find((c) => c.id === id)?.label ?? id);

  const shareFile = new File([result.output], result.outputName, { type: result.output.type });
  const canShare = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [shareFile] });
  let shareError = $state('');
  async function share() {
    shareError = '';
    try {
      await navigator.share({ files: [shareFile], title: result.outputName });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') shareError = 'Sharing did not work on this device. Use Download instead.';
    }
  }
</script>

<section class="result" aria-labelledby="result-title">
  <h1 id="result-title">Your masked {result.kind === 'pdf' ? 'PDF' : 'photo'} is ready</h1>
  <p class="filename">{result.outputName}</p>

  <div class="summary" data-testid="summary">
    {#if result.total > 0}
      <p><strong>{maskedSummary(result.total)}:</strong></p>
      <ul class="chips">
        {#each result.counts as c (c.category)}
          <li class="chip">{label(c.category)} {c.count}</li>
        {/each}
      </ul>
    {:else}
      <p><strong>No personal info was found.</strong> Check the preview before you share it: detection is best effort.</p>
    {/if}
  </div>

  <div class="preview" class:original={showOriginal}>
    <img {src} alt={showOriginal ? `Original page ${page + 1}, not masked` : `Masked page ${page + 1}`} />
    {#if showOriginal}<span class="badge" role="status">Original, not masked</span>{/if}
  </div>

  <div class="toolbar">
    {#if multi}
      <div class="pager" role="group" aria-label="Pages">
        <button type="button" class="icon-btn" aria-label="Previous page" disabled={page === 0} onclick={() => page--}><Icon name="prev" /></button>
        <span aria-live="polite">Page {page + 1} of {result.pages.length}</span>
        <button type="button" class="icon-btn" aria-label="Next page" disabled={page === result.pages.length - 1} onclick={() => page++}><Icon name="next" /></button>
      </div>
    {/if}
    <label class="switch">
      <input type="checkbox" role="switch" bind:checked={showOriginal} />
      <span>Show original</span>
    </label>
  </div>

  {#each result.notes as note (note)}<p class="hint">{note}</p>{/each}

  <div class="actions">
    <a class="btn btn-filled" href={downloadUrl} download={result.outputName}><Icon name="download" /> Download</a>
    {#if canShare}<button type="button" class="btn btn-outlined" onclick={share}><Icon name="share" /> Share</button>{/if}
    <button type="button" class="btn btn-outlined" onclick={startOver}>Start over</button>
  </div>
  {#if shareError}<p class="error" role="alert">{shareError}</p>{/if}

  <p class="hint">Detection is best effort. Always look through the preview before you share the file. The download is the masked version only.</p>
</section>
