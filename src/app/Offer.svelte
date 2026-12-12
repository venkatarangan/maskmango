<!-- What can be done next with what was just pressed or drawn: the same on all pages, or up to another word. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { ReviewSession } from './review.svelte';

  let { session, reveal = false }: { session: ReviewSession; reveal?: boolean } = $props();
  let bar: HTMLDivElement;
  const offer = $derived.by(() => {
    void session.version;
    return session.offer;
  });

  onMount(() => {
    if (!reveal) return;
    bar.scrollIntoView({ block: 'nearest' });
    // the action buttons are pinned over the bottom of the window: move out from under them
    const actions = document.querySelector('.result.review .actions')?.getBoundingClientRect().top ?? window.innerHeight;
    const under = bar.getBoundingClientRect().bottom - actions;
    if (under > 0) window.scrollBy(0, under + 8);
  });
</script>

<div class="pick-bar" data-testid="pick-bar" bind:this={bar}>
  <span>{offer?.message ?? ''}</span>
  {#if offer?.button}<button type="button" class="btn btn-outlined" onclick={() => session.applyOffer()}>{offer.button}</button>{/if}
  {#if offer?.canRange}<button type="button" class="btn btn-outlined" onclick={() => session.startRange()}>Mask up to another word</button>{/if}
  <button type="button" class="pick-close" aria-label="Dismiss" onclick={() => session.dismissOffer()}>×</button>
</div>
