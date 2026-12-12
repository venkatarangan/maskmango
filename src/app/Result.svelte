<script lang="ts">
  import Offer from './Offer.svelte';
  import { onDestroy, untrack } from 'svelte';
  import { config } from '../config';
  import type { ProcessResult } from '../core/pipeline';
  import { chipLabel, maskedSummary } from './format';
  import { startOver } from './job.svelte';
  import { ReviewSession } from './review.svelte';
  import { ui } from './ui.svelte';
  import Icon from './Icon.svelte';
  import Viewer from './Viewer.svelte';
  import VerifyPanel from './VerifyPanel.svelte';
  import TextPanel from './TextPanel.svelte';

  let { result: input }: { result: ProcessResult } = $props();
  // A new result remounts this view (see App.svelte), so the initial value is the one we want.
  const session = untrack(() => new ReviewSession(input));
  const result = session.result;
  onDestroy(() => session.dispose());

  const model = session.doc.model;
  const multi = session.pageCount > 1;
  const chips = $derived.by(() => {
    void session.version;
    return model.chips();
  });
  const masked = $derived.by(() => {
    void session.version;
    return model.maskedCount;
  });
  const total = $derived.by(() => {
    void session.version;
    return model.totalCount;
  });
  const canUndo = $derived.by(() => {
    void session.version;
    return model.canUndo;
  });
  const canRedo = $derived.by(() => {
    void session.version;
    return model.canRedo;
  });
  // Leaving Edit mode lets a phone start the background build it put off.
  $effect(() => {
    if (!session.edit) session.resumePrebuild();
  });
  const label = (key: string) => chipLabel(key, config.categories.find((c) => c.id === key)?.label ?? key);

  const offer = $derived.by(() => {
    void session.version;
    return session.offer;
  });

  // The Edit button turns into Commit while editing: pressing it again ends Edit mode (the edits are already applied).
  function toggleEdit() {
    session.edit = !session.edit;
    session.announce(session.edit ? 'Edit mode on. Press Commit when you are done.' : 'Edits committed. Edit mode off.');
  }

  // Keyboard: E toggles Edit, Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z (or Ctrl+Y) redoes.
  function onKey(e: KeyboardEvent) {
    if (ui.settingsOpen || e.defaultPrevented) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && !(t instanceof HTMLInputElement && (t.type === 'checkbox' || t.type === 'radio'))) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) session.redo();
      else session.undo();
    } else if (mod && key === 'y') {
      e.preventDefault();
      session.redo();
    } else if (!mod && !e.altKey && key === 'e') {
      e.preventDefault();
      toggleEdit();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<section class="result review" class:split={session.textOpen} aria-labelledby="result-title">
  <h1 id="result-title">Your masked {result.kind === 'pdf' ? 'PDF' : 'photo'} is ready</h1>
  <p class="filename">{session.fileName}</p>

  <div class="summary" data-testid="summary">
    {#if total === 0}
      <p><strong>No personal info was found.</strong> Check the preview before you share it: detection is best effort. Press Edit to draw a mask yourself.</p>
    {:else}
      <p><strong>{masked === 0 ? 'Nothing is masked right now' : maskedSummary(masked)}:</strong></p>
      <ul class="chips">
        {#each chips as c (c.key)}
          <li>
            <button type="button" class="chip" class:off={c.on === 0} class:some={c.on > 0 && c.on < c.count} aria-pressed={c.on > 0} title={c.on === 0 ? 'Masking is off for these. Click to mask them.' : 'Click to show these instead of masking them.'} onclick={() => model.toggleChip(c.key)}>
              {label(c.key)} {c.count}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    {#each session.coverage as w (w.docType)}
      <p class="verify-line warn" role="status" data-testid="coverage-warning"><Icon name="warning" /> {w.text}</p>
    {/each}
  </div>

  <div class="toolbar">
    {#if multi}
      <div class="pager" role="group" aria-label="Pages">
        <button type="button" class="icon-btn" aria-label="Previous page" disabled={session.page === 0} onclick={() => session.goto(session.page - 1)}><Icon name="prev" /></button>
        <span aria-live="polite">Page {session.page + 1} of {session.pageCount}</span>
        <button type="button" class="icon-btn" aria-label="Next page" disabled={session.page === session.pageCount - 1} onclick={() => session.goto(session.page + 1)}><Icon name="next" /></button>
      </div>
    {/if}
    <label class="switch">
      <input type="checkbox" role="switch" bind:checked={session.showOriginal} />
      <span>Show original</span>
    </label>
    <button type="button" class="btn edit-btn" class:committing={session.edit} title={session.edit ? 'Finish editing (E)' : 'Edit the masks (E)'} aria-keyshortcuts="E" data-testid="edit-toggle" onclick={toggleEdit}>
      <Icon name={session.edit ? 'check' : 'edit'} />
      {session.edit ? 'Commit' : 'Edit'}
    </button>
    <button type="button" class="btn btn-outlined text-btn" aria-pressed={session.textOpen} title="Advanced editing: see the text of each page, pick what to mask and label masks" data-testid="text-toggle" onclick={() => (session.textOpen = !session.textOpen)}>
      {session.textOpen ? 'Close page text' : 'Page text'}
    </button>
  </div>

  <div class="toolbar tools" role="toolbar" aria-label="Editing and zoom">
    <button type="button" class="icon-btn" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onclick={() => session.undo()}><Icon name="undo" /></button>
    <button type="button" class="icon-btn" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onclick={() => session.redo()}><Icon name="redo" /></button>
    <span class="sep" aria-hidden="true"></span>
    <button type="button" class="icon-btn" aria-label="Zoom out" disabled={session.zoom <= config.review.zoomSteps[0]} onclick={() => session.zoomOut()}><Icon name="zoomOut" /></button>
    <span class="zoom" aria-live="polite" data-testid="zoom">{Math.round(session.zoom * 100)}%</span>
    <button type="button" class="icon-btn" aria-label="Zoom in" disabled={session.zoom >= config.review.zoomSteps[config.review.zoomSteps.length - 1]} onclick={() => session.zoomIn()}><Icon name="zoomIn" /></button>
    <button type="button" class="icon-btn" aria-label="Fit to width" disabled={session.zoom === 1} onclick={() => session.fit()}><Icon name="fit" /></button>
  </div>

  {#if session.editing}
    <p class="hint edit-hint" role="status">
      Edit mode: tap a mask to show it (dashed outline), tap again to mask it, or tap a word to mask it. Drag to draw a mask, even on another. Two fingers scroll and zoom. Keys: N for a new box, arrows move it, Shift resizes, Enter keeps, Escape cancels. Press Commit (or E) when done.
    </p>
  {/if}

  <div class="review-body">
    <div class="preview">
      <Viewer {session} />
      {#if session.showOriginal}<span class="badge" role="status">Original, not masked</span>{/if}
    </div>
    {#if session.textOpen}<TextPanel {session} />{/if}
  </div>

  {#if result.sceneKind}<p class="hint" data-testid="photo-mode">Photo mode: faces, number plates and small text on signs were searched for as well. Check the preview, since far-away or blurred ones can be missed.</p>{/if}
  {#each result.notes as note (note)}<p class="hint">{note}</p>{/each}

  <p class="visually-hidden" role="status">{offer?.message ?? ''}</p>

  <div class="actions" data-testid="actions" data-prepared={session.prepared}>
    <!-- the panel shows the offer under the line it is about; here when there is no such line on screen -->
    {#if offer && (!session.textOpen || offer.line === null)}<Offer {session} />{/if}
    <label class="switch name-choice" title="The original file name may hold personal details">
      <input type="checkbox" bind:checked={session.useRandomName} />
      <span>Random file name</span>
    </label>
    <button type="button" class="btn btn-filled" disabled={session.busy === 'download'} aria-busy={session.busy === 'download'} onclick={() => session.download()}>
      <Icon name="download" /> {session.busy === 'download' ? (session.updating ? 'Updating…' : 'Preparing…') : 'Download'}
    </button>
    {#if session.canShare}
      {#if session.shareReady}
        <button type="button" class="btn btn-filled" onclick={() => session.shareNow()}><Icon name="share" /> Share now</button>
      {:else}
        <button type="button" class="btn btn-outlined" disabled={session.busy === 'share'} aria-busy={session.busy === 'share'} onclick={() => session.share()}>
          <Icon name="share" /> {session.busy === 'share' ? (session.updating ? 'Updating…' : 'Preparing…') : 'Share'}
        </button>
      {/if}
    {/if}
    <button type="button" class="btn btn-outlined" disabled={session.verify.status === 'running'} onclick={() => session.runVerify()}><Icon name="verified" /> Double-check</button>
    <button type="button" class="btn btn-outlined" onclick={startOver}>Start over</button>
  </div>
  {#if session.error}<p class="error" role="alert">{session.error}</p>{/if}

  <VerifyPanel {session} />

  <!-- what screen readers are told about each change (toggle, draw, delete, undo, redo) -->
  <div class="visually-hidden" role="status" aria-live="polite" aria-atomic="true" data-testid="announcer">{session.announcement}</div>

  <p class="hint">Detection is best effort. Always look through the preview before you share the file. The download is the masked version only.</p>
</section>
