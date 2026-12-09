<script lang="ts">
  import { onMount } from 'svelte';
  import DropZone from './app/DropZone.svelte';
  import SettingsDrawer from './app/SettingsDrawer.svelte';
  import PasswordDialog from './app/PasswordDialog.svelte';
  import Working from './app/Working.svelte';
  import Result from './app/Result.svelte';
  import Icon from './app/Icon.svelte';
  import { job, submitFile } from './app/job.svelte';
  import { takeSharedFile } from './app/share';

  // Ctrl/Cmd+V with an image or file on the clipboard.
  function onPaste(e: ClipboardEvent) {
    if (job.phase === 'working') return;
    const file = [...(e.clipboardData?.files ?? [])][0];
    if (!file) return;
    e.preventDefault();
    void submitFile(file);
  }

  onMount(() => {
    void takeSharedFile().then((file) => file && submitFile(file));
    // Make OCR work offline: fetch the files this browser needs once the page is idle, so the service worker caches them.
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 1500));
    idle(() => void import('./core/ocr').then((m) => m.warmOcrCache()));
  });
</script>

<svelte:window onpaste={onPaste} />

{#if job.phase === 'working'}
  <Working />
{:else if job.phase === 'done' && job.result}
  {#key job.result}<Result result={job.result} />{/key}
{:else}
  <div class="home">
    <p class="lede">Hide Aadhaar, PAN, passport numbers, phone numbers, names and addresses in photos and PDFs.</p>
    <DropZone />
    <p class="privacy">
      <Icon name="lock" />
      <span>Your files never leave your device: no upload, no sign-up, no ads, no tracking.</span>
    </p>
  </div>
{/if}

<PasswordDialog />
<SettingsDrawer />
