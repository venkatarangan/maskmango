<script lang="ts">
  import { icons, type IconName } from './icons';

  let { name }: { name: IconName } = $props();
</script>

<svg class="icon" viewBox="0 -960 960 960" aria-hidden="true"><path d={icons[name]} /></svg>
