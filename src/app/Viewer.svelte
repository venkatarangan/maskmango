<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { config } from '../config';
  import { distance, dragBox, hitTest, isDrag, pinchZoom, type HitTarget } from '../core/review/hit';
  import { isManual, isUserAdded } from '../core/review/model';
  import { drawLabels } from '../core/redact/labels';
  import { chipLabel } from './format';
  import type { ReviewSession } from './review.svelte';
  import Icon from './Icon.svelte';

  let { session }: { session: ReviewSession } = $props();
  const doc = untrack(() => session.doc);

  let viewport: HTMLDivElement;
  let stage: HTMLDivElement;
  let overlay: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let cssWidth = $state(0);

  const size = $derived(doc.size(session.page));
  // Every item's rects on this page, redone whenever the masks change.
  const rects = $derived.by(() => {
    void session.version;
    return doc.rects(session.page);
  });
  const items = $derived.by(() => {
    void session.version;
    return new Map(doc.model.items(session.page).map((i) => [i.id, i]));
  });

  const categoryLabel = (id: string) => chipLabel(id, config.categories.find((c) => c.id === id)?.label ?? id);

  interface Box {
    key: string;
    itemId: number;
    first: boolean;
    manual: boolean;
    drawn: boolean;
    enabled: boolean;
    label: string;
    style: string;
  }

  // One box per rect, in reading order (so Tab follows the page); the first rect of an item takes focus.
  // Stacking is by size instead: smaller boxes, and drawn ones, sit on top and stay reachable.
  const boxes = $derived.by<Box[]>(() => {
    const counts = new Map<string, number>();
    const labels = new Map<number, string>();
    for (const item of items.values()) {
      const base = isManual(item) ? 'Drawn box' : isUserAdded(item) ? 'Picked text' : categoryLabel(item.finding.category);
      const n = (counts.get(base) ?? 0) + 1;
      counts.set(base, n);
      labels.set(item.id, `${base} ${n}`);
    }
    const seen = new Set<number>();
    return rects.map((r, i) => {
      const first = !seen.has(r.itemId);
      seen.add(r.itemId);
      const pct = (v: number, of: number) => `${((v / of) * 100).toFixed(4)}%`;
      return {
        key: `${r.itemId}:${i}`,
        itemId: r.itemId,
        first,
        manual: r.manual,
        drawn: r.manual && !!items.get(r.itemId) && isManual(items.get(r.itemId)!),
        enabled: r.enabled,
        label: labels.get(r.itemId) ?? '',
        style: `left:${pct(r.rect.x, size.width)};top:${pct(r.rect.y, size.height)};width:${pct(r.rect.w, size.width)};height:${pct(r.rect.h, size.height)};z-index:${(r.manual ? 2000 : 1) + Math.round(1000 * (1 - (r.rect.w * r.rect.h) / (size.width * size.height)))}`,
      };
    });
  });

  // ---- drawing the page ----

  let drawToken = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function draw(): Promise<void> {
    const token = ++drawToken;
    const page = session.page;
    const { width, height } = doc.size(page);
    const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
    let w = Math.max(1, Math.min(width, Math.round(cssWidth * dpr)));
    if (w * Math.round((w * height) / width) > config.review.displayMaxPixels) w = Math.floor(Math.sqrt((config.review.displayMaxPixels * width) / height));
    const h = Math.max(1, Math.round((w * height) / width));
    const masked = !session.showOriginal;
    const fills = masked ? doc.maskedRects(page) : [];
    const labels = masked ? doc.labels(page) : [];
    const held = await doc.pages[page].source.get();
    try {
      if (token !== drawToken) return;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(held.bitmap, 0, 0, w, h);
      if (masked) {
        const k = w / width;
        ctx.fillStyle = doc.style.fill;
        for (const r of fills) ctx.fillRect(r.x * k, r.y * k, r.w * k, r.h * k);
        drawLabels(ctx, labels, k);
      }
      canvas.dataset.drawn = `${session.version}:${page}:${masked ? 'masked' : 'original'}`;
    } finally {
      held.release();
    }
  }

  // The masked page is redrawn from the original pixels whenever a mask, the page or the size changes.
  $effect(() => {
    void session.version;
    void session.page;
    void session.showOriginal;
    void session.zoom;
    if (!cssWidth) return;
    clearTimeout(timer);
    timer = setTimeout(() => void draw(), config.review.redrawDebounceMs);
    return () => clearTimeout(timer);
  });

  onMount(() => {
    const ro = new ResizeObserver(() => (cssWidth = stage.clientWidth));
    ro.observe(stage);
    cssWidth = stage.clientWidth;
    return () => ro.disconnect();
  });

  // ---- pointer: taps on masks, drawing new ones, two-finger pan and pinch ----
  // Every pointerdown in Edit mode starts a gesture, wherever it lands (on a mask too). It is a tap until
  // it has moved more than a few screen pixels and a drag after that; a drag draws a box and never
  // toggles the mask it started on. A second finger turns a touch gesture into pan and pinch of the view.

  type Pt = { x: number; y: number };
  interface Gesture {
    id: number;
    startClient: Pt;
    startPage: Pt;
    dragging: boolean;
  }
  let draft = $state<{ a: Pt; b: Pt } | null>(null);
  let gesture: Gesture | null = null;
  const touches = new Map<number, Pt>();
  let pinch: { dist: number; zoom: number; centre: Pt } | null = null;
  let justHandled = false; // the click that follows a pointer gesture was already dealt with

  function toPage(e: PointerEvent | MouseEvent): Pt {
    const r = stage.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * size.width) / r.width, y: ((e.clientY - r.top) * size.height) / r.height };
  }
  const screenToPage = () => size.width / (stage.getBoundingClientRect().width || 1);
  const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const fingers = () => [...touches.values()].slice(0, 2) as [Pt, Pt];

  function endGesture() {
    gesture = null;
    draft = null;
    session.setInteracting(false);
  }

  function down(e: PointerEvent) {
    if (!session.editing) return;
    if (e.target instanceof Element && e.target.closest('.del')) return; // the delete button handles its own click
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try {
      overlay.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointers cannot be captured */
    }
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size >= 2) {
        endGesture();
        const [a, b] = fingers();
        pinch = { dist: distance(a, b), zoom: session.zoom, centre: mid(a, b) };
        session.setInteracting(true);
        e.preventDefault();
        return;
      }
    }
    if (!e.isPrimary || gesture) return;
    gesture = { id: e.pointerId, startClient: { x: e.clientX, y: e.clientY }, startPage: toPage(e), dragging: false };
    session.setInteracting(true);
    e.preventDefault();
  }

  async function updatePinch() {
    if (!pinch) return;
    const [a, b] = fingers();
    const centre = mid(a, b);
    // Pan: the view follows the middle of the two fingers.
    viewport.scrollLeft -= centre.x - pinch.centre.x;
    viewport.scrollTop -= centre.y - pinch.centre.y;
    // Zoom: the page under the middle of the fingers stays under it.
    const steps = config.review.zoomSteps;
    const z = pinchZoom(pinch.zoom, pinch.dist, distance(a, b), steps[0], steps[steps.length - 1]);
    pinch.centre = centre;
    if (Math.abs(z - session.zoom) < 0.01) return;
    const st = stage.getBoundingClientRect();
    const fx = (centre.x - st.left) / st.width;
    const fy = (centre.y - st.top) / st.height;
    session.setZoom(z);
    await tick();
    const now = stage.getBoundingClientRect();
    viewport.scrollLeft += now.left + fx * now.width - centre.x;
    viewport.scrollTop += now.top + fy * now.height - centre.y;
  }

  function move(e: PointerEvent) {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch) {
      if (touches.size >= 2) void updatePinch();
      return;
    }
    if (!gesture || e.pointerId !== gesture.id) return;
    if (!gesture.dragging && isDrag(distance(gesture.startClient, { x: e.clientX, y: e.clientY }), config.review.dragThresholdPx)) gesture.dragging = true;
    if (gesture.dragging) draft = { a: gesture.startPage, b: toPage(e) };
  }

  function up(e: PointerEvent) {
    touches.delete(e.pointerId);
    if (pinch) {
      if (touches.size < 2) pinch = null;
      if (touches.size === 0) session.setInteracting(false);
      return;
    }
    if (!gesture || e.pointerId !== gesture.id) return;
    const g = gesture;
    endGesture();
    justHandled = true;
    setTimeout(() => (justHandled = false), 80);
    const end = toPage(e);
    const k = screenToPage();
    if (g.dragging) {
      const box = dragBox(g.startPage, end, size, config.review.minBoxPx * k);
      const added = box ? doc.model.addManual(session.page, box) : null;
      if (added) session.drew(added.id);
      return;
    }
    // A tap. A finger or pen is bigger than a thin mask, so it reaches a little beyond one; a mouse does not.
    const slop = e.pointerType === 'mouse' ? 0 : config.review.hitSlopPx * k;
    const targets: HitTarget[] = rects.map((r) => ({ id: r.itemId, rect: r.rect, manual: r.manual }));
    // Shift, or "up to another word", means the words; otherwise a mask under the tap wins over them.
    if ((e.shiftKey || session.ranging) && session.tapWord(end.x, end.y, slop, e.shiftKey)) return;
    const id = hitTest(targets, end.x, end.y, slop);
    if (id !== null) session.toggleItem(id);
    else session.tapWord(end.x, end.y, slop, false);
  }

  function cancel(e?: PointerEvent) {
    if (e) touches.delete(e.pointerId);
    if (pinch) {
      if (touches.size < 2) pinch = null;
      if (touches.size === 0) session.setInteracting(false);
      return;
    }
    if (!e || (gesture && e.pointerId === gesture.id)) endGesture();
  }

  // The keyboard's way to a mask: Enter or Space on the focused button (a click without a pointer).
  function boxClick(b: Box) {
    if (justHandled) return;
    session.toggleItem(b.itemId);
  }

  async function deleteBox(itemId: number) {
    const sel = 'button.mask-box';
    const before = [...overlay.querySelectorAll<HTMLElement>(sel)];
    const at = before.findIndex((el) => el.dataset.item === String(itemId));
    session.removeManual(itemId);
    await tick();
    // keep the keyboard user on the page: the next mask, else the previous one, else the page itself
    const after = [...overlay.querySelectorAll<HTMLElement>(sel)];
    (after[Math.min(Math.max(at, 0), after.length - 1)] ?? overlay).focus();
  }

  function boxKey(e: KeyboardEvent, b: Box) {
    if ((e.key === 'Delete' || e.key === 'Backspace') && b.manual) {
      e.preventDefault();
      void deleteBox(b.itemId);
    }
  }

  // ---- keyboard drawing: N, arrows move, Shift+arrows resize, Enter confirms, Escape cancels ----

  function visibleCentre(): { centre: Pt; w: number; h: number } {
    const v = viewport.getBoundingClientRect();
    const st = stage.getBoundingClientRect();
    const left = Math.max(v.left, st.left, 0);
    const right = Math.min(v.right, st.right, window.innerWidth);
    const top = Math.max(v.top, st.top, 0);
    const bottom = Math.min(v.bottom, st.bottom, window.innerHeight);
    const k = size.width / st.width;
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    return { centre: { x: (cx - st.left) * k, y: (cy - st.top) * k }, w: Math.max(40, (right - left) * 0.3) * k, h: Math.max(24, (bottom - top) * 0.08) * k };
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && gesture) {
      endGesture();
      return;
    }
    if (!session.editing || e.defaultPrevented) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && !(t instanceof HTMLInputElement && (t.type === 'checkbox' || t.type === 'radio'))) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (session.keyDraft) {
      const step = config.review.keyboardBoxStepPx * screenToPage();
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (e.key in arrows) {
        const [dx, dy] = arrows[e.key];
        session.nudgeKeyDraft(dx, dy, e.shiftKey);
      } else if (e.key === 'Enter') session.confirmKeyDraft();
      else if (e.key === 'Escape') session.cancelKeyDraft();
      else return;
      e.preventDefault();
      return;
    }
    if (e.key.toLowerCase() === 'n') {
      e.preventDefault();
      const v = visibleCentre();
      session.startKeyDraft(v.centre, { w: v.w, h: v.h });
      overlay.focus({ preventScroll: true });
    }
  }

  // A keyboard box belongs to Edit mode and to its page.
  $effect(() => {
    if (!session.editing || (session.keyDraft && session.keyDraft.page !== session.page)) session.keyDraft = null;
  });
  // ...and the view follows it, so it never moves out of sight.
  $effect(() => {
    if (!session.keyDraft) return;
    void tick().then(() => overlay.querySelector('.kbd')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  });

  const pctStyle = (r: { x: number; y: number; w: number; h: number }) => `left:${(r.x / size.width) * 100}%;top:${(r.y / size.height) * 100}%;width:${(r.w / size.width) * 100}%;height:${(r.h / size.height) * 100}%`;

  const draftStyle = $derived.by(() => {
    if (!draft) return '';
    const x = Math.min(draft.a.x, draft.b.x);
    const y = Math.min(draft.a.y, draft.b.y);
    return `left:${(x / size.width) * 100}%;top:${(y / size.height) * 100}%;width:${(Math.abs(draft.a.x - draft.b.x) / size.width) * 100}%;height:${(Math.abs(draft.a.y - draft.b.y) / size.height) * 100}%`;
  });
</script>

<svelte:window onkeydown={onKey} />

<div class="viewport" class:original={session.showOriginal} data-testid="viewport" bind:this={viewport}>
  <div class="stage" bind:this={stage} data-testid="stage" data-version={session.version} data-page={session.page} style="--zoom:{session.zoom}; aspect-ratio:{size.width} / {size.height}">
    <!-- svelte-ignore a11y_no_interactive_element_to_noninteractive_role -->
    <canvas
      bind:this={canvas}
      data-testid="page-canvas"
      role="img"
      aria-label={session.showOriginal ? `Original page ${session.page + 1}, not masked` : `Masked page ${session.page + 1}`}
    ></canvas>
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      bind:this={overlay}
      class="overlay"
      class:editing={session.editing}
      data-testid="overlay"
      role="group"
      aria-label={session.editing ? `Masks on page ${session.page + 1}` : undefined}
      tabindex="-1"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={cancel}
    >
      {#if !session.showOriginal}
        {#each boxes as b (b.key)}
          {#if session.editing}
            {#if b.first}
              <button
                type="button"
                class="mask-box"
                class:off={!b.enabled}
                class:manual={b.manual}
                style={b.style}
                aria-label={`Mask: ${b.label}`}
                aria-pressed={b.enabled}
                data-item={b.itemId}
                onclick={() => boxClick(b)}
                onkeydown={(e) => boxKey(e, b)}
              ></button>
              <!-- no × on picked words: it would cover the text beside them, where the next tap goes -->
              {#if b.drawn}
                <div class="del-wrap" style={b.style}>
                  <button type="button" class="del" aria-label={`Delete ${b.label}`} onclick={() => deleteBox(b.itemId)}>
                    <Icon name="close" />
                  </button>
                </div>
              {/if}
            {:else}
              <!-- the other lines of a multi-line mask: drawn only; taps are resolved by position, the button above is the control -->
              <div class="mask-box part" class:off={!b.enabled} class:manual={b.manual} style={b.style} data-item={b.itemId} aria-hidden="true"></div>
            {/if}
          {:else if !b.enabled}
            <div class="mask-box off" style={b.style} aria-hidden="true"></div>
          {/if}
        {/each}
      {/if}
      {#if session.highlight && session.highlight.page === session.page}
        {#each session.highlight.rects as r, i (i)}<div class="flash" style={pctStyle(r)} aria-hidden="true"></div>{/each}
      {/if}
      {#if session.keyDraft && session.keyDraft.page === session.page}<div class="mask-box draft kbd" style={pctStyle(session.keyDraft)} data-testid="key-draft" aria-hidden="true"></div>{/if}
      {#if draft}<div class="mask-box draft" style={draftStyle} aria-hidden="true"></div>{/if}
    </div>
  </div>
</div>
