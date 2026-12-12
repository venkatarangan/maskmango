// The result screen's state: which page and zoom, Edit on or off, the double-check, downloads. The
// review model itself (masks, undo) lives in core/review and knows nothing about Svelte; this class
// mirrors its version into a $state so components redraw.
import { config } from '../config';
import type { ProcessResult } from '../core/pipeline';
import { CancelledError } from '../core/load/errors';
import type { ReviewDocument } from '../core/review/document';
import { announceChange, pageToShow } from '../core/review/describe';
import { moveBox, resizeBox } from '../core/review/hit';
import { isManual, isPicked, type LastChange, type ReviewItem } from '../core/review/model';
import { findMatches, isBlank, isMasked, joinRun, letterCount, planToggle, rangeLines, textLines, wordAt } from '../core/review/text';
import { keepCutFor } from '../core/review/rects';
import { defaultLabel } from '../core/redact/labels';
import { createCanvas, context2d, releaseCanvas } from '../core/canvas';
import { unionBox } from '../core/detect/text';
import type { BBox, Word } from '../core/detect/types';
import type { IntRect } from '../core/redact';
import { chipLabel } from './format';
import { residualFindings, type Residual, type VerifyReport, type VerifyStage } from '../core/verify';
import { coverageWarnings, type CoverageWarning } from '../core/verify/coverage';
import { persist, settings } from './settings.svelte';
import { randomFileName } from '../core/export/filename';

export type VerifyState =
  | { status: 'idle' }
  | { status: 'running'; stage: VerifyStage; page: number; pages: number; background: boolean }
  | { status: 'done'; report: VerifyReport; thumbs: Record<number, string>; maskedAdded: number; maskedAddedVersion: number }
  | { status: 'error'; message: string };

/** What was just done by pressing or drawing, and what more can be done with it. */
type Pick =
  | { kind: 'words'; page: number; words: Word[]; anchor: Word; done: number; ranging: boolean }
  | { kind: 'range'; page: number; anchor: Word; count: number }
  | { kind: 'box'; page: number; id: number; done: number };

export interface Offer {
  message: string;
  /** The word under whose line the panel shows the offer; null for a drawn box. */
  line: number | null;
  /** Label of the button that applies the same elsewhere, when there is something to apply. */
  button: string | null;
  /** "Mask up to another word" can be offered. */
  canRange: boolean;
}

/** One place a search found that is not masked yet. */
export interface Match {
  key: string;
  page: number;
  box: BBox;
  before: string;
  hit: string;
  after: string;
}

export class ReviewSession {
  readonly doc: ReviewDocument;
  readonly result: ProcessResult;
  /** Bumped on every change to the masks (including undo and redo). */
  version = $state(0);
  page = $state(0);
  zoom = $state(1);
  edit = $state(false);
  showOriginal = $state(false);
  /** The page-text view (advanced editing) is open. */
  textOpen = $state(false);
  verify = $state<VerifyState>({ status: 'idle' });
  busy = $state<'download' | 'share' | null>(null);
  /** True while a file is being rebuilt because an edit landed during the build ("Updating..."). */
  updating = $state(false);
  error = $state('');
  /** The `version` of the file that is already built (Download and Share are then instant). */
  preparedVersion = $state(-1);
  /** A file built for Share that waits for a fresh tap ("Share now"): browsers want a tap right before share(). */
  shareReady = $state<{ blob: Blob; version: number } | null>(null);
  /** Text for the live region (screen readers). */
  announcement = $state('');
  /** Boxes Undo or Redo just changed, shown briefly so the eye finds them. */
  highlight = $state<{ page: number; rects: IntRect[] } | null>(null);
  /** The last thing pressed or drawn, for the offer to do the same elsewhere. */
  pick = $state.raw<Pick | null>(null);
  /** A box being placed with the keyboard (page pixels), before Enter. */
  keyDraft = $state<{ page: number; x: number; y: number; w: number; h: number } | null>(null);

