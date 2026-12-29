<script lang="ts">
	import type { Snippet } from 'svelte';

	let { label, children }: { label: string; children: Snippet } = $props();
</script>

<!-- A table wider than the page scrolls inside this box, not the page. The box takes focus and
     has a name, or a keyboard user could not scroll it. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="scroll" role="region" aria-label={label} tabindex="0">
	{@render children()}
</div>
