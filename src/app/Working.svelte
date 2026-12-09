<script lang="ts">
  import { cancel, job } from './job.svelte';
  import type { Progress } from '../core/pipeline';

  function message(p: Progress | null): string {
    if (!p) return 'Working…';
    const multi = p.pages > 1;
    switch (p.stage) {
      case 'opening':
        return 'Opening file…';
      case 'reading':
        return multi ? `Reading page ${p.page} of ${p.pages}…` : 'Reading the text…';
      case 'finding':
        return p.detail ?? 'Finding personal info…';
      case 'masking':
        return 'Masking…';
      default:
        return 'Preparing your download…';
    }
  }

  // Share of the whole job, weighted: reading is the slow part.
  const WEIGHT = { opening: [0, 0.02], reading: [0.02, 0.6], finding: [0.6, 0.92], masking: [0.92, 1], saving: [1, 1] } as const;
  function overall(p: Progress | null): number | undefined {
    if (!p || p.pages === 0) return undefined;
    const [from, to] = WEIGHT[p.stage];
    const within = from + (to - from) * (p.stage === 'reading' || p.stage === 'finding' ? (p.fraction ?? 0) : 1);
    return Math.min(1, (p.page - 1 + within) / p.pages);
  }
  const value = $derived(overall(job.progress));
</script>

<section class="working" aria-labelledby="working-title">
  <h1 id="working-title" class="visually-hidden">Masking {job.fileName}</h1>
  <p class="filename">{job.fileName}</p>
  <p class="status-line" role="status" aria-live="polite" data-testid="progress-message">{message(job.progress)}</p>
  <progress max="1" value={value} aria-label="Progress"></progress>
  <button type="button" class="btn btn-outlined" onclick={cancel}>Cancel</button>
  <p class="hint">Everything happens on your device. Nothing is uploaded.</p>
</section>
