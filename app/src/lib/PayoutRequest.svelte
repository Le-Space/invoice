<script>
	// Paying out on request (Le-Space/invoice#105), in the settings' box
	// "Zahlung in Bitcoin": what waits at the payout service, what is on its
	// way to the bank, and the button that asks for the transfer.
	//
	// Nothing is asked before somebody clicks: the app goes onto the network
	// only when told. The request names no amount and no destination; the
	// service sends what waits to the one bank account it has on file. The
	// service is the one the saved settings name, the one issuing registers
	// invoices with; while the box has changes nobody saved, the buttons wait.
	import { formatMoney } from '@le-space/invoice/money';
	import { t } from './i18n/index.js';
	import { PayoutError } from './payout.js';
	import { app, payoutClientFor } from './session.svelte.js';

	/** @type {{ unsaved?: boolean }} `unsaved`: the box's fields differ from the saved settings */
	let { unsaved = false } = $props();

	/**
	 * What the last click brought: the balance, what a request took (`asked`)
	 * or why it took nothing (`refused`: `nothing` waits, or the day's
	 * `limit`), or why the service did not answer as asked (`error`).
	 *
	 * @typedef {{
	 *   balance: import('./payout.js').PayoutBalance | null,
	 *   asked: { amountCents: number, sales: number } | null,
	 *   refused: string,
	 *   error: string
	 * }} Outcome
	 */
	/** @type {Outcome} */
	const NOTHING = { balance: null, asked: null, refused: '', error: '' };

	/** The last outcome, and the service it came from. @type {Outcome & { origin: string }} */
	let outcome = $state({ origin: '', ...NOTHING });
	let busy = $state(false);

	let payout = $derived(app.settings?.payout);
	/** The last outcome, unless the settings name another service since. */
	let shown = $derived.by(() => (outcome.origin === payout?.origin ? outcome : NOTHING));

	const primary =
		'rounded-md bg-coral-700 px-4 py-2 text-sm font-medium text-white hover:bg-coral-800 disabled:cursor-not-allowed disabled:opacity-50';
	const secondary =
		'rounded-md border border-border bg-surface px-3 py-1 text-sm text-heading hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50';

	/** @param {string} iso */
	function when(iso) {
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return iso;
		return new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(
			date
		);
	}

	/** "178,50 € aus 2 Bitcoin-Verkäufen". @param {number} cents @param {number} sales */
	const sum = (cents, sales) =>
		sales === 1
			? t('payout.sumOne', { amount: formatMoney(cents) })
			: t('payout.sumMany', { amount: formatMoney(cents), count: sales });

	/** @param {import('./payout.js').PayoutWithdrawal} w */
	function underway(w) {
		const state = ['pending', 'approval', 'requested'].includes(w.state) ? w.state : 'requested';
		return t(`payout.state.${state}`, {
			amount: formatMoney(w.amountCents),
			date: when(w.createdAt)
		});
	}

	/** @param {import('./payout.js').PayoutWithdrawal} w */
	function last(w) {
		const values = { amount: formatMoney(w.amountCents), date: when(w.doneAt ?? w.createdAt) };
		if (w.state === 'failed') return t('payout.lastFailed', values);
		return w.feeCents === null
			? t('payout.lastDone', values)
			: t('payout.lastDoneFee', { ...values, fee: formatMoney(w.feeCents) });
	}

	/**
	 * Why the service did not answer as asked, in the page's words. A request
	 * that got no answer may still have arrived, and the page says so.
	 *
	 * @param {unknown} e
	 * @param {boolean} asking the request, not the reading
	 */
	function reasonOf(e, asking) {
		const code = e instanceof PayoutError ? e.code : '';
		if (code === 'NOT_OPERATOR') return t('payout.notOperator');
		if (code === 'STOPPED') return t('payout.stopped');
		if (code === 'NOT_FOUND') return t('payout.unknownRoute');
		if (code === 'ORIGIN') return t('payout.unreachable');
		if (code === 'UNREACHABLE') {
			return asking ? t('payout.unreachableAsked') : t('payout.unreachable');
		}
		return t('payout.refused', {
			reason: code || (e instanceof Error ? e.message : String(e))
		});
	}

	/**
	 * Ask the service the saved settings name now, and keep what came of it
	 * with that service. Whatever was shown before is gone: after an error
	 * nothing counts as known.
	 *
	 * @param {(client: import('./payout.js').PayoutClient) => Promise<Partial<Outcome>>} work
	 * @param {boolean} asking
	 */
	async function withService(work, asking) {
		const origin = payout?.origin ?? '';
		const client = payoutClientFor(origin);
		if (!client) {
			outcome = { origin, ...NOTHING, error: t('payout.locked') };
			return;
		}
		busy = true;
		outcome = { origin, ...NOTHING };
		try {
			outcome = { origin, ...NOTHING, ...(await work(client)) };
		} catch (e) {
			outcome = { origin, ...NOTHING, error: reasonOf(e, asking) };
		} finally {
			busy = false;
		}
	}

	function check() {
		return withService(async (client) => ({ balance: await client.balance() }), false);
	}

	function request() {
		const waiting = shown.balance?.waiting.cents ?? 0;
		if (waiting === 0 || unsaved) return;
		// The amount is what waited when the balance was read; the service
		// sends what waits when it is asked.
		if (!confirm(t('payout.requestConfirm', { amount: formatMoney(waiting) }))) return;
		return withService(async (client) => {
			const { asked, reason, ...balance } = await client.payOut();
			return {
				balance,
				asked: asked ? { amountCents: asked.amountCents, sales: asked.sales } : null,
				refused: reason ?? ''
			};
		}, true);
	}
