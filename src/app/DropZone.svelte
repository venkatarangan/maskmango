<script lang="ts">
  import { config } from '../config';
  import { job, submitFile } from './job.svelte';
  import Icon from './Icon.svelte';

  const accept = [...config.limits.imageTypes, ...config.limits.pdfTypes].join(',');
  const maxMB = config.limits.maxFileBytes / 1024 / 1024;
  // The camera button only makes sense on phones and tablets (a touch-first pointer).
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

  let input: HTMLInputElement;
  let camera = $state<HTMLInputElement>();
  let over = $state(false);

  function take(files: FileList | null | undefined) {
    if (!files?.length) return;
    if (files.length > 1) {
      job.error = 'Add one file at a time.';
      return;
    }
    void submitFile(files[0]);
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
  function onPick(el: HTMLInputElement) {
    take(el.files);
    el.value = ''; // so choosing the same file again still fires
  }
</script>

<svelte:window ondragover={onDragOver} ondragleave={onDragLeave} ondrop={onDrop} />

<section class="dropzone" class:over aria-labelledby="drop-title">
  <Icon name="upload" />
  <h1 id="drop-title">Drop a photo or PDF here</h1>
  <div class="actions">
    <button type="button" class="btn btn-filled" onclick={() => input.click()}>Choose file</button>
    {#if touch}
      <button type="button" class="btn btn-outlined" onclick={() => camera?.click()}><Icon name="camera" /> Take photo</button>
    {/if}
  </div>
  <input bind:this={input} type="file" {accept} hidden onchange={() => onPick(input)} />
  {#if touch}<input bind:this={camera} type="file" accept="image/*" capture="environment" hidden onchange={() => onPick(camera!)} />{/if}
  <p class="hint">JPEG, PNG, WebP or PDF · up to {maxMB} MB · up to {config.limits.maxPages} pages · you can also paste with Ctrl+V</p>
</section>

<div aria-live="polite" class="status">
  {#if job.error}
    <p class="error" role="alert">{job.error}</p>
  {/if}
</div>
