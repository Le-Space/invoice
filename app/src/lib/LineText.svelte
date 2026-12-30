<script>
	// What a line is and what was done, typed as one text: the first line is the
	// description, the rest its subtitle and bullets (line-text.js). The text
	// stays as it is typed while it says what the line keeps, so the cursor
	// never jumps; a change from elsewhere shows at once. A line priced from
	// crypto explains itself (crypto-lines.js), so there only the description is
	// typed.
	import { lineText, parseLineText, saysLine } from '@le-space/invoice/line-text';

	/** @type {{ line: any, class?: string }} */
	let { line = $bindable(), class: className = '' } = $props();

	let typed = $state('');
	let explained = $derived(Boolean(line.crypto || line.source));
	let shown = $derived(
		explained ? line.description : saysLine(typed, line) ? typed : lineText(line)
	);

	/** @param {Event & { currentTarget: HTMLTextAreaElement }} event */
	function type(event) {
		typed = event.currentTarget.value;
		if (explained) line.description = typed.replace(/\s*\n\s*/g, ' ');
		else Object.assign(line, parseLineText(typed));
	}
</script>

<textarea
	class="{className} block resize-y"
	rows={Math.max(1, shown.split('\n').length)}
	value={shown}
	oninput={type}
	data-testid="line-description"></textarea>