  /** Made once per result, so the screen, Download and Share all show the same name. */
  private readonly randomName: string;
  private urls = new Set<string>();
  private verifyAbort: AbortController | null = null;
  private prebuildTimer: ReturnType<typeof setTimeout> | undefined;
  private prebuilding = false;
  private prebuildDeferred = false;
  private interacting = false;
  private announceTimer: ReturnType<typeof setTimeout> | undefined;
  private highlightTimer: ReturnType<typeof setTimeout> | undefined;
  private unsubscribe: () => void;
  private disposed = false;

  /** Warnings that a recognised kind of document lacks a masked required field (see core/verify/coverage.ts); follows every edit. */
  get coverage(): CoverageWarning[] {
    void this.version;
    const items = this.doc.model.all().map(({ item }) => ({ category: item.finding.category, masked: item.enabled, field: item.finding.field }));
    const drawn = this.doc.model.all().filter(({ item }) => item.enabled && (isManual(item) || isPicked(item))).length;
    return coverageWarnings(this.result.docTypes.flat(), items, drawn);
  }

  constructor(result: ProcessResult) {
    this.result = result;
    this.doc = result.doc;
    this.randomName = randomFileName(result.outputName);
    this.unsubscribe = this.doc.model.subscribe(() => {
      this.version = this.doc.model.version;
      if (this.shareReady && this.shareReady.version !== this.version) this.shareReady = null;
      this.afterChange(this.doc.model.lastChange);
      this.schedulePrebuild();
    });
    this.schedulePrebuild();
    if (settings.autoVerify) void this.runVerify(true);
  }

  /** The name the file is downloaded or shared under. */
  get fileName(): string {
    return settings.randomName ? this.randomName : this.doc.outputName;
  }

  get useRandomName(): boolean {
    return settings.randomName;
  }
  set useRandomName(on: boolean) {
    settings.randomName = on;
    persist();
  }

  get pageCount(): number {
    return this.doc.pageCount;
  }

  /** Edit mode is suspended while the unmasked original is on show. */
  get editing(): boolean {
    return this.edit && !this.showOriginal;
  }

  // ---- view ----

  setZoom(z: number): void {
    const steps = config.review.zoomSteps;
    this.zoom = Math.min(steps[steps.length - 1], Math.max(steps[0], z));
  }
  zoomIn(): void {
    const next = config.review.zoomSteps.find((s) => s > this.zoom + 1e-6);
    if (next) this.zoom = next;
  }
  zoomOut(): void {
    const prev = [...config.review.zoomSteps].reverse().find((s) => s < this.zoom - 1e-6);
    if (prev) this.zoom = prev;
  }
  fit(): void {
    this.zoom = 1;
  }
  goto(page: number): void {
    const next = Math.min(this.pageCount - 1, Math.max(0, page));
    if (next !== this.page) {
      this.keyDraft = null;
      this.pick = null;
    }
    this.page = next;
  }

  // ---- edits (thin wrappers, so components do not reach into the model) ----

  toggleItem(id: number): void {
    this.doc.model.toggleItem(this.page, id);
  }
  removeManual(id: number): void {
    this.doc.model.removeManual(this.page, id);
  }
  undo(): void {
    this.doc.model.undo();
  }
  redo(): void {
    this.doc.model.redo();
  }

  // ---- page text (advanced editing) ----

  /** Masks or shows these words of the current page (a word, or a whole line). */
  toggleWords(words: Word[]): void {
    const picked = new Set(this.doc.model.items(this.page).filter(isPicked).map((i) => i.id));
    this.doc.model.applyPlan(this.page, planToggle(words, this.doc.rects(this.page), picked));
  }

