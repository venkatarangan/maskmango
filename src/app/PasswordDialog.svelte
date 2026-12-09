<script lang="ts">
  import { answer, job } from './job.svelte';

  let dialog: HTMLDialogElement;
  let value = $state('');

  $effect(() => {
    if (job.passwordAsk && !dialog.open) {
      value = '';
      dialog.showModal();
    } else if (!job.passwordAsk && dialog.open) dialog.close();
  });

  function submit(e: SubmitEvent) {
    e.preventDefault();
    const pw = value;
    value = ''; // the password lives only for this call; it is never stored
    answer(pw);
  }
</script>

<dialog bind:this={dialog} class="modal" aria-labelledby="pw-title" oncancel={() => answer(null)}>
  <form onsubmit={submit} autocomplete="off">
    <h2 id="pw-title">This PDF is password-protected</h2>
    {#if job.passwordAsk?.wrong}<p class="error" role="alert">That password did not work. Try again.</p>{/if}
    <label class="field">
      <span>Password</span>
      <input type="password" bind:value autocomplete="off" required />
    </label>
    <p class="hint">The password is used on your device to open the file. It is not saved.</p>
    <div class="actions">
      <button type="button" class="btn btn-outlined" onclick={() => answer(null)}>Cancel</button>
      <button type="submit" class="btn btn-filled">Open</button>
    </div>
  </form>
</dialog>
