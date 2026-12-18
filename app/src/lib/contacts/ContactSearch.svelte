<script>
	// The draft's customer, found in the paired address book (contacts/): type a
	// name, a company or a city, pick a match with the arrow keys and Enter or
	// a click, and the card fills the customer. The address book answers only
	// while it is open; when it does not, the fields below are typed as always.
	import { t } from '#lib/i18n/index.js';
	import { app } from '#lib/session.svelte.js';
	import { checkContacts, pickContact, problemText, searchContacts } from './book.svelte.js';
	import { SCOPES, SEARCH_PAUSE_MS, matchLine, searchQuery } from './cards.js';
	import { DEFAULT_CONTACTS_URL } from './keys.js';

	/**
	 * @type {{ onpick: (card: import('./cards.js').Card, book: import('./consumer.js').ContactsBook) => void }}
	 */
	let { onpick } = $props();

	let query = $state('');
	/** @type {import('./cards.js').Match[]} */
	let matches = $state([]);
	let more = $state(false);
	/** @type {'idle' | 'searching' | 'done' | 'picking' | 'failed'} */
	let status = $state('idle');
	/** @type {string | null} */
	let error = $state(null);
	let active = $state(-1);
	let open = $state(false);
	/** "Open address book" was clicked: search again when the person comes back. */
	let awaitingOpen = false;

	let book = $derived(app.contacts.book);
	let usable = $derived(Boolean(book?.scopes.includes(SCOPES.search)));
	let openUrl = $derived(book?.publicUrl ?? DEFAULT_CONTACTS_URL);
	let offline = $derived(
		app.contacts.reach === 'offline' || app.ucep.status === 'failed' || app.ucep.status === 'off'
	);

	/** @type {ReturnType<typeof setTimeout> | null} */
	let timer = null;
	/** @type {AbortController | null} */
	let running = null;
	let asked = 0;

	function typed() {
		if (timer) clearTimeout(timer);
		running?.abort();
		error = null;
		active = -1;
		if (!searchQuery(query)) {
			matches = [];
			more = false;
			status = 'idle';
			return;
		}
		// The spec's pause: no search for every key.
		timer = setTimeout(run, SEARCH_PAUSE_MS);
	}

	async function run() {
		timer = null;
		const q = query;
		if (!searchQuery(q) || app.ucep.status !== 'running') return;
		const mine = ++asked;
		running = new AbortController();
		status = 'searching';
		open = true;
		try {
			const found = await searchContacts(q, running.signal);
			if (mine !== asked) return;
			matches = found.cards;
			more = found.more;
			active = found.cards.length ? 0 : -1;
			status = 'done';
		} catch (e) {
			if (mine !== asked) return;
			matches = [];
			more = false;
			status = 'failed';
			error = /** @type {any} */ (e)?.kind === 'offline' ? null : problemText(e);
		}
	}

	/** @param {import('./cards.js').Match} match */
	async function pick(match) {
		if (!book) return;
		const from = $state.snapshot(book);
		status = 'picking';
		error = null;
		try {
			const card = await pickContact(match.ref);
			onpick(card, from);
			query = '';
			matches = [];
			more = false;
			open = false;
			status = 'idle';
		} catch (e) {
			status = 'failed';
			error = /** @type {any} */ (e)?.kind === 'offline' ? null : problemText(e);
		}
	}

	/** @param {KeyboardEvent} event */
	function key(event) {
		if (event.key === 'ArrowDown' && matches.length) {
			event.preventDefault();
			open = true;
			active = (active + 1) % matches.length;
		} else if (event.key === 'ArrowUp' && matches.length) {
			event.preventDefault();
			active = (active - 1 + matches.length) % matches.length;
		} else if (event.key === 'Enter' && open && matches[active]) {
			event.preventDefault();
			pick(matches[active]);
		} else if (event.key === 'Escape') {
			open = false;
		}
	}

	async function retry() {
		error = null;
		if (await checkContacts()) await run();
	}

	function backFromAddressBook() {
		if (!awaitingOpen) return;
		awaitingOpen = false;
		retry();
	}

	const input = 'w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm';
	const secondary =
		'rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-heading hover:bg-surface-2 disabled:opacity-50';
</script>

<svelte:window onfocus={backFromAddressBook} />

{#if usable}
	<div class="relative text-sm sm:col-span-2" data-testid="contact-search">
		<label
			><span class="block text-xs text-faint">{t('contacts.search.label')}</span>
			<input
				class={input}
				type="search"
				autocomplete="off"
				role="combobox"
				aria-autocomplete="list"
				aria-expanded={open && matches.length > 0}
				aria-controls="contact-matches"
				aria-activedescendant={open && active >= 0 ? `contact-match-${active}` : undefined}
				placeholder={t('contacts.search.placeholder')}
				bind:value={query}
				oninput={typed}
				onkeydown={key}
				onfocus={() => (open = matches.length > 0)}
				disabled={status === 'picking'}
				data-testid="contact-search-input"
			/></label
		>

		{#if app.ucep.status === 'starting'}
			<p class="mt-1 text-xs text-faint" role="status">{t('contacts.search.starting')}</p>
		{:else if status === 'searching' || status === 'picking'}
			<p class="mt-1 text-xs text-faint" role="status">{t('contacts.search.searching')}</p>
		{/if}

		{#if open && status === 'done'}
			{#if matches.length}
				<ul
					id="contact-matches"
					role="listbox"
					class="mt-1 divide-y divide-border rounded-md border border-border bg-surface shadow-sm"
					data-testid="contact-matches"
				>
					{#each matches as match, i (match.ref)}
						<!-- The keys work in the search box (aria-activedescendant), as a combobox's do. -->
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<li
							id="contact-match-{i}"
							role="option"
							aria-selected={i === active}
							class="cursor-pointer px-3 py-2 {i === active ? 'bg-surface-2' : ''}"
							onmousedown={(e) => e.preventDefault()}
							onclick={() => pick(match)}
							onmouseenter={() => (active = i)}
							data-testid="contact-match"
							data-ref={match.ref}
						>
							{matchLine(match)}
						</li>
					{/each}
				</ul>
				{#if more}<p class="mt-1 text-xs text-faint">{t('contacts.search.more')}</p>{/if}
			{:else}
				<p class="mt-1 text-xs text-faint" data-testid="contact-none">
					{t('contacts.search.none')}
				</p>
			{/if}
		{/if}

		{#if offline || (status === 'failed' && !error)}
			<div
				class="mt-2 space-y-2 rounded-md border border-data/50 bg-data-100/40 p-3 text-xs"
				data-testid="contacts-offline"
			>
				<p>{t('contacts.search.offline')}</p>
				<div class="flex flex-wrap gap-2">
					<!-- The address book's own page, not one of this app's routes. -->
					<!-- eslint-disable svelte/no-navigation-without-resolve -->
					<a
						class={secondary}
						href={openUrl}
						target="_blank"
						rel="noopener noreferrer"
						onclick={() => (awaitingOpen = true)}
						data-testid="contacts-open">{t('contacts.search.open')}</a
					>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
					<button
						type="button"
						class={secondary}
						disabled={app.ucep.status !== 'running'}
						onclick={retry}>{t('contacts.search.retry')}</button
					>
				</div>
			</div>
		{/if}
		{#if error}
			<p class="mt-1 text-xs text-danger" role="alert" data-testid="contact-search-error">
				{error}
			</p>
		{/if}
	</div>
{/if}
