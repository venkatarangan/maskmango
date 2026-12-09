<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { config } from '../config';
  import { dragBox, hitTest, type HitTarget } from '../core/review/hit';
  import { isManual } from '../core/review/model';
  import { chipLabel } from './format';
  import type { ReviewSession } from './review.svelte';
  import Icon from './Icon.svelte';

  let { session }: { session: ReviewSession } = $props();
  const doc = untrack(() => session.doc);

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
      const base = isManual(item) ? 'Drawn box' : categoryLabel(item.finding.category);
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

  // ---- pointer: taps near a mask, and drawing new ones ----

  type Pt = { x: number; y: number };
  let draft = $state<{ a: Pt; b: Pt } | null>(null);
  let activePointer: number | null = null;

  function toPage(e: PointerEvent | MouseEvent): Pt {
    const r = stage.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * size.width) / r.width, y: ((e.clientY - r.top) * size.height) / r.height };
  }
  const screenToPage = () => size.width / (stage.getBoundingClientRect().width || 1);

  function down(e: PointerEvent) {
    if (!session.editing || e.target !== overlay || !e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    activePointer = e.pointerId;
    try {
      overlay.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointers cannot be captured */
    }
    const p = toPage(e);
    draft = { a: p, b: p };
    e.preventDefault();
  }
  function move(e: PointerEvent) {
    if (draft && e.pointerId === activePointer) draft = { a: draft.a, b: toPage(e) };
  }
  function up(e: PointerEvent) {
    if (!draft || e.pointerId !== activePointer) return;
    const box = dragBox(draft.a, toPage(e), size, config.review.minBoxPx * screenToPage());
    const wasTap = Math.hypot(draft.a.x - toPage(e).x, draft.a.y - toPage(e).y) < config.review.minBoxPx * screenToPage();
    draft = null;
    activePointer = null;
    if (box) {
      doc.model.addManual(session.page, box);
    } else if (wasTap) {
      // A tap beside a mask (a finger is bigger than a thin box): the nearest mask within reach.
      const targets: HitTarget[] = rects.map((r) => ({ id: r.itemId, rect: r.rect, manual: r.manual }));
      const id = hitTest(targets, toPage(e).x, toPage(e).y, config.review.hitSlopPx * screenToPage());
      if (id !== null) session.toggleItem(id);
    }
  }
  function cancel() {
    draft = null;
    activePointer = null;
  }

  function boxKey(e: KeyboardEvent, b: Box) {
    if ((e.key === 'Delete' || e.key === 'Backspace') && b.manual) {
      e.preventDefault();
      session.removeManual(b.itemId);
      // keep the keyboard user on the page rather than on a button that no longer exists
      overlay.focus();
    }
  }

  const draftStyle = $derived.by(() => {
    if (!draft) return '';
    const x = Math.min(draft.a.x, draft.b.x);
    const y = Math.min(draft.a.y, draft.b.y);
    return `left:${(x / size.width) * 100}%;top:${(y / size.height) * 100}%;width:${(Math.abs(draft.a.x - draft.b.x) / size.width) * 100}%;height:${(Math.abs(draft.a.y - draft.b.y) / size.height) * 100}%`;
  });
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && draft && cancel()} />

<div class="viewport" class:original={session.showOriginal} data-testid="viewport">
  <div class="stage" bind:this={stage} data-testid="stage" style="--zoom:{session.zoom}; aspect-ratio:{size.width} / {size.height}">
    <!-- svelte-ignore a11y_no_interactive_element_to_noninteractive_role -->
    <canvas
      bind:this={canvas}
      data-testid="page-canvas"
      role="img"
      aria-label={session.showOriginal ? `Original page ${session.page + 1}, not masked` : `Masked page ${session.page + 1}`}
    ></canvas>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      bind:this={overlay}
      class="overlay"
      class:editing={session.editing}
      data-testid="overlay"
      tabindex="-1"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={cancel}
    >
      {#if !session.showOriginal}
        {#each boxes as b (b.key)}
          {#if session.editing}
            <button
              type="button"
              class="mask-box"
              class:off={!b.enabled}
              class:manual={b.manual}
              style={b.style}
              aria-label={`Mask: ${b.label}`}
              aria-pressed={b.enabled}
              tabindex={b.first ? 0 : -1}
              aria-hidden={b.first ? undefined : 'true'}
              data-item={b.itemId}
              onclick={() => session.toggleItem(b.itemId)}
              onkeydown={(e) => boxKey(e, b)}
            ></button>
            {#if b.manual && b.first}
              <div class="del-wrap" style={b.style}>
                <button type="button" class="del" aria-label={`Delete ${b.label}`} onclick={() => session.removeManual(b.itemId)}>
                  <Icon name="close" />
                </button>
              </div>
            {/if}
          {:else if !b.enabled}
            <div class="mask-box off" style={b.style} aria-hidden="true"></div>
          {/if}
        {/each}
      {/if}
      {#if draft}<div class="mask-box draft" style={draftStyle} aria-hidden="true"></div>{/if}
    </div>
  </div>
</div>
