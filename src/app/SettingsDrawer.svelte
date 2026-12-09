<script lang="ts">
  import { onMount } from 'svelte';
  import { config, type DpiMode } from '../config';
  import { probeVision, type VisionCapabilities } from '../core/capabilities';
  import { languageBytes, optionalLanguages } from '../core/ocr/languages';
  import { formatBytes } from './format';
  import { persist, resetSettings, settings } from './settings.svelte';
  import { ui } from './ui.svelte';
  import Icon from './Icon.svelte';

  let dialog: HTMLDialogElement;
  let vision = $state<VisionCapabilities | null>(null);
  onMount(() => void probeVision().then((v) => (vision = v)));

  /** What the QR / face rows say about how the feature runs here (spec B3). Null = nothing to show. */
  function note(id: string): string | null {
    if (!vision) return null;
    if (id === 'qr') return vision.qr === 'builtin' ? 'Built-in' : vision.qr === 'downloaded' ? 'Downloaded' : 'Not available';
    if (id === 'face' || id === 'vehicle_plate') return vision.face === 'ready' ? 'Ready' : null;
    return null;
  }
  const hidden = (id: string) => (id === 'face' || id === 'vehicle_plate') && vision?.face === 'unsupported';
  const picked = $derived(languageBytes(settings.languages));

  $effect(() => {
    if (ui.settingsOpen && !dialog.open) dialog.showModal();
    else if (!ui.settingsOpen && dialog.open) dialog.close();
  });

  const defaultOn = config.categories.filter((c) => c.defaultOn);
  const optional = config.categories.filter((c) => !c.defaultOn);
  const presets = config.output.pdf.presets;
  const dpiChoices: [DpiMode, string][] = [
    ['original', 'Same as original'],
    ['small', `Small (${presets.small} DPI)`],
    ['medium', `Medium (${presets.medium} DPI)`],
    ['large', `Large (${presets.large} DPI)`],
  ];
</script>

<dialog
  bind:this={dialog}
  class="drawer"
  aria-labelledby="settings-title"
  onclose={() => (ui.settingsOpen = false)}
  onclick={(e) => e.target === dialog && (ui.settingsOpen = false)}
>
  <div class="drawer-inner">
    <header>
      <h2 id="settings-title">Settings</h2>
      <button type="button" class="icon-btn" aria-label="Close settings" onclick={() => (ui.settingsOpen = false)}>
        <Icon name="close" />
      </button>
    </header>

    <!-- change events bubble up from every control, so one handler saves them all -->
    <div class="body" onchange={persist}>
      <fieldset>
        <h3>What to hide</h3>
        {#each defaultOn as c (c.id)}
          {#if !hidden(c.id)}
            <label class="row">
              <span>{c.label}{#if note(c.id)} <small class="engine" data-testid="engine-{c.id}">{note(c.id)}</small>{/if}</span>
              <input type="checkbox" bind:checked={settings.categories[c.id]} />
            </label>
          {/if}
        {/each}
      </fieldset>

      <fieldset>
        <h3>Also hide (optional)</h3>
        {#each optional as c (c.id)}
          <label class="row"><span>{c.label}</span><input type="checkbox" bind:checked={settings.categories[c.id]} /></label>
        {/each}
      </fieldset>

      <fieldset data-testid="languages">
        <h3>Document languages</h3>
        <label class="row"><span>English <small class="engine">Always on</small></span><input type="checkbox" checked disabled /></label>
        {#each optionalLanguages as l (l.code)}
          <label class="row">
            <span lang={l.code === 'urd' ? 'ur' : undefined}>{l.name} <small class="engine">{l.native} · {formatBytes(l.bytes)}</small></span>
            <input type="checkbox" value={l.code} bind:group={settings.languages} data-testid="lang-{l.code}" />
          </label>
        {/each}
        <p class="note">
          {#if settings.languages.length}
            Downloads {formatBytes(picked)} the first time you hide something in a document, then works offline.
          {:else}
            Each language is a one-time download, used only when you pick it. Your files are still never uploaded.
          {/if}
        </p>
      </fieldset>

      <fieldset>
        <h3>Look</h3>
        <label class="row">
          <span>Fill colour</span>
          <select bind:value={settings.fill}>
            <option value={config.redaction.fillChoices.darkGrey}>Dark grey</option>
            <option value={config.redaction.fillChoices.black}>Black</option>
          </select>
        </label>
        <label class="row">
          <span>Noise</span>
          <select bind:value={settings.noise}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </label>
        <label class="row">
          <span>Padding: {Math.round(settings.paddingRatio * 100)}%</span>
          <input type="range" min="0" max="0.4" step="0.05" bind:value={settings.paddingRatio} />
        </label>
      </fieldset>

      <fieldset>
        <h3>Output</h3>
        <label class="row">
          <span>PDF resolution</span>
          <select bind:value={settings.dpiMode}>
            {#each dpiChoices as [value, label] (value)}<option {value}>{label}</option>{/each}
          </select>
        </label>
        <p class="note">Photos are saved in their original format. PDFs are rebuilt from the masked pages.</p>
      </fieldset>

      <fieldset>
        <h3>Checking</h3>
        <label class="row"><span>Double-check automatically</span><input type="checkbox" bind:checked={settings.autoVerify} /></label>
      </fieldset>
    </div>

    <footer>
      <button type="button" class="btn btn-outlined" onclick={resetSettings}><Icon name="reset" /> Reset to defaults</button>
    </footer>
  </div>
</dialog>
