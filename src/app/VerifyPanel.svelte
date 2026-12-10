<script lang="ts">
  import { config } from '../config';
  import { chipLabel } from './format';
  import type { ReviewSession } from './review.svelte';
  import Icon from './Icon.svelte';

  let { session }: { session: ReviewSession } = $props();

  const v = $derived(session.verify);
  const stale = $derived(v.status === 'done' && v.report.version !== session.version);
  const label = (c: string) => (c === 'visible' ? 'Text visible through a mask' : chipLabel(c, config.categories.find((x) => x.id === c)?.label ?? c));
  const STAGE = { building: 'Preparing the file', opening: 'Opening the file', reading: 'Reading it again', analysing: 'Looking for personal info' } as const;
  const failed = $derived(v.status === 'done' ? v.report.checks.filter((c) => !c.ok) : []);
</script>

<section class="verify" data-testid="verify" data-status={v.status} aria-live="polite" aria-label="Double-check result">
  {#if v.status === 'running'}
    <p class="verify-line" role="status">
      <span class="spinner" aria-hidden="true"></span>
      Double-checking{v.background ? ' in the background' : ''}: {STAGE[v.stage]}{v.stage === 'reading' && v.pages > 1 ? ` (page ${Math.min(v.page + 1, v.pages)} of ${v.pages})` : ''}…
    </p>
    <p class="hint">You can keep editing or download at any time.</p>
  {:else if v.status === 'error'}
    <p class="verify-line warn" role="alert"><Icon name="warning" /> {v.message}</p>
  {:else if v.status === 'done'}
    {@const r = v.report}
    {#if stale}
      <p class="verify-line"><Icon name="info" /> You changed the masks after this check. Run Double-check again to check the new file.</p>
    {:else if r.residuals.length === 0 && failed.length === 0}
      <p class="verify-line ok"><Icon name="verified" /> <strong>No personal info found in the output.</strong></p>
    {:else}
      {#if r.residuals.length}
        <p class="verify-line warn">
          <Icon name="warning" />
          <strong>Found {r.residuals.length === 1 ? '1 more thing' : `${r.residuals.length} more things`} in the output.</strong>
        </p>
        <ul class="residuals">
          {#each r.residuals as res (res.id)}
            <li>
              <img src={v.thumbs[res.id]} alt={`${label(res.category)} on page ${res.page + 1}, as it appears in the output`} />
              <span><strong>{label(res.category)}</strong><br />Page {res.page + 1}</span>
            </li>
          {/each}
        </ul>
        <div class="actions">
          <button type="button" class="btn btn-filled" onclick={() => session.maskResiduals()}>Mask these too</button>
          <button type="button" class="btn btn-outlined" onclick={() => session.ignoreResiduals()}>Ignore</button>
        </div>
      {/if}
      {#each failed as c (c.text)}<p class="verify-line warn" role="alert"><Icon name="warning" /> {c.text}</p>{/each}
    {/if}
    {#each session.coverage as w (w.docType)}
      <p class="verify-line warn" data-testid="verify-coverage"><Icon name="warning" /> {w.text}</p>
    {/each}
    {#if r.readable > 0}
      <p class="hint" data-testid="verify-readable">Readable text remains in {r.readable === 1 ? '1 place' : `${r.readable} places`} in the output (printed labels and headings are expected). Look through the preview to be sure none of it is personal.</p>
    {/if}
    {#if v.maskedAdded > 0 && v.maskedAddedVersion === session.version}
      <p class="verify-line ok"><Icon name="check" /> Added {v.maskedAdded === 1 ? '1 mask' : `${v.maskedAdded} masks`}. Your download now includes {v.maskedAdded === 1 ? 'it' : 'them'}.</p>
    {/if}
    {#if r.shown > 0}
      <p class="hint" data-testid="verify-shown">You chose to show {r.shown === 1 ? '1 item' : `${r.shown} items`}. {r.shown === 1 ? 'It was' : 'They were'} not counted as a problem.</p>
    {/if}
    {#if !stale && failed.length === 0}
      <details class="checks">
        <summary>What was checked</summary>
        <ul>
          {#each r.checks as c (c.text)}<li>{c.text}</li>{/each}
          <li>The saved file was read again with a second, more sensitive pass</li>
        </ul>
      </details>
    {/if}
  {/if}
</section>