  /**
   * A word or a line was pressed, in the panel or on the page. It is masked or shown; after masking, the offer
   * follows. With `shift` (or after "Mask up to another word") everything from the last pressed word is masked.
   */
  press(words: Word[], line: Word[], shift = false): void {
    const pick = this.pick && this.pick.page === this.page ? this.pick : null;
    if (words.length === 1 && pick && pick.kind !== 'box' && (shift || (pick.kind === 'words' && pick.ranging))) {
      this.maskRange(pick.anchor, words[0]);
      return;
    }
    const rects = this.doc.rects(this.page);
    const masking = !words.every((w) => isMasked(w, rects));
    const run = words.length === 1 && pick?.kind === 'words' && !pick.done ? joinRun(line, pick.words, words[0]) : words;
    this.toggleWords(words);
    this.pick = masking ? { kind: 'words', page: this.page, words: run, anchor: words[words.length - 1], done: 0, ranging: false } : null;
  }

  private maskRange(from: Word, to: Word): void {
    const rects = this.doc.rects(this.page);
    const boxes: BBox[] = [];
    let count = 0;
    for (const line of rangeLines(this.doc.pages[this.page].words, from, to)) {
      // one box for each unbroken stretch of words not masked already
      let run: Word[] = [];
      const close = () => {
        if (run.length) boxes.push(unionBox(run.map((w) => w.bbox)));
        run = [];
      };
      for (const w of line) {
        if (isMasked(w, rects)) close();
        else {
          run.push(w);
          count++;
        }
      }
      close();
    }
    this.doc.model.addPicked([{ page: this.page, boxes }]);
    this.pick = { kind: 'range', page: this.page, anchor: to, count };
  }

  /** A tap on the page (Edit mode) that hit no mask, or a Shift tap: masks the word there, if one was read. */
  tapWord(x: number, y: number, slop: number, shift: boolean): boolean {
    const hit = wordAt(this.doc.pages[this.page].words, x, y, slop);
    if (hit) this.press([hit.word], hit.line, shift);
    return !!hit;
  }

  /** Whether a tap should go to the words first, not to the mask under it. */
  get ranging(): boolean {
    return this.pick?.kind === 'words' && this.pick.ranging;
  }

  startRange(): void {
    if (this.pick?.kind !== 'words') return;
    this.pick = { ...this.pick, ranging: true };
    this.announce('Now press the last word to mask up to it.');
  }

  dismissOffer(): void {
    this.pick = null;
  }

  /** A box was drawn: with more than one page, offer it on the others. */
  drew(id: number): void {
    if (this.pageCount > 1) this.pick = { kind: 'box', page: this.page, id, done: 0 };
  }

  get offer(): Offer | null {
    void this.version;
    const pick = this.pick;
    if (!pick || pick.page !== this.page) return null;
    if (pick.kind === 'box') {
      const item = this.doc.model.find(pick.page, pick.id);
      if (!item?.enabled) return null;
      const left = this.doc.model.pagesWithout(pick.page, pick.id);
      const message = left ? `This box can also go on the other ${left === 1 ? 'page' : `${left} pages`}, in the same spot.` : pick.done ? `Copied to ${pick.done} more ${pick.done === 1 ? 'page' : 'pages'}. Look through them; Undo removes the copies.` : '';
      return message ? { message, line: null, button: left ? 'Copy box to all pages' : null, canRange: false } : null;
    }
    if (pick.kind === 'range') {
      return { message: `Masked ${pick.count} ${pick.count === 1 ? 'word' : 'words'}. Undo shows ${pick.count === 1 ? 'it' : 'them'} again.`, line: pick.anchor.id, button: null, canRange: false };
    }
    const rects = this.doc.rects(pick.page);
    // gone once the press is undone or the words are shown again
    if (!pick.words.every((w) => isMasked(w, rects))) return null;
    const line = pick.anchor.id;
    if (pick.ranging) return { message: 'Now press the last word, to mask everything up to it.', line, button: null, canRange: false };
    const text = pick.words.map((w) => w.text).join(' ');
    if (letterCount(text) < 2) return { message: 'Masked.', line, button: null, canRange: true };
    const { total, open } = this.search(text, pick);
    const count = open.reduce((n, p) => n + p.boxes.length, 0);
    const quoted = `“${text.length > 40 ? `${text.slice(0, 39)}…` : text}”`;
    const where = open.length > 4 ? `${open.length} pages` : `page${open.length > 1 ? 's' : ''} ${open.map((p) => p.page + 1).join(', ')}`;
    const check = letterCount(text) <= config.review.pickCheckLetters || count > config.review.pickCheckMatches;
    const message = count
      ? `${quoted}: ${count} more ${count === 1 ? 'place' : 'places'} not masked, on ${where}.${check ? ' Check before masking.' : ''}`
      : pick.done
        ? `Masked ${pick.done} more. Undo puts ${pick.done === 1 ? 'it' : 'them'} back.`
        : total
          ? `Every other ${quoted} is already masked.`
          : `${quoted} appears nowhere else.`;
    return { message, line, button: count ? 'Mask on all pages' : null, canRange: true };
  }

