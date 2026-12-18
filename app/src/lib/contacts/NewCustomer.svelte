<script>
	// A new customer, typed in the draft in separate fields (Le-Space/invoice#90):
	// name, organization, address, country as a code, invoice e-mail, VAT ID and
	// buyer reference. While the name is typed, the address book is searched,
	// and a contact it already holds is offered first. "Also save in Contacts",
	// ticked by default, queues the card for the address book (`add`,
	// outbox.js): it goes now, or on the next contact if the address book is
	// closed. The draft takes the customer at once and never waits for it.
	import { resolve } from '$app/paths';
	import { t } from '#lib/i18n/index.js';
	import { app } from '#lib/session.svelte.js';
	import { pickContact, problemText, saveCardInContacts, searchContacts } from './book.svelte.js';
	import { SCOPES, SEARCH_PAUSE_MS, matchLine, searchQuery } from './cards.js';
	import { addArgsOf, cardOfTyped, typedFieldOf } from './added-card.js';
	import { countryChoices } from './countries.js';

	/**
	 * @type {{
	 *   invoiceId: string,
	 *   homeCountry?: string,
	 *   onpick: (card: import('./cards.js').Card, book: import('./consumer.js').ContactsBook) => void,
	 *   ontake: (card: import('./added-card.js').AddedCard, book: import('./consumer.js').ContactsBook, waitingId: string | null) => void
	 * }}
	 */
	let { invoiceId, homeCountry = 'DE', onpick, ontake } = $props();

	/** @returns {Required<import('./added-card.js').TypedCustomer>} */
	const blank = () => ({
		givenName: '',
		familyName: '',
		organization: '',
		street: '',
		postalCode: '',
		city: '',
		country: '',
		email: '',
		vatId: '',
		buyerReference: ''
	});

	let open = $state(false);
	let typed = $state(blank());
	let save = $state(true);
	/** The field the card's check refused, or `name` for a card without a name. */
	let refused = $state(/** @type {string | null} */ (null));
	let busy = $state(false);
	let error = $state(/** @type {string | null} */ (null));
	/** Contacts the address book holds already, for what is typed as the name. */
	let existing = $state(/** @type {import('./cards.js').Match[]} */ ([]));

	let book = $derived(app.contacts.book);
	let canCreate = $derived(Boolean(book?.scopes.includes(SCOPES.create)));
	let canLookUp = $derived(
		Boolean(book?.scopes.includes(SCOPES.search) && book?.scopes.includes(SCOPES.read))
	);
	let countries = $derived(countryChoices('de', homeCountry));

	/** @type {ReturnType<typeof setTimeout> | null} */
	let timer = null;
	/** @type {AbortController | null} */
	let looking = null;
	let asked = 0;

	function show() {
		typed = { ...blank(), country: homeCountry };
		save = true;
		refused = null;
		error = null;
		existing = [];
		open = true;
	}

	function hide() {
		if (timer) clearTimeout(timer);
		looking?.abort();
		open = false;
		typed = blank();
		existing = [];
	}

	/** The name was typed: after the spec's pause, look for a contact with it. */
	function typedName() {
		refused = null;
		if (!canLookUp) return;
		if (timer) clearTimeout(timer);
		looking?.abort();
		const query = typed.organization.trim() || [typed.givenName, typed.familyName].join(' ').trim();
		if (!searchQuery(query)) {
			existing = [];
			return;
		}
		timer = setTimeout(() => lookFor(query), SEARCH_PAUSE_MS);
	}

	/** @param {string} query */
	async function lookFor(query) {
		timer = null;
		if (app.ucep.status !== 'running') return;
		const mine = ++asked;
		looking = new AbortController();
		try {
			const found = await searchContacts(query, looking.signal);
			if (mine === asked) existing = found.cards.slice(0, 5);
		} catch {
			// closed or refused: the person types on, and the card waits if it must
			if (mine === asked) existing = [];
		}
	}

	/** Take the contact the address book holds already, instead of a second card. */
	async function takeExisting(/** @type {import('./cards.js').Match} */ match) {
		if (!book) return;
		const from = $state.snapshot(book);
		busy = true;
		error = null;
		try {
			const card = await pickContact(match.ref);
			onpick(card, from);
			hide();
		} catch (e) {
			error = problemText(e);
		} finally {
			busy = false;
		}
	}

	async function take() {
		if (!book) return;
		const card = cardOfTyped($state.snapshot(typed), {
			vatId: t('contacts.newCustomer.fields.vatId'),
			buyerReference: t('contacts.newCustomer.fields.buyerReference')
		});
		const checked = addArgsOf({ id: 'typed', card });
		if (!checked.ok) {
			refused = typedFieldOf(card, checked.field);
			return;
		}
		const from = $state.snapshot(book);
		busy = true;
		error = null;
		try {
			const waitingId =
				save && canCreate
					? await saveCardInContacts({ card: checked.card, invoice: invoiceId })
					: null;
			ontake(checked.card, from, waitingId);
			hide();
		} catch (e) {
			error = problemText(e);
		} finally {
			busy = false;
		}
	}

	/** What is wrong with the field the check refused. @param {string} field */
	function refusal(field) {
		if (field === 'name') return t('contacts.newCustomer.needName');
		if (field === 'email') return t('contacts.newCustomer.badEmail');
		return t('contacts.newCustomer.tooLong', { field: t(`contacts.newCustomer.fields.${field}`) });
	}

	const input = 'w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm';
	const label = 'block text-xs text-faint';
	const primary =
		'rounded-md bg-coral-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-coral-800 disabled:opacity-50';
	const secondary =
		'rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-heading hover:bg-surface-2 disabled:opacity-50';
	/** @param {string} field */
	const bad = (field) => refused === field || (refused === 'name' && field === 'familyName');