</script>

{#if payout?.bitcoin}
	{@const balance = shown.balance}
	<div
		class="space-y-2 border-t border-border pt-3 text-sm sm:col-span-2"
		data-testid="payout-request-box"
	>
		<p class="font-medium text-heading">{t('payout.heading')}</p>
		<p class="text-xs text-faint">{t('payout.hint')}</p>
		<div class="space-y-1" aria-live="polite">
			{#if balance}
				<p class="text-text" data-testid="payout-waiting">
					{balance.waiting.cents === 0
						? t('payout.waitingNone')
						: t('payout.waiting', { sum: sum(balance.waiting.cents, balance.waiting.sales) })}
				</p>
				{#if balance.stopped}
					<p class="text-danger" data-testid="payout-stopped">{t('payout.stopped')}</p>
				{/if}
				{#if balance.mode !== 'request'}
					<p class="text-xs text-faint" data-testid="payout-mode">
						{t(`payout.mode.${balance.mode}`)}
					</p>
				{/if}
				{#each balance.underway as w (w.id)}
					<p class="text-text" data-testid="payout-underway">{underway(w)}</p>
				{/each}
				{#if balance.last}
					<p
						class={balance.last.state === 'failed' ? 'text-danger' : 'text-faint'}
						data-testid="payout-last"
					>
						{last(balance.last)}
					</p>
				{/if}
			{/if}
			{#if shown.asked}
				<p class="text-heading" data-testid="payout-asked">
					{t('payout.asked', { sum: sum(shown.asked.amountCents, shown.asked.sales) })}
					{#if balance && balance.waiting.cents > 0}{t('payout.askedRest')}{/if}
				</p>
			{:else if shown.refused === 'limit'}
				<p class="text-heading" data-testid="payout-limit">{t('payout.limit')}</p>
			{:else if shown.refused === 'nothing'}
				<p class="text-heading" data-testid="payout-nothing">{t('payout.nothing')}</p>
			{/if}
			{#if shown.error}
				<p class="text-danger" data-testid="payout-request-error">{shown.error}</p>
			{/if}
			{#if unsaved}
				<p class="text-heading" data-testid="payout-unsaved">{t('payout.unsaved')}</p>
			{/if}
		</div>
		<div class="flex flex-wrap items-center gap-2">
			<button
				type="button"
				class={secondary}
				disabled={busy || unsaved}
				onclick={check}
				data-testid="payout-check">{t('payout.check')}</button
			>
			{#if balance}
				<button
					type="button"
					class={primary}
					disabled={busy || unsaved || balance.stopped || balance.waiting.cents === 0}
					onclick={request}
					data-testid="payout-request">{t('payout.request')}</button
				>
			{/if}
		</div>
	</div>
{/if}
