<script>
	// The settings' jump menu: the page's chapters and their boxes as links to
	// the anchors on the page. Beside the page on a wide screen, with every box;
	// on a narrow one a row of the chapters that stays at the top. The entry of
	// what is at the top of the screen is marked, so a long page says where one
	// is in it.
	import { onMount } from 'svelte';
	import { t } from './i18n/index.js';

	/**
	 * `onjump`: told the box a link is about to jump to, before the jump — a
	 * folded box opens first.
	 *
	 * @type {{
	 *   chapters: { id: string, label: string, items: { id: string, label: string }[] }[],
	 *   onjump?: (id: string) => void
	 * }}
	 */
	let { chapters, onjump } = $props();

	/** The box at the top of the screen, and its chapter. */
	let current = $state('');
	let currentChapter = $derived(
		chapters.find((chapter) => chapter.items.some((item) => item.id === current))?.id ??
			chapters[0]?.id
	);

	/** @type {HTMLElement | undefined} */
	let row = $state();

	/** How far below the top of the screen a box counts as the one being read. */
	const LINE = 120;

	function spy() {
		const ids = chapters.flatMap((chapter) => chapter.items.map((item) => item.id));
		let found = ids[0] ?? '';
		for (const id of ids) {
			const el = document.getElementById(id);
			if (el && el.getBoundingClientRect().top <= LINE) found = id;
		}
		// At the end of the page the last box never reaches the line.
		const page = document.documentElement;
		if (page.scrollHeight > innerHeight && innerHeight + scrollY >= page.scrollHeight - 2) {
			found = ids.at(-1) ?? found;
		}
		current = found;
	}

	onMount(spy);

	// The row of chapters scrolls sideways on a phone: the marked one stays in it.
	$effect(() => {
		const chip = row?.querySelector(`[data-chapter="${currentChapter}"]`);
		if (!row || !(chip instanceof HTMLElement)) return;
		const left = chip.offsetLeft - row.offsetLeft;
		if (left < row.scrollLeft) row.scrollLeft = left;
		else if (left + chip.offsetWidth > row.scrollLeft + row.clientWidth) {
			row.scrollLeft = left + chip.offsetWidth - row.clientWidth;
		}
	});
</script>

<svelte:window onscroll={spy} onresize={spy} />

<nav
	class="sticky top-0 z-10 -mx-4 mb-3 bg-bg px-4 py-2 sm:-mx-6 sm:px-6 lg:top-4 lg:mx-0 lg:mb-0 lg:bg-transparent lg:p-0"
	aria-label={t('invoice.app.settings.nav')}
	data-testid="settings-nav"
>
	<ul bind:this={row} class="flex gap-1.5 overflow-x-auto lg:hidden">
		{#each chapters as chapter (chapter.id)}
			<li class="shrink-0" data-chapter={chapter.id}>
				<a
					href="#{chapter.id}"
					class="block rounded-full border px-2.5 py-1 text-[13px] whitespace-nowrap {chapter.id ===
					currentChapter
						? 'border-heading bg-heading font-medium text-bg'
						: 'border-border bg-surface text-text'}"
					aria-current={chapter.id === currentChapter ? 'location' : undefined}>{chapter.label}</a
				>
			</li>
		{/each}
	</ul>
	<ul class="hidden space-y-3 text-sm lg:block">
		{#each chapters as chapter (chapter.id)}
			<li>
				<a href="#{chapter.id}" class="font-semibold text-heading">{chapter.label}</a>
				<ul class="mt-1">
					{#each chapter.items as item (item.id)}
						<li>
							<a
								href="#{item.id}"
								onclick={() => onjump?.(item.id)}
								class="block border-l-2 py-1 pl-3 {item.id === current
									? 'border-coral text-heading'
									: 'border-border text-faint hover:text-heading'}"
								aria-current={item.id === current ? 'location' : undefined}>{item.label}</a
							>
						</li>
					{/each}
				</ul>
			</li>
		{/each}
	</ul>
</nav>