  /** The offer's button. */
  applyOffer(): void {
    const pick = this.pick;
    if (!pick || pick.page !== this.page) return;
    if (pick.kind === 'box') {
      const n = this.doc.model.pagesWithout(pick.page, pick.id);
      this.pick = { ...pick, done: n };
      this.doc.model.copyToAll(pick.page, pick.id);
    } else if (pick.kind === 'words') {
      const { open } = this.search(pick.words.map((w) => w.text).join(' '), pick);
      this.pick = { ...pick, done: open.reduce((n, p) => n + p.boxes.length, 0) };
      this.maskAll(open);
    }
  }

  /**
   * Where the text is found on all pages, and how many of those places are not masked yet. With `pressed` (words the
   * user just masked) only whole words count, and that place itself is left out.
   */
  search(query: string, pressed?: { page: number; words: Word[] }): { total: number; pages: number; open: { page: number; boxes: BBox[] }[]; list: Match[] } {
    let total = 0;
    let pages = 0;
    const open: { page: number; boxes: BBox[] }[] = [];
    const list: Match[] = [];
    for (let page = 0; page < this.pageCount; page++) {
      const words = this.doc.pages[page].words;
      const skip = new Set(pressed?.page === page ? pressed.words.map((w) => w.id) : []);
      const matches = findMatches(words, query, !!pressed).filter((m) => !m.some((w) => skip.has(w.id)));
      if (!matches.length) continue;
      total += matches.length;
      pages++;
      const rects = this.doc.rects(page);
      const unmasked = matches.filter((m) => !m.every((w) => isMasked(w, rects)));
      if (!unmasked.length) continue;
      const lines = textLines(words);
      const boxes = unmasked.map((m) => unionBox(m.map((w) => w.bbox)));
      open.push({ page, boxes });
      const text = (l: Word[]) => l.map((w) => w.text).join(' ');
      unmasked.forEach((m, i) => {
        const line = lines.find((l) => l.some((w) => w.id === m[0].id)) ?? m;
        const at = line.findIndex((w) => w.id === m[0].id);
        list.push({ key: `${page}:${m[0].id}-${m[m.length - 1].id}`, page, box: boxes[i], before: text(line.slice(Math.max(0, at - 4), at)), hit: text(m), after: text(line.slice(at + m.length, at + m.length + 4)) });
      });
    }
    return { total, pages, open, list };
  }

  maskAll(open: { page: number; boxes: BBox[] }[]): void {
    this.doc.model.addPicked(open);
  }

  /** Goes to a place on a page and marks it for a moment. */
  showPlace(page: number, box: BBox): void {
    this.goto(page);
    this.flash(page, [{ x: Math.floor(box.x), y: Math.floor(box.y), w: Math.ceil(box.w), h: Math.ceil(box.h) }]);
  }

  private flash(page: number, rects: IntRect[]): void {
    this.highlight = { page, rects };
    clearTimeout(this.highlightTimer);
    this.highlightTimer = setTimeout(() => (this.highlight = null), config.review.highlightMs);
  }

