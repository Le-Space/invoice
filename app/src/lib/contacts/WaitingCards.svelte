<script>
	// The cards of customers typed in the draft that wait for the address book
	// (outbox.js): what keeps each one, "Send now", and "Discard", which the
	// person can always do. In the draft only the cards typed in it; under
	// "Verbindungen" all of them.
	import { t } from '#lib/i18n/index.js';
	import { app } from '#lib/session.svelte.js';
	import { discardWaitingCard, sendWaitingCards } from './book.svelte.js';
	import { typedFieldOf } from './added-card.js';
	import { DEFAULT_CONTACTS_URL } from './keys.js';

	/** @type {{ invoice?: string }} invoice: show only the cards typed in this draft */
	let { invoice } = $props();

	let cards = $derived(
		app.contacts.outbox.filter((card) => invoice === undefined || card.invoice === invoice)
	);
	let book = $derived(app.contacts.book);
	let openUrl = $derived(book?.publicUrl ?? DEFAULT_CONTACTS_URL);
	let sendable = $derived(
		cards.some((card) => card.state === 'waiting' && card.book === book?.peerId)
	);

	/** @param {import('./outbox.js').WaitingCard} waiting */
	const nameOf = (waiting) =>
		waiting.card.organization ||
		waiting.card.name ||
		[waiting.card.givenName, waiting.card.familyName].filter(Boolean).join(' ');

	/** @param {string} iso */
	const when = (iso) =>
		new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

	/** What keeps a card, for the person. @param {import('./outbox.js').WaitingCard} waiting */
	function status(waiting) {
		const name = nameOf(waiting);
		if (waiting.state === 'refused') {
			if (waiting.problem?.kind === 'card-invalid') {
				const key = typedFieldOf(waiting.card, waiting.problem.field ?? '/card');
				return t('contacts.outbox.refused', {
					name,
					field: t(`contacts.newCustomer.fields.${key}`)
				});
			}
			return t('contacts.outbox.answer', { name });
		}
		if (waiting.book !== book?.peerId) return t('contacts.outbox.otherBook', { name });
		const kind = waiting.problem?.kind;
		if (kind === 'too-many-cards' || kind === 'rate-limited') {
			return waiting.retryAt
				? t('contacts.outbox.paused', { name, when: when(waiting.retryAt) })
				: t('contacts.outbox.pausedSoon', { name });
		}
		if (kind === 'offline' || kind === 'revoked' || kind === 'no-grant' || kind === 'locked') {
			return t(`contacts.outbox.${kind}`, { name });
		}
		return kind ? t('contacts.outbox.other', { name }) : t('contacts.outbox.waiting', { name });
	}

	const secondary =
		'rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-heading hover:bg-surface-2 disabled:opacity-50';
</script>

{#if cards.length}
	<div
		class="space-y-2 rounded-md border border-data/50 bg-data-100/40 p-3 text-xs sm:col-span-2"
		data-testid="waiting-cards"
	>
		<p class="font-medium text-heading">{t('contacts.outbox.heading')}</p>
		<ul class="space-y-2">
			{#each cards as waiting (waiting.id)}
				<li
					class="flex flex-wrap items-start justify-between gap-2"
					data-testid="waiting-card"
					data-state={waiting.state}
					data-problem={waiting.problem?.kind ?? ''}
				>
					<span class="min-w-0 flex-1">{status(waiting)}</span>
					<button
						type="button"
						class="text-faint underline hover:text-heading"
						onclick={() => discardWaitingCard(waiting.id)}
						data-testid="waiting-discard">{t('contacts.outbox.discard')}</button
					>
				</li>
			{/each}
		</ul>
		{#if sendable}
			<div class="flex flex-wrap items-center gap-2">
				<button
					type="button"
					class={secondary}
					disabled={app.contacts.sending || app.ucep.status !== 'running'}
					onclick={() => sendWaitingCards()}
					data-testid="waiting-send"
					>{app.contacts.sending ? t('contacts.outbox.sending') : t('contacts.outbox.send')}</button
				>
				<!-- The address book's own page, not one of this app's routes. -->
				<!-- eslint-disable svelte/no-navigation-without-resolve -->
				<a class={secondary} href={openUrl} target="_blank" rel="noopener noreferrer"
					>{t('contacts.search.open')}</a
				>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			</div>
		{/if}
	</div>
{/if}
