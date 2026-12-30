<script>
	// The numbers this passkey's invoices get. Somebody who comes from another
	// program types the number the next invoice is to have, and the pattern is
	// read from it; pattern and restart can also be set by hand. Only a circle
	// that works is handed to the form, and what it gives out is shown before
	// anything is kept.
	import {
		circleFromNumber,
		nextInvoiceNumber,
		startFromNumber,
		upcomingNumbers,
		validatePattern
	} from '@le-space/invoice/numbering';
	import { circleBelongsToIdentity, circleForIdentity } from '@le-space/invoice/series';
	import { t } from '#lib/i18n/index.js';

	/**
	 * @type {{
	 *   circle: import('@le-space/invoice/numbering').NumberCircle,
	 *   did: string, issued: string[], input: string, label: string
	 * }}
	 */
	let { circle = $bindable(), did, issued, input, label } = $props();

	/** What is typed and does not make a circle (yet); null while the circle's own is shown. */
	let typedNumber = $state(/** @type {string | null} */ (null));
	let typedPattern = $state(/** @type {string | null} */ (null));

	const now = new Date();
	let next = $derived(upcomingNumbers(circle, issued, { date: now }));
	let nextYear = $derived(nextInvoiceNumber(circle, issued, new Date(now.getFullYear() + 1, 0, 1)));
	let own = $derived(circleBelongsToIdentity(circle, did));
	let isDefault = $derived(circle.pattern === circleForIdentity(did).pattern && !circle.start);

	let numberProblem = $derived.by(() => {
		const typed = typedNumber?.trim();
		if (!typed || typed === next[0]) return '';
		if (issued.includes(typed)) return t('invoice.app.settings.numberTaken', { next: next[0] });
		return t(
			read(typed) ? 'invoice.app.settings.numberOther' : 'invoice.app.settings.numberUnreadable',
			{ next: next[0] }
		);
	});
	let patternProblem = $derived(
		typedPattern === null ? null : validatePattern(typedPattern.trim(), circle.reset)
	);

	/**
	 * The circle that gives out this number next: the one there is, started
	 * there, or one read from the number.
	 *
	 * @param {string} number
	 */
	function read(number) {
		const start = startFromNumber(circle, number);
		if (start && nextInvoiceNumber({ ...circle, start }, [], now) === number) {
			return { ...circle, start };
		}
		return circleFromNumber(number, now);
	}

	/** @param {string} text */
	function typeNumber(text) {
		typedNumber = text;
		const made = read(text.trim());
		if (!made) return;
		circle = made;
		typedPattern = null;
	}

	/** @param {string} text */
	function typePattern(text) {
		typedPattern = text;
		const pattern = text.trim();
		if (validatePattern(pattern, circle.reset)) return;
		circle = { pattern, reset: circle.reset, start: null };
		typedNumber = null;
	}

	/** @param {string} value */
	function changeReset(value) {
		const reset = /** @type {'yearly' | 'monthly' | 'never'} */ (value);
		const pattern = typedPattern?.trim() ?? circle.pattern;
		if (validatePattern(pattern, reset)) {
			resetRefused = reset;
			return;
		}
		resetRefused = null;
		// The number that comes next stays: its counter starts the new rule.
		const start = startFromNumber({ pattern, reset }, next[0]);
		circle = { pattern, reset, start };
		typedNumber = null;
		typedPattern = null;
	}
	/** A restart the pattern does not allow: said, and not kept. */
	let resetRefused = $state(/** @type {'yearly' | 'monthly' | 'never' | null} */ (null));

	function useDefault() {
		circle = circleForIdentity(did);
		typedNumber = null;
		typedPattern = null;
		resetRefused = null;
	}
</script>

<p class="text-xs text-faint sm:col-span-2">{t('invoice.app.settings.numbersHint')}</p>
<label class="text-sm sm:col-span-2"
	><span class={label}>{t('invoice.app.settings.nextNumber')}</span>
	<input
		class="{input} max-w-xs font-mono"
		value={typedNumber ?? next[0]}
		oninput={(e) => typeNumber(e.currentTarget.value)}
		spellcheck="false"
		autocomplete="off"
		data-testid="next-number"
	/>
	{#if numberProblem}
		<span class="mt-1 block text-xs text-danger" role="status" data-testid="next-number-problem"
			>{numberProblem}</span
		>
	{/if}
</label>
<p class="text-sm sm:col-span-2" data-testid="number-preview">
	{t('invoice.app.settings.numbersNext', {
		first: next[0],
		second: next[1],
		third: next[2]
	})}
	{#if circle.reset !== 'never'}
		{t('invoice.app.settings.numbersNextYear', { year: now.getFullYear() + 1, number: nextYear })}
	{/if}
</p>
<label class="text-sm"
	><span class={label}>{t('invoice.settings.pattern')}</span>
	<input
		class="{input} font-mono"
		value={typedPattern ?? circle.pattern}
		oninput={(e) => typePattern(e.currentTarget.value)}
		spellcheck="false"
		autocomplete="off"
		data-testid="series"
	/>
	{#if patternProblem}
		<span class="mt-1 block text-xs text-danger" role="status" data-testid="series-problem"
			>{t(patternProblem)} {t('invoice.app.settings.notKept')}</span
		>
	{/if}
</label>
<label class="text-sm"
	><span class={label}>{t('invoice.settings.reset')}</span>
	<select
		class={input}
		value={circle.reset}
		onchange={(e) => {
			changeReset(e.currentTarget.value);
			e.currentTarget.value = circle.reset;
		}}
		data-testid="series-reset"
	>
		<option value="yearly">{t('invoice.settings.resetYearly')}</option>
		<option value="monthly">{t('invoice.settings.resetMonthly')}</option>
		<option value="never">{t('invoice.settings.resetNever')}</option>
	</select>
	{#if resetRefused}
		<span class="mt-1 block text-xs text-danger" role="status" data-testid="series-reset-problem"
			>{t(validatePattern(circle.pattern, resetRefused) ?? '')}</span
		>
	{/if}
</label>
<p class="text-xs text-faint sm:col-span-2">{t('invoice.settings.patternHint')}</p>
{#if !own}
	<p class="text-xs text-faint sm:col-span-2" data-testid="series-shared">
		{t('invoice.app.settings.seriesShared')}
	</p>
{/if}
{#if !isDefault}
	<div class="sm:col-span-2">
		<button
			type="button"
			class="rounded-md border border-border px-3 py-1.5 text-sm"
			onclick={useDefault}
			data-testid="series-default">{t('invoice.app.settings.seriesDefault')}</button
		>
	</div>
{/if}