  /** Whether "keep last 4 visible" makes sense for a mask of this page. */
  canKeepLast(id: number): boolean {
    const item = this.doc.model.find(this.page, id);
    return !!item && keepCutFor(item, this.doc.pages[this.page].words) !== null;
  }

  setKeepLast(id: number, on: boolean): void {
    this.doc.model.setKeepLast(this.page, id, on);
  }

  copyToAll(id: number): void {
    this.pick = { kind: 'box', page: this.page, id, done: this.doc.model.pagesWithout(this.page, id) };
    this.doc.model.copyToAll(this.page, id);
  }

  setLabel(id: number, text: string): void {
    this.doc.model.setLabel(this.page, id, text);
  }
  labelAll(on: boolean): void {
    this.doc.model.labelAll(on ? (item) => defaultLabel(item.finding.category) : null);
  }

  /** Words of the page's stored text that cannot be seen on it (white on white and the like). */
  async hiddenWords(page: number): Promise<Set<number>> {
    const out = new Set<number>();
    const stored = this.doc.pages[page].words.filter((w) => w.conf === undefined);
    if (!stored.length) return out;
    const { bitmap, release } = await this.doc.pages[page].source.get();
    const canvas = createCanvas(bitmap.width, bitmap.height);
    try {
      const ctx = context2d(canvas, { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0);
      for (const { id, bbox } of stored) {
        const x = Math.max(0, Math.floor(bbox.x));
        const y = Math.max(0, Math.floor(bbox.y));
        const w = Math.min(canvas.width - x, Math.ceil(bbox.w));
        const h = Math.min(canvas.height - y, Math.ceil(bbox.h));
        if (w > 1 && h > 1 && isBlank(ctx.getImageData(x, y, w, h).data)) out.add(id);
      }
    } finally {
      releaseCanvas(canvas);
      release();
    }
    return out;
  }

  private labelOf = (item: ReviewItem): string => (isManual(item) ? 'Drawn box' : isPicked(item) ? 'Picked text' : chipLabel(item.finding.category, config.categories.find((c) => c.id === item.finding.category)?.label ?? item.finding.category));

  /** Says what a change did (screen readers); after Undo or Redo also shows where it happened. */
  private afterChange(last: LastChange): void {
    this.announce(announceChange(last, this.labelOf));
    if (last.via === 'edit') return;
    const target = pageToShow(last.changes, this.page);
    if (target === null) return;
    this.goto(target);
    this.flash(target, last.changes.filter((c) => c.page === target).flatMap((c) => this.doc.itemRects(target, c.item)));
  }

  /** Puts a message in the live region. The region is emptied first so the same text is read again. */
  announce(text: string): void {
    clearTimeout(this.announceTimer);
    this.announcement = '';
    this.announceTimer = setTimeout(() => (this.announcement = text), 40);
  }

  // ---- drawing with the keyboard (N, arrows, Shift+arrows, Enter, Escape) ----

  startKeyDraft(centre: { x: number; y: number }, size: { w: number; h: number }): void {
    const { width, height } = this.doc.size(this.page);
    const w = Math.min(width, Math.max(1, size.w));
    const h = Math.min(height, Math.max(1, size.h));
    this.keyDraft = { page: this.page, ...moveBox({ x: centre.x - w / 2, y: centre.y - h / 2, w, h }, 0, 0, { width, height }) };
    this.announce('New box. Arrow keys move it, Shift with arrow keys resizes it, Enter confirms, Escape cancels.');
  }
  nudgeKeyDraft(dx: number, dy: number, resize: boolean): void {
    const d = this.keyDraft;
    if (!d) return;
    const bounds = this.doc.size(d.page);
    const box = resize ? resizeBox(d, dx, dy, bounds, 4) : moveBox(d, dx, dy, bounds);
    this.keyDraft = { page: d.page, x: box.x, y: box.y, w: box.w, h: box.h };
  }
  confirmKeyDraft(): void {
    const d = this.keyDraft;
    if (!d) return;
    this.keyDraft = null;
    const added = this.doc.model.addManual(d.page, { x: d.x, y: d.y, w: d.w, h: d.h });
    if (added) this.drew(added.id);
  }
  cancelKeyDraft(): void {
    if (!this.keyDraft) return;
    this.keyDraft = null;
    this.announce('Box cancelled.');
  }

  // ---- output ----

  /** True while the file for the current masks is already built. */
  get prepared(): boolean {
    return this.preparedVersion === this.version;
  }

  /** Marks a pointer gesture in progress; the background build waits for it to end. */
  setInteracting(on: boolean): void {
    this.interacting = on;
    if (!on) this.resumePrebuild();
  }

  /** The download file is prepared in the background shortly after each edit, so Download is quick. */
  private schedulePrebuild(): void {
    clearTimeout(this.prebuildTimer);
    if (this.disposed) return;
    this.prebuildTimer = setTimeout(() => this.runPrebuild(), config.review.prebuildDelayMs);
  }

  /** A phone does not build while the visitor is in Edit mode or has a finger on the page. */
  private shouldWait(): boolean {
    if (this.interacting) return true;
    if (!this.edit || config.review.prebuildOnPhoneWhileEditing) return false;
    return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  }

  /** Called when Edit mode is left or a gesture ends: builds if a build was put off. */
  resumePrebuild(): void {
    if (this.prebuildDeferred && !this.disposed) {
      this.prebuildDeferred = false;
      this.schedulePrebuild();
    }
  }

  private runPrebuild(): void {
    if (this.disposed || this.prepared) return;
    if (this.shouldWait()) {
      this.prebuildDeferred = true;
      return;
    }
    if (this.prebuilding) return; // one build at a time; it asks for another when it finishes behind
    this.prebuilding = true;
    void this.doc
      .prepare()
      .then((current) => {
        if (current && !this.disposed) this.preparedVersion = this.doc.model.version;
      })
      .catch(() => {})
      .finally(() => {
        this.prebuilding = false;
        if (!this.disposed && !this.prepared) this.schedulePrebuild();
      });
  }

  private track(url: string): string {
    this.urls.add(url);
    return url;
  }

  /** The output for the current masks. Edits made while it is built are never left out. */
  private async currentOutput(): Promise<Blob> {
    for (;;) {
      const blob = await this.doc.buildOutput(() => (this.updating = true));
      if (this.doc.isCurrent(blob)) {
        this.preparedVersion = this.doc.model.version;
        return blob;
      }
    }
  }

  async download(): Promise<void> {
    if (this.busy) return;
    this.busy = 'download';
    this.error = '';
    try {
      const blob = await this.currentOutput();
      // Nothing awaits between the check above and the click, so the file is the one for what is on screen.
      const a = document.createElement('a');
      a.href = this.track(URL.createObjectURL(blob));
      a.download = this.fileName;
      a.rel = 'noopener';
      document.body.append(a);
      a.click();
      a.remove();
    } catch (err) {
      if (err instanceof CancelledError) return;
      console.error(err);
      this.error = 'The file could not be prepared. Try again, or start over with a smaller file.';
    } finally {
      this.busy = null;
      this.updating = false;
    }
  }

  /** Can this browser share the output as a file? (Checked with an empty stand-in of the right type.) */
  get canShare(): boolean {
    if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return false;
    const type = this.doc.kind === 'pdf' ? 'application/pdf' : this.doc.mime;
    return navigator.canShare({ files: [new File([], this.fileName, { type })] });
  }

  /**
   * Share needs a fresh tap ("user activation"). When the file is already built, navigator.share is called
   * inside the tap itself. Otherwise the file is built first and a "Share now" button appears: its tap is
   * the fresh activation.
   */
  share(): Promise<void> | void {
    if (this.busy) return;
    this.error = '';
    const ready = this.doc.readyOutput();
    if (ready) return this.shareBlob(ready);
    return this.prepareShare();
  }

  /** The "Share now" tap. */
  shareNow(): Promise<void> | void {
    const r = this.shareReady;
    if (!r || this.busy) return;
    if (!this.doc.isCurrent(r.blob)) {
      this.shareReady = null; // the masks changed after it was built
      return this.share();
    }
    return this.shareBlob(r.blob);
  }

  private shareBlob(blob: Blob): Promise<void> {
    this.shareReady = null;
    this.busy = 'share';
    let started: Promise<void>;
    try {
      // Called synchronously from the tap.
      started = navigator.share({ files: [new File([blob], this.fileName, { type: blob.type })], title: this.fileName });
    } catch (e) {
      started = Promise.reject(e);
    }
    return started
      .catch((e: Error) => {
        if (e?.name !== 'AbortError') this.error = 'Sharing did not work on this device. Use Download instead.';
      })
      .finally(() => {
        this.busy = null;
      });
  }

  private async prepareShare(): Promise<void> {
    this.busy = 'share';
    try {
      const blob = await this.currentOutput();
      this.shareReady = { blob, version: this.doc.model.version };
    } catch (err) {
      if (err instanceof CancelledError) return;
      console.error(err);
      this.error = 'The file could not be prepared. Try again, or start over with a smaller file.';
    } finally {
      this.busy = null;
      this.updating = false;
    }
  }

  // ---- double-check ----

  private revokeThumbs(): void {
    if (this.verify.status !== 'done') return;
    for (const u of Object.values(this.verify.thumbs)) {
      URL.revokeObjectURL(u);
      this.urls.delete(u);
    }
  }

  async runVerify(background = false): Promise<void> {
    if (this.verify.status === 'running') return;
    this.revokeThumbs();
    this.verifyAbort = new AbortController();
    const { signal } = this.verifyAbort;
    this.verify = { status: 'running', stage: 'building', page: 0, pages: this.pageCount, background };
    try {
      const { doubleCheck } = await import('../core/verify');
      const report = await doubleCheck(this.doc, {
        categories: { ...settings.categories },
        photo: this.result.sceneKind !== undefined,
        signal,
        onProgress: (stage, page, pages) => {
          if (this.verify.status === 'running') this.verify = { ...this.verify, stage, page, pages };
        },
      });
      if (this.disposed) return;
      const thumbs: Record<number, string> = {};
      for (const r of report.residuals) thumbs[r.id] = this.track(URL.createObjectURL(r.thumb));
      this.verify = { status: 'done', report, thumbs, maskedAdded: 0, maskedAddedVersion: -1 };
    } catch (err) {
      if (this.disposed || err instanceof CancelledError) return;
      console.error(err);
      this.verify = { status: 'error', message: 'The double-check could not finish. Your file is not affected; you can still download it.' };
    } finally {
      this.verifyAbort = null;
    }
  }

  /** Adds the double-check's residuals as masks ("Mask these too"). The download updates with them. */
  maskResiduals(list: Residual[] = this.verify.status === 'done' ? this.verify.report.residuals : []): number {
    const n = this.doc.model.addFindingsMany(residualFindings(list), 'verify');
    // "Added N masks" is only true until the next change of the masks, so it remembers which state it described.
    if (this.verify.status === 'done') this.verify = { ...this.verify, maskedAdded: this.verify.maskedAdded + n, maskedAddedVersion: this.doc.model.version };
    return n;
  }

  /** Dismisses the list of residuals ("Ignore"). */
  ignoreResiduals(): void {
    if (this.verify.status !== 'done') return;
    this.revokeThumbs();
    this.verify = { status: 'idle' };
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.prebuildTimer);
    clearTimeout(this.announceTimer);
    clearTimeout(this.highlightTimer);
    this.verifyAbort?.abort();
    this.unsubscribe();
    for (const u of this.urls) URL.revokeObjectURL(u);
    this.urls.clear();
    this.doc.dispose();
  }
}
