<script lang="ts">
  import Icon from './Icon.svelte';
  import { install, promptInstall } from './install.svelte';

  let dialog: HTMLDialogElement;

  const label = $derived(install.platform === 'desktop' ? 'Install app' : 'Add to Home Screen');

  async function add() {
    if (!(await promptInstall())) dialog.showModal();
  }
</script>

{#if !install.installed}
  <p class="install">
    <button type="button" class="btn btn-outlined" data-testid="install-app" onclick={add}><Icon name="install" /> {label}</button>
  </p>
{/if}

<dialog bind:this={dialog} class="modal" aria-labelledby="install-title">
  <form method="dialog">
    <h2 id="install-title">{label}</h2>
    {#if install.platform === 'ios'}
      <ol>
        <li>Tap the <strong>Share</strong> button in your browser (in Safari it may be inside the <strong>•••</strong> menu).</li>
        <li>Choose <strong>Add to Home Screen</strong>.</li>
        <li>Tap <strong>Add</strong>.</li>
      </ol>
    {:else if install.platform === 'android'}
      <ol>
        <li>Open your browser’s menu (<strong>⋮</strong> or <strong>☰</strong>).</li>
        <li>Choose <strong>Add to Home screen</strong> or <strong>Install app</strong>.</li>
        <li>Confirm.</li>
      </ol>
    {:else}
      <p>In Chrome or Edge, use the install icon in the address bar or the browser’s menu. In Safari on a Mac, choose <strong>File</strong>, then <strong>Add to Dock</strong>. Other browsers may only let you bookmark this page.</p>
    {/if}
    <p class="hint">If you opened this page inside another app, such as a chat or social app, open it in your browser first.</p>
    <div class="actions">
      <button type="submit" class="btn btn-filled">Close</button>
    </div>
  </form>
</dialog>

<style>
  .install {
    margin: 0;
    text-align: center;
  }
  ol {
    padding-left: 20px;
  }
</style>
