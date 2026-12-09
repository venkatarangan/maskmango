// The result screen's state: which page and zoom, Edit on or off, the double-check, downloads. The
// review model itself (masks, undo) lives in core/review and knows nothing about Svelte; this class
// mirrors its version into a $state so components redraw.
import { config } from '../config';
import type { ProcessResult } from '../core/pipeline';
import { CancelledError } from '../core/load/errors';
import type { ReviewDocument } from '../core/review/document';
import { residualFindings, type Residual, type VerifyReport, type VerifyStage } from '../core/verify';
import { settings } from './settings.svelte';

export type VerifyState =
  | { status: 'idle' }
  | { status: 'running'; stage: VerifyStage; page: number; pages: number; background: boolean }
  | { status: 'done'; report: VerifyReport; thumbs: Record<number, string>; maskedAdded: number }
  | { status: 'error'; message: string };

export class ReviewSession {
  readonly doc: ReviewDocument;
  readonly result: ProcessResult;
  /** Bumped on every change to the masks (including undo and redo). */
  version = $state(0);
  page = $state(0);
  zoom = $state(1);
  edit = $state(false);
  showOriginal = $state(false);
  verify = $state<VerifyState>({ status: 'idle' });
  busy = $state<'download' | 'share' | null>(null);
  error = $state('');

  private urls = new Set<string>();
  private verifyAbort: AbortController | null = null;
  private prebuildTimer: ReturnType<typeof setTimeout> | undefined;
  private unsubscribe: () => void;
  private disposed = false;

  constructor(result: ProcessResult) {
    this.result = result;
    this.doc = result.doc;
    this.unsubscribe = this.doc.model.subscribe(() => {
      this.version = this.doc.model.version;
      this.schedulePrebuild();
    });
    this.schedulePrebuild();
    if (settings.autoVerify) void this.runVerify(true);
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
    this.page = Math.min(this.pageCount - 1, Math.max(0, page));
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

  // ---- output ----

  /** The download file is prepared in the background shortly after each edit, so Download is quick. */
  private schedulePrebuild(): void {
    clearTimeout(this.prebuildTimer);
    if (this.disposed) return;
    this.prebuildTimer = setTimeout(() => {
      if (!this.disposed) void this.doc.buildOutput().catch(() => {});
    }, config.review.prebuildDelayMs);
  }

  private track(url: string): string {
    this.urls.add(url);
    return url;
  }

  async download(): Promise<void> {
    if (this.busy) return;
    this.busy = 'download';
    this.error = '';
    try {
      const blob = await this.doc.buildOutput();
      const a = document.createElement('a');
      a.href = this.track(URL.createObjectURL(blob));
      a.download = this.doc.outputName;
      a.rel = 'noopener';
      document.body.append(a);
      a.click();
      a.remove();
    } catch (err) {
      console.error(err);
      this.error = 'The file could not be prepared. Try again, or start over with a smaller file.';
    } finally {
      this.busy = null;
    }
  }

  /** Can this browser share the output as a file? (Checked with an empty stand-in of the right type.) */
  get canShare(): boolean {
    if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return false;
    const type = this.doc.kind === 'pdf' ? 'application/pdf' : this.doc.mime;
    return navigator.canShare({ files: [new File([], this.doc.outputName, { type })] });
  }

  async share(): Promise<void> {
    if (this.busy) return;
    this.busy = 'share';
    this.error = '';
    try {
      const blob = await this.doc.buildOutput();
      await navigator.share({ files: [new File([blob], this.doc.outputName, { type: blob.type })], title: this.doc.outputName });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') this.error = 'Sharing did not work on this device. Use Download instead.';
    } finally {
      this.busy = null;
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
        signal,
        onProgress: (stage, page, pages) => {
          if (this.verify.status === 'running') this.verify = { ...this.verify, stage, page, pages };
        },
      });
      if (this.disposed) return;
      const thumbs: Record<number, string> = {};
      for (const r of report.residuals) thumbs[r.id] = this.track(URL.createObjectURL(r.thumb));
      this.verify = { status: 'done', report, thumbs, maskedAdded: 0 };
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
    if (this.verify.status === 'done') this.verify = { ...this.verify, maskedAdded: this.verify.maskedAdded + n };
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
    this.verifyAbort?.abort();
    this.unsubscribe();
    for (const u of this.urls) URL.revokeObjectURL(u);
    this.urls.clear();
    this.doc.dispose();
  }
}
