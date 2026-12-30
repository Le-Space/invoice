<script>
	import {
		DEFAULT_PAYOUT_ORIGIN,
		UNIT_MAX_LENGTH,
		circleOf,
		normalisePayout,
		normaliseUnits
	} from '@le-space/invoice/settings';
	import { payToAddress } from '@le-space/invoice/payment-code';
	import {
		TEMPLATE_PLACEHOLDERS,
		parseTemplate,
		unknownPlaceholders
	} from '@le-space/invoice/template';
	import { documentModel } from '@le-space/invoice/document';
	import { documentLabels } from '@le-space/invoice/labels';
	import { CLASSIC } from '@le-space/invoice/presentation';
	import { TAX_MODES } from '@le-space/invoice/tax-modes';
	import { E_INVOICE_FORMATS, postalFromAddress } from '@le-space/invoice/xrechnung-rules';
	import { onMount, untrack } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { t } from '#lib/i18n/index.js';
	import { app, currentStore } from '#lib/session.svelte.js';
	import { sampleInvoice, saveSettings } from '#lib/invoices.js';
	import { payoutOrigin } from '#lib/payout.js';
	import KeysSection from '#lib/KeysSection.svelte';
	import BackupSection from '#lib/BackupSection.svelte';
	import PayoutRequest from '#lib/PayoutRequest.svelte';
	import SettingsNav from '#lib/SettingsNav.svelte';
	import NumberSeries from '#lib/NumberSeries.svelte';
	import InvoiceDesign from '#lib/InvoiceDesign.svelte';
	import TemplateText from '#lib/TemplateText.svelte';

	/** A copy of the settings, written back on "Speichern". @type {any} */
	let form = $state(null);
	/** Counts how often the form was read anew: what was typed beside it goes then. */
	let readings = $state(0);
	let saved = $state(false);
	let busy = $state(false);
	/** The form as it was read or last written: what "Speichern" has nothing to add to. */
	let kept = $state('');

	const formText = () => JSON.stringify($state.snapshot(form));

	/**
	 * The boxes not everybody needs, by their anchor: folded to one line while
	 * the settings keep nothing in them, open once they do or somebody opens
	 * them. Folding is a matter of this visit, never of what is stored.
	 */
	let open = $state({
		handelsregister: false,
		xrechnung: false,
		krypto: false,
		'bitcoin-zahlung': false
	});

	/**
	 * Which of them the settings fill. Post code, city and country that only
	 * repeat the printed address are no filling: the form reads them from it
	 * by itself (`fillPostal`).
	 *
	 * @param {any} settings
	 * @returns {Record<keyof typeof open, boolean>}
	 */
	function filledBoxes(settings) {
		const text = (/** @type {unknown} */ value) => (typeof value === 'string' ? value.trim() : '');
		const issuer = settings?.issuer ?? {};
		const read = postalFromAddress(issuer.address);
		/** @type {Record<string, string>} */
		const fromAddress = {
			postcode: read.postcode ?? '',
			city: read.city ?? '',
			country: read.country || (read.postcode?.length === 5 ? 'DE' : '')
		};
		return {
			handelsregister: ['court', 'number', 'managingDirector'].some((key) =>
				text(issuer.register?.[key])
			),
			xrechnung:
				Boolean(text(issuer.contactName)) ||
				['postcode', 'city', 'country'].some(
					(key) => text(issuer[key]) && text(issuer[key]) !== fromAddress[key]
				),
			krypto: Object.values(issuer.crypto ?? {}).some((address) => text(address)),
			// The service's address is there from the start; only another one is typed.
			'bitcoin-zahlung':
				settings?.payout?.bitcoin === true ||
				normalisePayout(settings?.payout).origin !== DEFAULT_PAYOUT_ORIGIN
		};
	}

	/** What a folded box says of itself: whether the form has something in it. */
	let filled = $derived(filledBoxes(form));

	/** @param {keyof typeof open} id */
	const foldHint = (id) =>
		t(
			`invoice.app.settings.${filled[id] ? 'foldFilled' : id === 'bitcoin-zahlung' ? 'foldOff' : 'foldEmpty'}`
		);

	/** Open a folded box, before a jump to it. @param {string} id */
	function unfold(id) {
		if (id in open) open[/** @type {keyof typeof open} */ (id)] = true;
	}

	/** The form as the settings have it, with the post code read from the address. */
	function readForm() {
		const stored = $state.snapshot(app.settings);
		for (const [id, has] of Object.entries(filledBoxes(stored))) if (has) unfold(id);
		form = structuredClone(stored);
		fillPostal();
		kept = formText();
		readings += 1;
	}

	// An address that names a folded box finds it open: on arriving, and when
	// only the anchor changes (a link elsewhere on the page, "back").
	const unfoldAnchor = () => unfold(decodeURIComponent(location.hash.slice(1)));
	onMount(unfoldAnchor);

	$effect(() => {
		if (app.settings && !form) untrack(readForm);
	});

	/** The form differs from what is kept: "Speichern" would write something. */
	let unsaved = $derived(form !== null && formText() !== kept);

	// Leaving with changes nobody saved asks first. Leaving the app is the
	// browser's question, in its own words; a jump within the page is no leaving.
	beforeNavigate((navigation) => {
		if (!unsaved) return;
		if (navigation.type === 'leave') return navigation.cancel();
		if (navigation.to?.url.pathname === navigation.from?.url.pathname) return;
		if (!confirm(t('invoice.app.settings.leaveConfirm'))) navigation.cancel();
	});

	/**
	 * The post code, city and country an XRechnung needs, taken from the printed
	 * address where they are empty and the address has a "12345 Musterstadt"
	 * line. Nothing is kept before "Speichern".
	 */
	function fillPostal() {
		const issuer = form?.issuer;
		if (!issuer || issuer.postcode || issuer.city) return;
		const read = postalFromAddress(issuer.address);
		if (!read.postcode) return;
		issuer.postcode = read.postcode;
		issuer.city = read.city;
		issuer.country ||= read.country || (read.postcode.length === 5 ? 'DE' : '');
	}

	/** Which currency's address each field is checked as. */
	const cryptoFields = /** @type {const} */ ([
		['btc', 'BTC'],
		['eth', 'ETH']
	]);

	let newUnit = $state('');

	function addUnit() {
		const units = normaliseUnits([...form.units, newUnit]);
		form.units = units;
		newUnit = '';
	}

	/** @param {number} index */
	function removeUnit(index) {
		const gone = form.units[index];
		form.units = normaliseUnits(
			form.units.filter((/** @type {string} */ _, /** @type {number} */ i) => i !== index)
		);
		// A default that is gone falls back to the first unit left.
		if (form.defaultUnit === gone) form.defaultUnit = form.units[0];
		if (form.cryptoUnit === gone) form.cryptoUnit = form.units[0];
	}

	/** @param {string} key @param {string} currency */
	const invalid = (key, currency) =>
		Boolean(form?.issuer.crypto[key]?.trim()) && !payToAddress(currency, form.issuer.crypto);

	/** The payout service's address, flagged when the app would not talk to it. */
	let payoutInvalid = $derived(Boolean(form?.payout?.origin) && !payoutOrigin(form.payout.origin));
	/**
	 * The payout box differs from what is saved. Paying out on request asks
	 * the saved service, so its buttons wait for "Speichern".
	 */
	let payoutUnsaved = $derived.by(() => {
		const kept = app.settings?.payout;
		if (!form?.payout || !kept) return false;
		const typed = normalisePayout(form.payout);
		return typed.bitcoin !== kept.bitcoin || typed.origin !== kept.origin;
	});

	/** This passkey's number circle, as the form has it. */
	let circle = $derived(form && app.did ? circleOf(form, app.did) : null);
	/** Every number given out in these books, by whichever passkey. */
	let numbers = $derived(
		app.invoices
			.filter((invoice) => invoice.state === 'issued' && invoice.number)
			.map((invoice) => String(invoice.number))
	);

	/** Filled in only for an invoice paid on a chain, so never "still empty" here. */
	const CHAIN_ONLY = ['netzwerk', 'network', 'adresse', 'payTo'];
	const labels = documentLabels((key) => t(key));

	/**
	 * The letter as an example invoice would carry it, with this issuer's own
	 * details, and what in it would not come out right: headings nobody knows,
	 * placeholders nobody can fill, and ones the settings leave empty.
	 */
	let letter = $derived.by(() => {
		const template = form?.template ?? '';
		const unknownNames = unknownPlaceholders(template);
		const parsed = parseTemplate(template);
		const view = {
			intro: /** @type {any[]} */ ([]),
			payment: /** @type {any[]} */ ([]),
			closing: /** @type {any[]} */ ([]),
			/** A block for the payment that only the classic design prints. */
			paymentUnused: Boolean(parsed.blocks.payment) && form?.layout !== CLASSIC,
			unknownHeadings: parsed.unknown,
			unknownNames,
			empty: /** @type {string[]} */ ([])
		};
		if (!form) return view;
		try {
			const model = documentModel(
				// The words as they are typed, without the letter an empty box would get.
				{ ...sampleInvoice($state.snapshot(form), '2026-001'), template },
				labels
			);
			view.intro = model.intro;
			view.payment = model.paymentBlock;
			view.closing = model.closing;
			view.empty = [...new Set(model.missingPlaceholders)].filter(
				(name) => !unknownNames.includes(name) && !CHAIN_ONLY.includes(name)
			);
		} catch {
			// An issuer half filled in: the letter still shows once it reads.
		}
		return view;
	});

	/** @type {HTMLTextAreaElement | undefined} */
	let editor = $state();

	/** Put a placeholder where the cursor is. @param {string} name */
	function insertPlaceholder(name) {
		const text = form.template ?? '';
		const at = editor?.selectionStart ?? text.length;
		const end = editor?.selectionEnd ?? at;
		const token = `{{${name}}}`;
		form.template = text.slice(0, at) + token + text.slice(end);
		requestAnimationFrame(() => {
			editor?.focus();
			editor?.setSelectionRange(at + token.length, at + token.length);
		});
	}

	function downloadTemplate() {
		const blob = new Blob([form.template ?? ''], { type: 'text/markdown' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = 'rechnungsvorlage.md';
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	/** @param {Event} event */
	async function uploadTemplate(event) {
		const input = /** @type {HTMLInputElement} */ (event.currentTarget);
		const file = input.files?.[0];
		if (file) form.template = await file.text();
		input.value = '';
	}

	function resetTemplate() {
		form.template = t(
			form.layout === CLASSIC ? 'invoice.template.defaultClassic' : 'invoice.template.default'
		);
	}

	async function save() {
		const store = currentStore();
		if (!store || !form) return;
		busy = true;
		try {
			// What is typed while it is written stays a change nobody saved.
			const written = $state.snapshot(form);
			await saveSettings(store, written);
			kept = JSON.stringify(written);
			saved = true;
		} finally {
			busy = false;
		}
	}

	/** Back to what is kept; whatever was typed since is gone. */
	function discard() {
		if (!app.settings || !confirm(t('invoice.app.settings.discardConfirm'))) return;
		readForm();
		newUnit = '';
	}

	/**
	 * The page's chapters and the boxes in each, in the order of the page: what
	 * the jump menu lists, and the anchors it jumps to. The first three are the
	 * form "Speichern" writes; the keys and the backup act at once.
	 */
	const chapters = [
		{
			id: 'unternehmen',
			label: t('invoice.app.settings.chapterCompany'),
			items: [
				{ id: 'aussteller', label: t('invoice.app.settings.issuer') },
				{ id: 'handelsregister', label: t('invoice.settings.registerHeading') },
				{ id: 'xrechnung', label: t('invoice.app.settings.eInvoice') }
			]
		},
		{
			id: 'zahlung',
			label: t('invoice.app.settings.chapterPayment'),
			items: [
				{ id: 'bank', label: t('invoice.app.settings.bank') },
				{ id: 'krypto', label: t('invoice.app.settings.cryptoShort') },
				{ id: 'bitcoin-zahlung', label: t('invoice.app.settings.payout') }
			]
		},
		{
			id: 'rechnungen',
			label: t('invoice.app.settings.chapterInvoices'),
			items: [
				{ id: 'vorgaben', label: t('invoice.app.settings.defaults') },
				{ id: 'nummernkreis', label: t('invoice.app.settings.numbers') },
				{ id: 'einheiten', label: t('invoice.app.settings.units') },
				{ id: 'gestaltung', label: t('invoice.app.settings.design') },
				{ id: 'textvorlage', label: t('invoice.template.heading') }
			]
		},
		{
			id: 'sicherheit',
			label: t('invoice.app.settings.chapterSecurity'),
			items: [
				{ id: 'schluessel', label: t('keys.heading') },
				{ id: 'sicherung', label: t('backup.heading') }
			]
		}
	];

	const input = 'w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm';
	const label = 'block text-xs text-faint';
	/** A jump lands below the row of chapters that stays at the top of a narrow screen. */
	const anchor = 'scroll-mt-14 lg:scroll-mt-4';
	const frame = `grid gap-3 rounded-lg border border-border bg-surface p-4 ${anchor}`;
	const box = `${frame} sm:grid-cols-2`;
	// Floated, a legend is no longer drawn into the border: it is the first
	// cell of the box's grid, a heading inside the box as the keys and the
	// backup have one.
	const legend =
		'float-left col-span-full flex flex-wrap items-center gap-x-2 gap-y-1 p-0 text-sm font-medium text-heading';
	const badge = 'rounded-full border border-border px-2 py-0.5 text-xs font-normal text-faint';
	// A box that folds: its heading is the line that opens it, its fields are a
	// group of their own below.
	const fold = `group rounded-lg border border-border bg-surface ${anchor}`;
	const foldHeading =
		'flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-lg p-4 text-sm font-medium text-heading group-open:pb-3 [&::-webkit-details-marker]:hidden';
	const folded = 'grid gap-3 px-4 pb-4';
	const chapter = `space-y-3 ${anchor}`;
	const chapterHeading = 'text-base font-semibold text-heading';
</script>

<svelte:window onhashchange={unfoldAnchor} />

{#snippet foldHead(
	/** @type {keyof typeof open} */ id,
	/** @type {string} */ title,
	/** @type {string} */ note
)}
	<summary class={foldHeading}>
		<svg
			class="size-3 shrink-0 text-faint transition-transform group-open:rotate-90"
			viewBox="0 0 12 12"
			fill="none"
			stroke="currentColor"
			stroke-width="1.75"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" /></svg
		>
		<span id="{id}-titel">{title}</span>
		<span class={badge}>{note}</span>
		{#if !open[id]}
			<span class="ml-auto text-xs font-normal text-faint" data-testid="fold-state"
				>{foldHint(id)}</span
			>
		{/if}
	</summary>
{/snippet}

<h1 class="mb-4 text-lg font-semibold text-heading">{t('invoice.app.settings.heading')}</h1>

<div class="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:items-start lg:gap-8">
	<SettingsNav {chapters} onjump={unfold} />

	<div class="space-y-8">
		{#if form}
			<!-- A field reached with the keyboard stays clear of the bar at the bottom. -->
			<div
				class="space-y-8 [&_input]:scroll-mb-24 [&_select]:scroll-mb-24 [&_textarea]:scroll-mb-24"
				data-testid="settings"
			>
				<section id="unternehmen" class={chapter}>
					<header>
						<h2 class={chapterHeading}>{t('invoice.app.settings.chapterCompany')}</h2>
						<p class="text-xs text-faint">{t('invoice.app.settings.chapterCompanyHint')}</p>
					</header>

					<fieldset id="aussteller" class={box}>
						<legend class={legend}>{t('invoice.app.settings.issuer')}</legend>
						<p class="text-xs text-faint sm:col-span-2">{t('invoice.app.settings.issuerHint')}</p>
						<label class="text-sm sm:col-span-2"
							><span class={label}>{t('invoice.app.settings.name')}</span>
							<input class={input} bind:value={form.issuer.name} data-testid="issuer-name" /></label
						>
						<label class="text-sm sm:col-span-2"
							><span class={label}>{t('invoice.app.settings.address')}</span>
							<textarea
								class={input}
								rows="3"
								bind:value={form.issuer.address}
								data-testid="issuer-address"></textarea></label
						>
						<label class="text-sm"
							><span class={label}>{t('invoice.app.settings.taxNumber')}</span>
							<input class={input} bind:value={form.issuer.taxNumber} /></label
						>
						<label class="text-sm"
							><span class={label}>{t('invoice.app.settings.vatId')}</span>
							<input class={input} bind:value={form.issuer.vatId} /></label
						>
						<label class="text-sm"
							><span class={label}>{t('invoice.app.settings.email')}</span>
							<input type="email" class={input} bind:value={form.issuer.email} /></label
						>
						<label class="text-sm"
							><span class={label}>{t('invoice.app.settings.phone')}</span>
							<input class={input} bind:value={form.issuer.phone} /></label
						>
						<label class="text-sm"
							><span class={label}>{t('invoice.app.settings.web')}</span>
							<input class={input} bind:value={form.issuer.web} /></label
						>
					</fieldset>

					<details
						id="handelsregister"
						class={fold}
						bind:open={open.handelsregister}
						data-testid="issuer-register"
					>
						{@render foldHead(
							'handelsregister',
							t('invoice.settings.registerHeading'),
							t('invoice.app.settings.registerOnly')
						)}
						<fieldset class="{folded} sm:grid-cols-3" aria-labelledby="handelsregister-titel">
							<label class="text-sm"
								><span class={label}>{t('invoice.settings.registerCourt')}</span>
								<input class={input} bind:value={form.issuer.register.court} /></label
							>
							<label class="text-sm"
								><span class={label}>{t('invoice.settings.registerNumber')}</span>
								<input class={input} bind:value={form.issuer.register.number} /></label
							>
							<label class="text-sm"
								><span class={label}>{t('invoice.settings.managingDirector')}</span>
								<input
									class={input}
									bind:value={form.issuer.register.managingDirector}
									data-testid="issuer-managing-director"
								/></label
							>
						</fieldset>
					</details>

					<details
						id="xrechnung"
						class={fold}
						bind:open={open.xrechnung}
						data-testid="issuer-e-invoice"
					>
						{@render foldHead(
							'xrechnung',
							t('invoice.app.settings.eInvoice'),
							t('invoice.app.settings.eInvoiceOnly')
						)}
						<fieldset class="{folded} grid-cols-12" aria-labelledby="xrechnung-titel">
							<p class="col-span-full text-xs text-faint">
								{t('invoice.app.settings.eInvoiceHint')}
							</p>
							<label class="col-span-full text-sm sm:col-span-5"
								><span class={label}>{t('invoice.app.settings.contactName')}</span>
								<input
									class={input}
									bind:value={form.issuer.contactName}
									data-testid="issuer-contact"
								/></label
							>
							<label class="col-span-3 text-sm sm:col-span-2"
								><span class={label}>{t('invoice.app.settings.postcode')}</span>
								<input
									class={input}
									bind:value={form.issuer.postcode}
									onfocus={fillPostal}
									data-testid="issuer-postcode"
								/></label
							>
							<label class="col-span-6 text-sm sm:col-span-3"
								><span class={label}>{t('invoice.app.settings.city')}</span>
								<input
									class={input}
									bind:value={form.issuer.city}
									data-testid="issuer-city"
								/></label
							>
							<label
								class="col-span-3 text-sm sm:col-span-2"
								title={t('invoice.app.settings.countryHint')}
								><span class={label}>{t('invoice.app.settings.country')}</span>
								<input
									class={input}
									value={form.issuer.country}
									oninput={(e) =>
										(form.issuer.country = e.currentTarget.value.trim().toUpperCase())}
									maxlength="2"
									placeholder="DE"
									data-testid="issuer-country"
								/></label
							>
						</fieldset>
					</details>
				</section>

				<section id="zahlung" class={chapter}>
					<header>
						<h2 class={chapterHeading}>{t('invoice.app.settings.chapterPayment')}</h2>
						<p class="text-xs text-faint">{t('invoice.app.settings.chapterPaymentHint')}</p>
					</header>

					<fieldset id="bank" class="{frame} sm:grid-cols-12">
						<legend class={legend}>{t('invoice.app.settings.bank')}</legend>
						<label class="text-sm sm:col-span-4"
							><span class={label}>{t('invoice.app.settings.bankName')}</span>
							<input class={input} bind:value={form.issuer.bank.name} /></label
						>
						<label class="text-sm sm:col-span-5"
							><span class={label}>{t('invoice.app.settings.iban')}</span>
							<input class={input} bind:value={form.issuer.bank.iban} /></label
						>
						<label class="text-sm sm:col-span-3"
							><span class={label}>{t('invoice.app.settings.bic')}</span>
							<input class={input} bind:value={form.issuer.bank.bic} /></label
						>
					</fieldset>

					<details id="krypto" class={fold} bind:open={open.krypto} data-testid="issuer-crypto">
						{@render foldHead(
							'krypto',
							t('invoice.app.settings.crypto'),
							t('invoice.app.settings.optional')
						)}
						<fieldset class="{folded} sm:grid-cols-2" aria-labelledby="krypto-titel">
							<p class="text-xs text-faint sm:col-span-2">{t('invoice.app.settings.cryptoHint')}</p>
							{#each cryptoFields as [key, currency] (key)}
								<label class="text-sm"
									><span class={label}>{t(`invoice.app.settings.${key}`)}</span>
									<input
										class="{input} font-mono {invalid(key, currency) ? 'border-danger' : ''}"
										bind:value={form.issuer.crypto[key]}
										spellcheck="false"
										data-testid={`crypto-${key}`}
									/>
									{#if invalid(key, currency)}
										<span class="text-xs text-danger" data-testid={`crypto-${key}-invalid`}
											>{t('invoice.app.settings.invalidAddress')}</span
										>
									{/if}
								</label>
							{/each}
						</fieldset>
					</details>

					<details
						id="bitcoin-zahlung"
						class={fold}
						bind:open={open['bitcoin-zahlung']}
						data-testid="payout-settings"
					>
						{@render foldHead(
							'bitcoin-zahlung',
							t('invoice.app.settings.payout'),
							t('invoice.app.settings.optional')
						)}
						<fieldset class="{folded} sm:grid-cols-2" aria-labelledby="bitcoin-zahlung-titel">
							<p class="text-xs text-faint sm:col-span-2">{t('invoice.app.settings.payoutHint')}</p>
							<label class="flex items-center gap-2 text-sm sm:col-span-2"
								><input
									type="checkbox"
									bind:checked={form.payout.bitcoin}
									data-testid="payout-bitcoin"
								/>{t('invoice.app.settings.payoutBitcoin')}</label
							>
							<label class="text-sm sm:col-span-2"
								><span class={label}>{t('invoice.app.settings.payoutOrigin')}</span>
								<input
									class="{input} font-mono {payoutInvalid ? 'border-danger' : ''}"
									bind:value={form.payout.origin}
									spellcheck="false"
									inputmode="url"
									data-testid="payout-origin"
								/>
								{#if payoutInvalid}
									<span class="text-xs text-danger" data-testid="payout-origin-invalid"
										>{t('invoice.app.settings.payoutOriginInvalid')}</span
									>
								{/if}
							</label>
							{#if app.backup.address}
								<p class="text-xs text-faint sm:col-span-2">
									{t('invoice.app.settings.payoutAddress')}
									<code class="break-all text-text" data-testid="payout-address"
										>{app.backup.address}</code
									>
								</p>
							{/if}
							<PayoutRequest unsaved={payoutUnsaved} />
						</fieldset>
					</details>
				</section>

				<section id="rechnungen" class={chapter}>
					<header>
						<h2 class={chapterHeading}>{t('invoice.app.settings.chapterInvoices')}</h2>
						<p class="text-xs text-faint">{t('invoice.app.settings.chapterInvoicesHint')}</p>
					</header>

					<fieldset id="vorgaben" class={box}>
						<legend class={legend}>{t('invoice.app.settings.defaults')}</legend>
						<label class="text-sm"
							><span class={label}>{t('invoice.app.settings.taxMode')}</span>
							<select class={input} bind:value={form.taxMode}>
								{#each TAX_MODES as mode (mode)}
									<option value={mode}>{t(`invoice.app.taxModes.${mode}`)}</option>
								{/each}
							</select></label
						>
						<label class="text-sm"
							><span class={label}>{t('invoice.app.settings.paymentTerms')}</span>
							<input
								type="number"
								min="0"
								class={input}
								bind:value={form.paymentTermsDays}
							/></label
						>
						<label class="text-sm"
							><span class={label}>{t('invoice.app.settings.format')}</span>
							<select class={input} bind:value={form.eInvoice} data-testid="default-format">
								{#each E_INVOICE_FORMATS as format (format)}
									<option value={format}>{t(`invoice.app.editor.eInvoiceFormats.${format}`)}</option
									>
								{/each}
							</select></label
						>
						<p class="self-end text-xs text-faint">{t('invoice.app.settings.formatHint')}</p>
					</fieldset>

					{#if app.did && circle}
						<fieldset id="nummernkreis" class={box} data-testid="number-series">
							<legend class={legend}>{t('invoice.app.settings.numbers')}</legend>
							{#key readings}
								<NumberSeries
									bind:circle={() => circle, (made) => (form.circles[String(app.did)] = made)}
									did={app.did}
									issued={numbers}
									{input}
									{label}
								/>
							{/key}
						</fieldset>
					{/if}

					<fieldset id="einheiten" class={box}>
						<legend class={legend}>{t('invoice.app.settings.units')}</legend>
						<p class="text-xs text-faint sm:col-span-2">{t('invoice.app.settings.unitsHint')}</p>
						<ul class="flex flex-wrap gap-2 sm:col-span-2" data-testid="units">
							{#each form.units as name, index (name)}
								<li
									class="flex items-center gap-1 rounded-full border border-border px-3 py-1 text-sm"
									data-testid="unit"
								>
									{name}
									<button
										type="button"
										class="text-faint hover:text-danger disabled:opacity-30"
										disabled={form.units.length <= 1}
										onclick={() => removeUnit(index)}
										aria-label={t('invoice.app.settings.unitRemove', { unit: name })}
										data-testid="unit-remove">✕</button
									>
								</li>
							{/each}
						</ul>
						<div class="flex gap-2 sm:col-span-2">
							<input
								class={input}
								bind:value={newUnit}
								maxlength={UNIT_MAX_LENGTH}
								placeholder={t('invoice.app.settings.unitNew')}
								onkeydown={(e) => {
									if (e.key === 'Enter') {
										e.preventDefault();
										addUnit();
									}
								}}
								data-testid="unit-new"
							/>
							<button
								type="button"
								class="rounded-md border border-border px-3 py-1.5 text-sm"
								disabled={!newUnit.trim()}
								onclick={addUnit}
								data-testid="unit-add">{t('invoice.app.settings.unitAdd')}</button
							>
						</div>
						<label class="text-sm"
							><span class={label}>{t('invoice.app.settings.defaultUnit')}</span>
							<select class={input} bind:value={form.defaultUnit} data-testid="default-unit">
								{#each form.units as name (name)}<option value={name}>{name}</option>{/each}
							</select></label
						>
						<label class="text-sm"
							><span class={label}>{t('invoice.app.settings.cryptoUnit')}</span>
							<select class={input} bind:value={form.cryptoUnit} data-testid="crypto-unit">
								{#each form.units as name (name)}<option value={name}>{name}</option>{/each}
							</select></label
						>
					</fieldset>

					<fieldset id="gestaltung" class={box} data-testid="design">
						<legend class={legend}>{t('invoice.app.settings.design')}</legend>
						<InvoiceDesign bind:form {circle} issued={numbers} {label} />
					</fieldset>

					<fieldset id="textvorlage" class="{frame} lg:grid-cols-2" data-testid="template-section">
						<legend class={legend}>{t('invoice.template.heading')}</legend>
						<p class="text-xs text-faint lg:col-span-2">{t('invoice.template.hint')}</p>
						<label class="text-sm"
							><span class={label}>{t('invoice.template.editorLabel')}</span>
							<textarea
								bind:this={editor}
								class="{input} min-h-64 font-mono"
								rows="14"
								spellcheck="false"
								bind:value={form.template}
								data-testid="template-editor"></textarea></label
						>
						<div class="text-sm">
							<span class={label}>{t('invoice.template.preview')}</span>
							<div
								class="min-h-64 space-y-3 rounded-md border border-border p-3"
								data-testid="template-preview"
							>
								{#if letter.intro.length + letter.payment.length + letter.closing.length === 0}
									<p class="text-faint">{t('invoice.app.settings.templateNone')}</p>
								{/if}
								{#if letter.intro.length > 0}
									<div class="space-y-2"><TemplateText blocks={letter.intro} /></div>
								{/if}
								{#if letter.payment.length > 0 || (letter.intro.length > 0 && letter.closing.length > 0)}
									<p class="text-center text-xs text-faint">
										{t(
											letter.payment.length > 0
												? 'invoice.app.settings.templateFigures'
												: 'invoice.app.settings.templateLines'
										)}
									</p>
								{/if}
								{#if letter.payment.length > 0}
									<div class="space-y-2" data-testid="template-payment">
										<TemplateText blocks={letter.payment} />
									</div>
								{/if}
								{#if letter.closing.length > 0}
									<div class="space-y-2"><TemplateText blocks={letter.closing} /></div>
								{/if}
							</div>
						</div>
						{#if letter.paymentUnused || letter.unknownHeadings.length > 0 || letter.unknownNames.length > 0 || letter.empty.length > 0}
							<ul
								class="space-y-1 text-sm text-heading lg:col-span-2"
								data-testid="template-warnings"
							>
								{#if letter.paymentUnused}
									<li>{t('invoice.app.settings.templatePaymentUnused')}</li>
								{/if}
								{#if letter.unknownHeadings.length > 0}
									<li>
										{t('invoice.template.unknownHeading', {
											names: letter.unknownHeadings.join(', ')
										})}
									</li>
								{/if}
								{#if letter.unknownNames.length > 0}
									<li>
										{t('invoice.template.unknownPlaceholder', {
											names: letter.unknownNames.join(', ')
										})}
									</li>
								{/if}
								{#if letter.empty.length > 0}
									<li>
										{t('invoice.app.settings.templateEmpty', { names: letter.empty.join(', ') })}
									</li>
								{/if}
							</ul>
						{/if}
						<div class="text-sm lg:col-span-2">
							<span class={label}>{t('invoice.template.placeholders')}</span>
							<div class="mt-1 flex flex-wrap gap-1">
								{#each TEMPLATE_PLACEHOLDERS.de as name (name)}
									<button
										type="button"
										class="rounded border border-border px-1.5 py-0.5 font-mono text-xs hover:bg-surface-2"
										onclick={() => insertPlaceholder(name)}>{`{{${name}}}`}</button
									>
								{/each}
							</div>
						</div>
						<div class="flex flex-wrap items-center gap-2 lg:col-span-2">
							<button
								type="button"
								class="rounded-md border border-border px-3 py-1.5 text-sm"
								onclick={downloadTemplate}
								data-testid="template-download">{t('invoice.template.download')}</button
							>
							<label class="cursor-pointer rounded-md border border-border px-3 py-1.5 text-sm"
								>{t('invoice.template.upload')}<input
									type="file"
									accept=".md,.markdown,.txt,text/markdown,text/plain"
									class="sr-only"
									onchange={uploadTemplate}
									data-testid="template-upload"
								/></label
							>
							<button
								type="button"
								class="rounded-md border border-border px-3 py-1.5 text-sm"
								onclick={resetTemplate}
								data-testid="template-reset">{t('invoice.template.reset')}</button
							>
						</div>
						<p class="text-xs text-faint lg:col-span-2">{t('invoice.template.frozen')}</p>
					</fieldset>
				</section>

				<!-- "Speichern" for the three chapters above: it stays at the bottom of
				     the screen while they are in view and rests here, above the keys
				     and the backup, which act at once. -->
				<div
					class="sticky bottom-2 z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border bg-surface px-4 py-2.5 shadow-lg {unsaved
						? 'border-data'
						: 'border-border'}"
					data-testid="save-bar"
				>
					<p class="flex items-center gap-2 text-sm" role="status">
						{#if unsaved}
							<span class="size-2 shrink-0 rounded-full bg-data" aria-hidden="true"></span>
							<span class="text-heading" data-testid="settings-unsaved"
								>{t('invoice.app.settings.unsaved')}</span
							>
						{:else if saved}
							<span class="text-success">{t('invoice.app.settings.saved')}</span>
						{:else}
							<span class="text-faint">{t('invoice.app.settings.unchanged')}</span>
						{/if}
					</p>
					<div class="ml-auto flex items-center gap-2">
						{#if unsaved}
							<button
								type="button"
								class="rounded-md border border-border bg-surface px-3 py-2 text-sm text-heading hover:bg-surface-2 disabled:opacity-50"
								disabled={busy}
								onclick={discard}
								data-testid="discard-settings">{t('invoice.app.settings.discard')}</button
							>
						{/if}
						<button
							type="button"
							class="rounded-md border px-4 py-2 text-sm font-medium disabled:opacity-50 {unsaved
								? 'border-coral-700 bg-coral-700 text-white hover:bg-coral-800'
								: 'border-border bg-surface text-heading hover:bg-surface-2'}"
							disabled={busy}
							onclick={save}
							data-testid="save-settings">{t('invoice.app.settings.save')}</button
						>
					</div>
				</div>
			</div>
		{/if}

		<section id="sicherheit" class={chapter}>
			<header>
				<h2 class={chapterHeading}>{t('invoice.app.settings.chapterSecurity')}</h2>
				<p class="text-xs text-faint">{t('invoice.app.settings.chapterSecurityHint')}</p>
			</header>
			<KeysSection />
			<BackupSection />
		</section>
	</div>
</div>