</script>

{#snippet field(
	/** @type {'givenName' | 'familyName' | 'organization' | 'street' | 'postalCode' | 'city' | 'email' | 'vatId' | 'buyerReference'} */ key,
	/** @type {string} */ testid,
	/** @type {string} */ wide,
	/** @type {boolean} */ names
)}
	<label class={wide}
		><span class={label}>{t(`contacts.newCustomer.fields.${key}`)}</span>
		<input
			class={input}
			type={key === 'email' ? 'email' : 'text'}
			autocomplete="off"
			bind:value={typed[key]}
			oninput={names ? typedName : () => (refused = null)}
			aria-invalid={bad(key) ? 'true' : undefined}
			disabled={busy}
			data-testid={testid}
		/></label
	>
{/snippet}

{#if book}
	<div class="text-sm sm:col-span-2" data-testid="new-customer">
		{#if !open}
			<button
				type="button"
				class="text-xs text-heading underline hover:text-coral-800"
				onclick={show}
				data-testid="new-customer-open">{t('contacts.newCustomer.open')}</button
			>
		{:else}
			<div
				class="space-y-3 rounded-md border border-border bg-surface-2 p-3"
				data-testid="new-customer-panel"
			>
				<p class="text-xs text-text">{t('contacts.newCustomer.intro')}</p>
				<div class="grid gap-3 sm:grid-cols-6">
					{@render field('givenName', 'new-customer-given-name', 'sm:col-span-3', true)}
					{@render field('familyName', 'new-customer-family-name', 'sm:col-span-3', true)}
					{@render field('organization', 'new-customer-organization', 'sm:col-span-6', true)}

					{#if existing.length}
						<div
							class="rounded-md border border-data/50 bg-data-100/40 p-3 text-xs sm:col-span-6"
							data-testid="new-customer-existing"
						>
							<p>{t('contacts.newCustomer.existing')}</p>
							<ul class="mt-2 space-y-1">
								{#each existing as match (match.ref)}
									<li>
										<button
											type="button"
											class="text-left underline hover:text-heading"
											disabled={busy}
											onclick={() => takeExisting(match)}
											data-testid="new-customer-existing-match">{matchLine(match)}</button
										>
									</li>
								{/each}
							</ul>
						</div>
					{/if}

					{@render field('street', 'new-customer-street', 'sm:col-span-6', false)}
					{@render field('postalCode', 'new-customer-postcode', 'sm:col-span-2', false)}
					{@render field('city', 'new-customer-city', 'sm:col-span-4', false)}
					<label class="sm:col-span-3"
						><span class={label}>{t('contacts.newCustomer.fields.country')}</span>
						<select
							class={input}
							bind:value={typed.country}
							disabled={busy}
							data-testid="new-customer-country"
						>
							<option value="">{t('contacts.newCustomer.noCountry')}</option>
							{#each countries as country (country.code)}
								<option value={country.code}>{country.name} ({country.code})</option>
							{/each}
						</select></label
					>
					{@render field('email', 'new-customer-email', 'sm:col-span-3', false)}
					{@render field('vatId', 'new-customer-vat-id', 'sm:col-span-3', false)}
					{@render field('buyerReference', 'new-customer-buyer-reference', 'sm:col-span-3', false)}
				</div>

				{#if refused}
					<p
						class="text-xs text-danger"
						role="alert"
						data-testid="new-customer-refused"
						data-field={refused}
					>
						{refusal(refused)}
					</p>
				{/if}

				{#if canCreate}
					<label class="flex items-start gap-2 text-xs">
						<input
							type="checkbox"
							class="mt-0.5"
							bind:checked={save}
							disabled={busy}
							data-testid="new-customer-save"
						/>
						<span
							><span class="font-medium text-heading">{t('contacts.newCustomer.save')}</span>
							<span class="block text-faint">{t('contacts.newCustomer.saveHint')}</span></span
						>
					</label>
				{:else}
					<p class="text-xs text-faint" data-testid="new-customer-no-grant">
						{t('contacts.newCustomer.noGrant')}
						<a class="underline hover:text-heading" href={resolve('/verbindungen')}
							>{t('app.nav.connections')}</a
						>
					</p>
				{/if}

				<div class="flex flex-wrap items-center gap-2">
					<button
						type="button"
						class={primary}
						disabled={busy}
						onclick={take}
						data-testid="new-customer-take">{t('contacts.newCustomer.take')}</button
					>
					<button
						type="button"
						class={secondary}
						disabled={busy}
						onclick={hide}
						data-testid="new-customer-cancel">{t('contacts.newCustomer.cancel')}</button
					>
				</div>
				{#if error}
					<p class="text-xs text-danger" role="alert">{error}</p>
				{/if}
			</div>
		{/if}
	</div>
{/if}
