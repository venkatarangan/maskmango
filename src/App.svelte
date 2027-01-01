<script lang="ts">
  import { onMount } from 'svelte';
  import DropZone from './app/DropZone.svelte';
  import SettingsDrawer from './app/SettingsDrawer.svelte';
  import PasswordDialog from './app/PasswordDialog.svelte';
  import Working from './app/Working.svelte';
  import Result from './app/Result.svelte';
  import Icon from './app/Icon.svelte';
  import InstallApp from './app/InstallApp.svelte';
  import { job, submitFile } from './app/job.svelte';
  import { takeSharedFile } from './app/share';
  import { settings } from './app/settings.svelte';
  import { ui } from './app/ui.svelte';
  import { suggestedLanguages } from './core/ocr/languages';

  // A gentle hint when the browser is set to an Indian language. Nothing is downloaded without a tap.
  const suggestion = $derived(suggestedLanguages(typeof navigator === 'undefined' ? [] : navigator.languages, settings.languages)[0]);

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
    <p class="lede intro"><a href="/about/">Mask Mango</a> is a free, open-source tool that automatically masks sensitive information right in your browser.</p>
    <p class="lede">Hide Aadhaar, PAN, passport and Social Security (SSN) numbers, phone numbers, names, addresses, faces and QR codes in photos and PDFs.</p>
    <DropZone />
    {#if suggestion}
      <p class="hint" data-testid="language-hint">
        Your browser is set to {suggestion.name}. To read {suggestion.name} text on documents, add it in
        <button type="button" class="link" onclick={() => (ui.settingsOpen = true)}>Settings</button>.
      </p>
    {/if}
    <p class="privacy">
      <Icon name="lock" />
      <span>Your files never leave your device: no upload, no sign-up, no ads, no tracking.</span>
    </p>
    <InstallApp />
    <p class="hint">Check the result, tap a word or search to hide more, label the masks or keep a number’s last 4 digits, then download a copy under a random file name.</p>
    <div class="home-note">
      <p class="why">
        <q>I wanted a simple way to hide those details before sharing the file.</q>
        <span class="who">— Venkatarangan Thirumalai · <a href="/about/#why">Why I built it</a></span>
      </p>
      <p class="more">
        If you liked Mask Mango, you may also like my free PDF tool
        <a href="https://pdf.mangoidiots.com/" target="_blank" rel="noopener">PDF Mango<span class="visually-hidden"> (opens in a new tab)</span></a>
      </p>
    </div>
  </div>
{/if}

<PasswordDialog />
<SettingsDrawer />
