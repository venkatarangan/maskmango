<script lang="ts">
  import { config } from '../config';
  import { formatBytes } from './format';
  import { validateFile, type FileKind } from './validate';
  import Icon from './Icon.svelte';

  const accept = [...config.limits.imageTypes, ...config.limits.pdfTypes].join(',');
  const maxMB = config.limits.maxFileBytes / 1024 / 1024;

  let input: HTMLInputElement;
  let over = $state(false);
  let picked = $state<{ name: string; size: number; type: string; kind: FileKind } | null>(null);
  let error = $state('');

  // Phase 0: only validate and show what was added. Processing starts in Phase 1.
  function take(files: FileList | null | undefined) {
    picked = null;
    error = '';
    if (!files?.length) return;
    if (files.length > 1) {
      error = 'Add one file at a time.';
      return;
    }
    const file = files[0];
    const check = validateFile(file);
    if (check.ok) picked = { name: file.name, size: file.size, type: check.mime, kind: check.kind };
    else error = check.message;
  }

  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;

  function onDragOver(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault(); // allow the drop, anywhere on the page
    over = true;
  }
  function onDragLeave(e: DragEvent) {
    if (e.relatedTarget === null) over = false; // left the window
  }
  function onDrop(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault(); // never let the browser open the file instead
    over = false;
    take(e.dataTransfer?.files);
  }
  function onPick() {
    take(input.files);
    input.value = ''; // so choosing the same file again still fires
  }
</script>

<svelte:window ondragover={onDragOver} ondragleave={onDragLeave} ondrop={onDrop} />

<section class="dropzone" class:over aria-labelledby="drop-title">
  <Icon name="upload" />
  <h1 id="drop-title">Drop a photo or PDF here</h1>
  <button type="button" class="btn btn-filled" onclick={() => input.click()}>Choose file</button>
  <input bind:this={input} type="file" {accept} hidden onchange={onPick} />
  <p class="hint">JPEG, PNG, WebP or PDF · up to {maxMB} MB · up to {config.limits.maxPages} pages</p>
</section>

<div aria-live="polite" class="status">
  {#if error}
    <p class="error" role="alert">{error}</p>
  {:else if picked}
    <p class="picked" data-testid="picked">
      <strong>{picked.name}</strong><br />
      {picked.kind === 'pdf' ? 'PDF' : 'Image'} · {picked.type} · {formatBytes(picked.size)}<br />
      Ready for the next step. Masking arrives in a later version.
    </p>
  {/if}
</div>
