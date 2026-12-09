<script lang="ts">
  import DropZone from './app/DropZone.svelte';
  import SettingsDrawer from './app/SettingsDrawer.svelte';
  import Icon from './app/Icon.svelte';
</script>

<div class="home">
  <p class="lede">Hide Aadhaar, PAN, passport numbers, phone numbers, names and addresses in photos and PDFs.</p>
  <DropZone />
  <p class="privacy">
    <Icon name="lock" />
    <span>Your files never leave your device: no upload, no sign-up, no ads, no tracking.</span>
  </p>
</div>

<SettingsDrawer />
