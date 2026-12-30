<script>
	// A block of the wording as the invoice prints it (`renderBlock` in the
	// core's template.js): paragraphs and bullets, bold where it says so.
	/** @type {{ blocks: { kind: string, runs: { text: string, bold: boolean }[] }[] }} */
	let { blocks } = $props();
</script>

{#each blocks as block, i (i)}
	<p class={block.kind === 'bullet' ? 'pl-4 -indent-3' : ''}>
		{block.kind === 'bullet' ? '• ' : ''}{#each block.runs as run, j (j)}{#if run.bold}<strong
					>{run.text}</strong
				>{:else}{run.text}{/if}{/each}
	</p>
{/each}
