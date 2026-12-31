<script>
	// The customer's number in a draft (@le-space/invoice/customer-numbers): what
	// this customer is called in the books. Below the field stands what the
	// invoices say about it: the number the customer has, the next free one for a
	// new customer, or who else has the one typed. Offered, never set from here.
	import {
		CUSTOMER_NUMBER_MAX,
		knownNumber,
		nextCustomerNumber,
		numberTakenBy
	} from '@le-space/invoice/customer-numbers';
	import { t } from '#lib/i18n/index.js';

	/**
	 * @type {{
	 *   number: string | undefined,
	 *   customer: import('@le-space/invoice/customer-numbers').Customer,
	 *   numbered: import('@le-space/invoice/customer-numbers').Numbered[],
	 *   fixed?: boolean, ontyped?: () => void, input: string, label: string
	 * }}
	 *   numbered: who has which number, by the invoices, newest first;
	 *   fixed: a Storno, whose customer is the one of the invoice it takes back
	 */
	let {
		number = $bindable(),
		customer,
		numbered,
		fixed = false,
		ontyped = () => {},
		input,
		label
	} = $props();

	let typed = $derived(String(number ?? '').trim());
	let known = $derived(knownNumber(customer, numbered));
	let taken = $derived(numberTakenBy({ ...customer, number: typed }, numbered));
	let next = $derived(
		!known && String(customer.name ?? '').trim() && (!typed || taken)
			? nextCustomerNumber(numbered)
			: null
	);

	/** @param {string} offered */
	function take(offered) {
		number = offered;
		ontyped();
	}
</script>

{#snippet offer(/** @type {string} */ offered)}
	<button
		type="button"
		class="text-heading underline hover:text-coral-800"
		onclick={() => take(offered)}
		data-testid="customer-number-take"
		>{t('invoice.app.editor.customerNumberTake', { number: offered })}</button
	>
{/snippet}

<div class="text-sm">
	<label
		><span class={label}>{t('invoice.app.editor.customerNumber')}</span>
		<input
			class={input}
			bind:value={number}
			oninput={ontyped}
			onchange={() => (number = typed)}
			maxlength={CUSTOMER_NUMBER_MAX}
			autocomplete="off"
			spellcheck="false"
			aria-describedby="customer-number-hint"
			data-testid="customer-number"
		/></label
	>
	<div
		id="customer-number-hint"
		class="mt-1 space-y-1 text-xs text-faint"
		role="status"
		data-testid="customer-number-hint"
	>
		{#if !fixed}
			{#if taken}
				<p class="text-data-800" data-testid="customer-number-taken">
					{t('invoice.app.editor.customerNumberTaken', {
						number: typed,
						name: taken.customer.name || t('invoice.app.editor.customerNumberUnnamed')
					})}
				</p>
			{/if}
			{#if known && known.number === typed}
				<p>
					{known.invoice
						? t('invoice.app.editor.customerNumberKept', { invoice: known.invoice })
						: t('invoice.app.editor.customerNumberKeptDraft')}
				</p>
			{:else if known}
				<p>
					{t(
						known.invoice
							? 'invoice.app.editor.customerNumberKnown'
							: 'invoice.app.editor.customerNumberKnownDraft',
						{ name: known.customer.name ?? '', number: known.number, invoice: known.invoice }
					)}
					{@render offer(known.number)}
				</p>
			{:else if next}
				<p>{t('invoice.app.editor.customerNumberNext')} {@render offer(next)}</p>
			{:else if !numbered.length}
				<p>{t('invoice.app.editor.customerNumberFirst')}</p>
			{/if}
		{/if}
	</div>
</div>
