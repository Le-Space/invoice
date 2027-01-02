<script>
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { INVOICE_CURRENCIES } from '@le-space/invoice/currency';
	import { CURRENCY_NETWORKS, NETWORKS } from '@le-space/invoice/networks';
	import {
		draftProblems,
		draftWarnings,
		emptyLine,
		invoiceTotals,
		moneyUnit,
		setCurrency,
		upgradeInvoice
	} from '@le-space/invoice/records';
	import { formatAmount, formatMoney, parseAmount, parseQuantity } from '@le-space/invoice/money';
	import { formatDay } from '@le-space/invoice/document';
	import {
		PRICE_ASSETS,
		RATE_SOURCES,
		cryptoLine,
		cryptoSubtotals
	} from '@le-space/invoice/crypto-lines';
	import { invoiceLabels } from '#lib/invoice-labels.js';
	import { hasZugferd } from '@le-space/invoice/facturx';
	import { invoiceFileName, invoicePdfBytes } from '@le-space/invoice/pdf';
	import { isEigenbeleg } from '@le-space/invoice/eigenbeleg';
	import {
		E_INVOICE_FORMATS,
		eInvoiceRules,
		postalFromAddress,
		wantsXRechnung
	} from '@le-space/invoice/xrechnung-rules';
	import { hasXRechnung, xrechnungFileName, xrechnungXml } from '@le-space/invoice/xrechnung';
	import { TAX_MODES, taxModeNeedsCountry } from '@le-space/invoice/tax-modes';
	import {
		knownNumber,
		numberForCustomer,
		numberedCustomers
	} from '@le-space/invoice/customer-numbers';
	import { INVOICE_LANGUAGES, invoiceLanguage } from '@le-space/invoice/presentation';
	import {
		eigenbelegFileName,
		eigenbelegLabels,
		eigenbelegPdfBytes,
		eigenbelegRows
	} from '@le-space/invoice/eigenbeleg-pdf';
	import { list, t } from '#lib/i18n/index.js';
	import {
		INVOICE_CURRENCY,
		OTHER,
		agreedIn,
		agreeInCrypto,
		agreeInCurrency
	} from '#lib/agreed-price.js';
	import {
		app,
		checkPaymentPage,
		closePaymentPage,
		currentStore,
		issuingPayout,
		pageStepOf,
		settlePaymentPage
	} from '#lib/session.svelte.js';
	import {
		isAwaitingPaymentPage,
		paidIn,
		servicePaymentOf,
		shortTransaction,
		transactionUrl
	} from '#lib/payment-page.js';
	import {
		canMarkPaid,
		closeCancelledPaymentPage,
		draftCancellation,
		draftPreview,
		issueDraft,
		markPaid,
		paymentOf,
		saveDraft,
		takeBackMark,
		today
	} from '#lib/invoices.js';
	import InvoicePreview from '#lib/InvoicePreview.svelte';
	import LineText from '#lib/LineText.svelte';
	import { PayoutError } from '#lib/payout.js';
	import { dueOn, fromHand, fromPayoutService, toldTwice } from '@le-space/invoice/payments';
	import PaymentBadge from '#lib/PaymentBadge.svelte';
	import { buildFiles, canShareAnyFile, mailtoUrl, sharedParts, shareFiles } from '#lib/share.js';
	import ContactSearch from '#lib/contacts/ContactSearch.svelte';
	import FormLinkRequest from '#lib/contacts/FormLinkRequest.svelte';
	import NewCustomer from '#lib/contacts/NewCustomer.svelte';
	import WaitingCards from '#lib/contacts/WaitingCards.svelte';
	import { customerNumberOf, fillCustomer } from '#lib/contacts/cards.js';
	import CustomerNumber from '#lib/CustomerNumber.svelte';

	let id = $derived(page.params.id);
	let stored = $derived(app.invoices.find((invoice) => invoice.id === id) ?? null);

	/** The draft being edited; a copy, written back on "Speichern". @type {any} */
	let draft = $state(null);
	/** What was typed into each price field, so a half-typed price stays as typed. @type {string[]} */
	let priceText = $state([]);
	/**
	 * What each line's price was agreed in, as chosen: "Andere" stays chosen while
	 * a symbol is typed that the list has too. `before` is what the line said in
	 * the invoice's currency, so that a wrong choice costs nothing.
	 * @type {{ choice: string, before?: import('#lib/agreed-price.js').Before | null }[]}
	 */
	let agreed = $state([]);
	let saved = $state(false);
	let busy = $state(false);
	/** @type {string | null} */
	let error = $state(null);
	let previewOpen = $state(false);
	/** The card picked in the address book, with what it does not say. */
	let picked = $state(/** @type {{ noCountry: boolean, truncated: boolean } | null} */ (null));
	/** Who has which customer number, by the other invoices. */
	let numbered = $derived(numberedCustomers(app.invoices, id));
	/**
	 * The customer number the app put in the draft itself, '' for one that a
	 * person typed or chose: only the app's own goes when the customer changes.
	 */
	let filledNumber = '';
	/** The draft as issuing it now would show it; nothing of it is stored. */
	let preview = $derived.by(() => {
		if (draft?.state !== 'draft') return null;
		try {
			return draftPreview($state.snapshot(draft), app.settings);
		} catch {
			return null;
		}
	});
	/** In the language the draft will be issued in (`invoiceLabels`). */
	let previewLabels = $derived(invoiceLabels(preview ?? draft));

	// A new invoice (another id) starts a new copy; a refresh of the same one
	// while editing does not throw away what was typed.
	let loadedId = '';
	$effect(() => {
		if (stored && stored.id !== loadedId) {
			loadedId = stored.id;
			draft = structuredClone($state.snapshot(stored));
			picked = null;
			const known = knownNumber(draft.customer ?? {}, numberedCustomers(app.invoices, stored.id));
			filledNumber = known?.sure && known.number === draft.customer?.number ? known.number : '';
			ensureRate();
			priceText = (draft.lines ?? []).map((/** @type {any} */ line) =>
				formatAmount(line.unitPrice, moneyUnit(draft))
			);
			agreed = (draft.lines ?? []).map((/** @type {any} */ line) => ({ choice: agreedIn(line) }));
		}
	});

	let unit = $derived(draft ? moneyUnit(draft) : { code: 'EUR', decimals: 2 });
	let eigenbeleg = $derived(isEigenbeleg(stored));
	let issued = $derived(stored?.state === 'issued' || eigenbeleg);
	let problems = $derived(
		draft && !issued ? draftProblems(draft, { issuer: app.settings?.issuer }) : []
	);
	let warnings = $derived(draft && !issued ? draftWarnings(draft) : []);
	let totals = $derived.by(() => {
		try {
			return draft ? invoiceTotals(draft) : null;
		} catch {
			return null;
		}
	});
	/**
	 * Whether the lines say what their price was agreed in: only euros are
	 * computed from crypto. A line already in crypto says so in any invoice.
	 */
	let showsAsset = $derived(
		Boolean(draft && !draft.cancels && draft.currency === 'EUR') ||
			agreed.some((line) => line.choice !== INVOICE_CURRENCY)
	);

	/**
	 * A line another app proposed keeps what that app booked, a Storno what it
	 * takes back; and a line turns to crypto only in an invoice in euros.
	 *
	 * @param {any} line
	 */
	function assetFixed(line) {
		if (draft.cancels || (line.source && !line.crypto)) return true;
		return draft.currency !== 'EUR' && !line.crypto;
	}
	let networks = $derived(draft ? (CURRENCY_NETWORKS[draft.currency] ?? []) : []);
	let payment = $derived(issued && !eigenbeleg ? paymentOf(stored, today()) : null);
	/** An issued invoice to a customer who gets an XRechnung, and has what it needs. */
	let xml = $derived(issued && !eigenbeleg && hasXRechnung(stored));
	/** An issued invoice whose PDF is a ZUGFeRD / Factur-X, with the XML inside. */
	let zugferd = $derived(issued && !eigenbeleg && hasZugferd(stored));
	/** The payments told of so far, as stored (they change while the invoice does not). */
	let payments = $derived(/** @type {any[]} */ (stored?.payments ?? []));
	/** The payment page: what the payout service confirmed, and what it said this session. */
	let pagePaid = $derived(servicePaymentOf(stored));
	let pageAsked = $derived(stored ? (app.paymentPages[stored.id] ?? null) : null);
	/** What the service still has to be told: paid another way, or not after all. */
	let pageStep = $derived(stored ? pageStepOf(stored) : null);
	/** The invoice was paid another way, and these books had its page closed. */
	let pageClosedHere = $derived(
		Boolean(stored && app.closedPages[stored.id] && !stored.cancelledBy) && pageStep === null
	);
	/** The page is closed as paid another way, and the invoice is open in these books. */
	let pageShut = $derived(
		pageStep === 'reopen' ||
			Boolean(
				!stored?.cancelledBy &&
				pageStep === null &&
				!pageClosedHere &&
				pageAsked?.page?.state === 'cancelled' &&
				pageAsked.page.elsewhere
			)
	);
	/** The page can still take a payment, as far as anybody told. */
	let pageOpen = $derived(
		!pagePaid &&
			!pageClosedHere &&
			!pageShut &&
			pageStep === null &&
			!['paid', 'cancelled'].includes(pageAsked?.page?.state ?? '')
	);

	// Opened: ask the service once whether the page was paid. The button asks again.
	let askedId = '';
	$effect(() => {
		if (!stored || stored.id === askedId) return;
		if (!isAwaitingPaymentPage(stored, { cancelled: true })) return;
		askedId = stored.id;
		checkPaymentPage(stored.id);
	});

	/** @param {import('#lib/payment-page.js').PaymentPageState} said */
	function pageStateText(said) {
		// Until the books have the payment, a moment later (`pagePaid`).
		if (said.state === 'paid') {
			return t('invoice.app.editor.paymentPageStates.paid', {
				date: formatDay(today(said.settledAt ? new Date(said.settledAt) : new Date()))
			});
		}
		if (said.state === 'review') return t('invoice.app.editor.paymentPageStates.review');
		if (said.state === 'cancelled') return t('invoice.app.editor.paymentPageClosed');
		return t(`invoice.app.editor.paymentPageStates.${said.transactions.length ? 'seen' : 'open'}`);
	}

	/** An invoice not in euros asks for the rate its VAT is converted at. */
	function ensureRate() {
		if (draft && draft.currency !== 'EUR' && !draft.eurRate) {
			draft.eurRate = { eurPerUnit: '', source: '', date: draft.deliveryDate };
		}
	}

	/** @param {string} code */
	function changeCurrency(code) {
		draft = setCurrency(draft, code);
		priceText = draft.lines.map((/** @type {any} */ line) =>
			formatAmount(line.unitPrice, moneyUnit(draft))
		);
		draft.lines.forEach((/** @type {any} */ line, /** @type {number} */ index) => {
			// A remembered price was one in the old currency, and so was one computed
			// from crypto: its figure must not go on as one in the new currency. A
			// Storno keeps its lines as they were issued, with their negative quantity.
			agreed[index].before = null;
			if (line.crypto && !draft.cancels) changeCrypto(index);
		});
		ensureRate();
	}

	/** @param {number} index @param {string} text */
	function changePrice(index, text) {
		priceText[index] = text;
		const units = parseAmount(text, unit);
		if (units !== null) draft.lines[index].unitPrice = units;
	}

	/** @param {number} index @param {string} text */
	function changeQuantity(index, text) {
		const quantity = parseQuantity(text);
		if (quantity !== null) draft.lines[index].quantity = quantity;
	}

	/** The units the settings keep, offered for every line (typing another is fine). */
	let units = $derived(/** @type {string[]} */ (app.settings?.units ?? []));

	function addLine() {
		draft.lines.push(emptyLine({ unit: app.settings?.defaultUnit ?? 'Stück' }));
		priceText.push(formatAmount('0', unit));
		agreed.push({ choice: INVOICE_CURRENCY });
	}

	const cryptoLabels = {
		subtitle: t('invoice.cryptoLine.subtitle'),
		transaction: t('invoice.cryptoLine.transaction')
	};

	/**
	 * What the line's price was agreed in. In crypto the amount and the rate are
	 * typed in, and the price in euros is computed.
	 *
	 * @param {number} index
	 * @param {string} choice
	 */
	function changeAsset(index, choice) {
		const line = draft.lines[index];
		if (choice === INVOICE_CURRENCY) {
			agreeInCurrency(line, $state.snapshot(agreed[index].before));
			agreed[index] = { choice };
			priceText[index] = formatAmount(line.unitPrice, unit);
			return;
		}
		const before = agreeInCrypto(line, choice, {
			unit: app.settings?.cryptoUnit ?? 'Pauschale',
			day: draft.deliveryDate || today()
		});
		agreed[index] = { choice, before: before ?? agreed[index].before };
		changeCrypto(index);
	}

	/** The crypto of a line as its fields name it. @param {any} line */
	function assetName(line) {
		return (
			String((line.crypto ?? line.source)?.asset ?? '')
				.trim()
				.toUpperCase() || t('invoice.app.editor.cryptoUnnamed')
		);
	}

	/** Price a crypto line again from what was typed. @param {number} index */
	function changeCrypto(index) {
		const line = draft.lines[index];
		const result = cryptoLine(line.crypto, unit, {
			description: line.description,
			vatRate: line.vatRate,
			unit: line.unit,
			labels: cryptoLabels
		});
		if ('line' in result) {
			Object.assign(line, {
				quantity: 1,
				unitPrice: result.line.unitPrice,
				subtitle: result.line.subtitle,
				details: result.line.details,
				source: result.line.source
			});
		} else {
			// Not a line yet: no price, and the draft says what is missing.
			Object.assign(line, { unitPrice: '0', subtitle: '', details: [] });
			delete line.source;
		}
		priceText[index] = formatAmount(line.unitPrice, unit);
	}

	/** Ways of paying the form suggests; any other can be typed. */
	const paidViaOptions = list('invoice.form.paidViaOptions');

	/**
	 * Already paid, or not: on, it starts from the invoice date (the person
	 * sets the real day of payment); off, nothing of it stays behind.
	 *
	 * @param {boolean} on
	 */
	function togglePaid(on) {
		if (on) {
			draft.paidOn = draft.issueDate;
		} else {
			Object.assign(draft, { paidOn: '', paidVia: '', paidReference: '' });
		}
	}

	/** @param {string} format */
	function changeFormat(format) {
		draft.customer.eInvoice = format;
		if (format === 'xrechnung' || format === 'zugferd') fillPostal();
	}

	/**
	 * The customer's post code, city and country for an XRechnung, from a
	 * "12345 Musterstadt" line of the address, where they are still empty.
	 */
	function fillPostal() {
		const customer = draft?.customer;
		if (!customer || !wantsXRechnung(draft) || customer.postcode || customer.city) return;
		const read = postalFromAddress(customer.address);
		if (!read.postcode) return;
		customer.postcode = read.postcode;
		customer.city = read.city;
		customer.country ||= read.country || (read.postcode.length === 5 ? 'DE' : '');
	}

	/**
	 * Fill the customer from the card picked in the address book; its `ref`
	 * stays with the customer (`contact`), to refresh it from the card later.
	 *
	 * @param {import('#lib/contacts/cards.js').Card} card
	 * @param {import('#lib/contacts/consumer.js').ContactsBook} book
	 */
	function takeCard(card, book) {
		const before = $state.snapshot(draft.customer);
		draft.customer = fillCustomer(before, card, {
			book: book.peerId,
			homeCountry: app.settings?.issuer?.country || 'DE'
		});
		picked = { noCountry: !draft.customer.country, truncated: Boolean(card.truncated) };
		renumber(card, before);
	}

	/**
	 * The customer changed, and the number goes with the customer
	 * (`numberForCustomer`). While the fields are typed, a number somebody typed
	 * is left alone: the field says when it is another customer's. A Storno
	 * keeps the customer of the invoice it takes back.
	 *
	 * @param {Pick<import('#lib/contacts/cards.js').Card, 'extras'>} [card] the card just taken
	 * @param {any} [before] the draft's customer before the card
	 */
	function renumber(card, before) {
		const number = draft.customer.number ?? '';
		const typed = number !== '' && number !== filledNumber;
		if (draft.cancels || (typed && !card)) return;
		const theirs = numberForCustomer($state.snapshot(draft.customer), numbered, {
			card: card ? customerNumberOf(card) : '',
			before: typed ? before : undefined
		});
		if (theirs !== number) draft.customer.number = filledNumber = theirs;
	}

	function unlinkCard() {
		delete draft.customer.contact;
		picked = null;
	}

	/**
	 * Fill the customer typed in the draft's own fields (NewCustomer.svelte).
	 * When its card waits for the address book, the customer says which
	 * (`contactPending`); the card's `ref` replaces it once the address book has
	 * taken it (contacts/outbox.js), while this is still a draft.
	 *
	 * @param {import('#lib/contacts/added-card.js').AddedCard} card
	 * @param {import('#lib/contacts/consumer.js').ContactsBook} book
	 * @param {string | null} waitingId
	 */
	function takeTyped(card, book, waitingId) {
		const before = $state.snapshot(draft.customer);
		draft.customer = fillCustomer(before, card, {
			book: book.peerId,
			homeCountry: app.settings?.issuer?.country || 'DE'
		});
		if (waitingId) draft.customer.contactPending = waitingId;
		picked = null;
		renumber(card, before);
	}

	// The card typed in this draft went out while it is open: its ref, as a picked card's.
	$effect(() => {
		const waitingId = draft?.state === 'draft' ? draft.customer?.contactPending : undefined;
		const sent = waitingId ? app.contacts.sent[waitingId] : undefined;
		if (!sent) return;
		draft.customer.contact = { book: sent.book, ref: sent.ref };
		delete draft.customer.contactPending;
	});

	/** @param {number} index */
	function removeLine(index) {
		draft.lines.splice(index, 1);
		priceText.splice(index, 1);
		agreed.splice(index, 1);
	}

	async function save() {
		const store = currentStore();
		if (!store) return;
		busy = true;
		error = null;
		try {
			await saveDraft(store, $state.snapshot(draft));
			saved = true;
			setTimeout(() => (saved = false), 1500);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	/**
	 * What the payout service could not do while issuing (Le-Space/invoice#88):
	 * shown on the issued invoice, which went out all the same.
	 * @type {import('#lib/invoices.js').PayoutWarning[]}
	 */
	let payoutWarnings = $state([]);
	let pageClosing = $state(false);
	// Another invoice opened: what was said about the last one goes.
	let warnedFor = '';
	$effect(() => {
		if ((id ?? '') !== warnedFor) {
			warnedFor = id ?? '';
			payoutWarnings = [];
			pageClosing = false;
			marking = false;
			markError = null;
		}
	});

	/** "Als bezahlt markieren": the form with the day the money came. */
	let marking = $state(false);
	let paidDay = $state('');
	/** @type {string | null} */
	let markError = $state(null);

	function toggleMarking() {
		marking = !marking;
		markError = null;
		paidDay = today();
	}

	/**
	 * Write the entry made by hand, or take it back. The payment page follows by
	 * itself once the books have it (`settlePaymentPages`).
	 *
	 * @param {(store: NonNullable<ReturnType<typeof currentStore>>) => Promise<unknown>} write
	 */
	async function changeMark(write) {
		const store = currentStore();
		if (!store) return;
		busy = true;
		markError = null;
		try {
			await write(store);
			marking = false;
		} catch (e) {
			markError = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	/** @param {import('#lib/invoices.js').PayoutWarning} warning */
	function payoutWarningText(warning) {
		if (warning.step === 'cancel' && warning.code === 'PAID') {
			return t('invoice.app.editor.paymentPagePaid', { number: warning.number });
		}
		const reason = payoutReason(warning.code);
		return warning.step === 'register'
			? t('invoice.app.editor.paymentPageNone', { reason })
			: t('invoice.app.editor.paymentPageOpen', { number: warning.number, reason });
	}

	/** @param {string} code what the payout service refused with */
	function payoutReason(code) {
		const known = ['UNREACHABLE', 'NOT_ISSUER', 'TAKEN', 'NOT_FOUND'];
		return t(`invoice.app.editor.payoutReasons.${known.includes(code) ? code : 'other'}`, { code });
	}

	async function issueNow() {
		const store = currentStore();
		if (!store || !app.did || !confirm(t('invoice.app.editor.issueConfirm'))) return;
		busy = true;
		error = null;
		payoutWarnings = [];
		try {
			const snapshot = $state.snapshot(draft);
			await saveDraft(store, snapshot);
			await issueDraft(store, {
				draft: snapshot,
				settings: app.settings,
				did: app.did,
				invoices: app.invoices,
				payout: issuingPayout(),
				closePaymentPage,
				onPayoutWarning: (warning) => payoutWarnings.push(warning)
			});
			loadedId = '';
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	/** Hand a file to the browser to save. @param {Blob} blob @param {string} name */
	function offer(blob, name) {
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = name;
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	/** The PDF, as the download and the share sheet get it. */
	async function pdfFile() {
		const record = $state.snapshot(stored);
		const bytes = eigenbeleg
			? await eigenbelegPdfBytes(
					record,
					eigenbelegLabels((key) => t(key))
				)
			: await invoicePdfBytes(upgradeInvoice(record), invoiceLabels(record));
		return new File(
			[/** @type {BlobPart} */ (bytes)],
			eigenbeleg ? eigenbelegFileName(stored) : invoiceFileName(stored),
			{ type: 'application/pdf' }
		);
	}

	/** The XRechnung, as the download and the share sheet get it. */
	function xmlFile() {
		const record = upgradeInvoice($state.snapshot(stored));
		return new File([xrechnungXml(record)], xrechnungFileName(stored), {
			type: 'application/xml'
		});
	}

	async function downloadPdf() {
		busy = true;
		try {
			const file = await pdfFile();
			offer(file, file.name);
		} finally {
			busy = false;
		}
	}

	/** The draft as a PDF, marked as a draft where the number will go. */
	async function downloadDraftPdf() {
		busy = true;
		error = null;
		try {
			const shown = draftPreview($state.snapshot(draft), app.settings);
			const bytes = await invoicePdfBytes(shown, invoiceLabels(shown));
			const name = invoiceFileName({ number: 'Entwurf' });
			offer(new File([/** @type {BlobPart} */ (bytes)], name, { type: 'application/pdf' }), name);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	function downloadXml() {
		const file = xmlFile();
		offer(file, file.name);
	}

	/** Whether this browser hands files to a share sheet; else the button mails. */
	const canShare = typeof navigator !== 'undefined' && canShareAnyFile(navigator);
	/**
	 * The files to share, made when the invoice opens: Safari lets
	 * `navigator.share` run only close to the click, not after a PDF has been
	 * built for a while.
	 * @type {Promise<File[]> | null}
	 */
	let shareReady = $state.raw(null);
	/** @type {string | null} */
	let shareError = $state(null);
	let mailed = $state(false);
	$effect(() => {
		if (!issued || eigenbeleg || !stored) {
			shareReady = null;
			return;
		}
		const parts = sharedParts(stored, { hasXml: xml });
		const ready = buildFiles(parts, { pdf: pdfFile, xml: xmlFile });
		ready.catch(() => {}); // shown when the button is pressed
		shareReady = ready;
	});

	async function share() {
		if (!shareReady) return;
		shareError = null;
		mailed = false;
		const number = stored.number;
		const issuer = stored.issuer?.name ?? '';
		try {
			const files = await shareReady;
			const title = t('invoice.app.editor.shareTitle', { number });
			const text = issuer ? t('invoice.app.editor.shareText', { number, issuer }) : title;
			const outcome = await shareFiles(navigator, { files, title, text });
			if (outcome !== 'fallback') return;
			for (const file of files) offer(file, file.name);
			mailed = true;
			const mail = document.createElement('a');
			mail.href = mailtoUrl({
				to: stored.customer?.email ?? '',
				subject: title,
				body: t('invoice.app.editor.shareMailBody', { number, issuer })
			});
			mail.click();
		} catch (e) {
			shareError = e instanceof Error ? e.message : String(e);
		}
	}

	/** Close the payment page a Storno could not close when it was issued. */
	async function closePageAgain() {
		pageClosing = true;
		payoutWarnings = [];
		try {
			await closeCancelledPaymentPage($state.snapshot(stored), closePaymentPage);
		} catch (e) {
			payoutWarnings = [
				{
					step: 'cancel',
					code: e instanceof PayoutError ? e.code : 'UNREACHABLE',
					message: e instanceof Error ? e.message : String(e),
					number: stored.number
				}
			];
		} finally {
			pageClosing = false;
		}
	}

	async function cancelInvoice() {
		const store = currentStore();
		if (!store) return;
		const storno = await draftCancellation(store, $state.snapshot(stored));
		await goto(resolve('/rechnung/[id]', { id: storno.id }));
	}

	const input = 'w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm';
	const label = 'block text-xs text-faint';
	const primary =
		'rounded-md bg-coral-700 px-4 py-2 text-sm font-medium text-white hover:bg-coral-800 disabled:opacity-50';
	const secondary =
		'rounded-md border border-border bg-surface px-4 py-2 text-sm text-heading hover:bg-surface-2 disabled:opacity-50';
</script>

<a href={resolve('/')} class="text-sm text-link hover:underline">{t('invoice.app.editor.back')}</a>

{#snippet transactionLink(/** @type {{ network: string, id: string }} */ transaction)}
	{@const { id } = transaction}
	{@const url = transactionUrl(transaction)}
	{#if url}
		<!-- A public block explorer, asked only when somebody follows the link. -->
		<!-- eslint-disable svelte/no-navigation-without-resolve -->
		<a
			class="font-mono text-xs text-link hover:underline"
			href={url}
			title={id}
			target="_blank"
			rel="noopener noreferrer"
			data-testid="payment-transaction"
			>{t('invoice.app.editor.transaction', { id: shortTransaction(id) })}</a
		>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	{:else}
		<span class="font-mono text-xs" title={id} data-testid="payment-transaction"
			>{t('invoice.app.editor.transaction', { id: shortTransaction(id) })}</span
		>
	{/if}
{/snippet}

<!-- What the service saw for the page; a payment it has only just sent off has no id yet. -->
{#snippet seenTransactions(
	/** @type {import('#lib/payment-page.js').SeenTransaction[]} */ transactions
)}
	{#each transactions as { network, id }, i (i)}
		{#if id}<p>{@render transactionLink({ network, id })}</p>{/if}
	{/each}
{/snippet}

<!-- The page stays when a Storno opens from the invoice it takes back. Until the
     books have the new draft, the copy at hand is the old invoice's: showing it
     would let somebody change what is thrown away a moment later. -->
{#if !draft || draft.id !== stored?.id}
	<p class="mt-4 text-sm text-faint">…</p>
{:else if eigenbeleg}
	<section class="mt-4 space-y-4" data-testid="eigenbeleg">
		<h1 class="text-lg font-semibold text-heading">
			{t('invoice.eigenbeleg.doc.title')}
			{stored.number}
		</h1>
		<dl
			class="grid gap-2 rounded-lg border border-border bg-surface p-4 text-sm sm:grid-cols-[12rem_1fr]"
		>
			{#each eigenbelegRows( stored, eigenbelegLabels((key) => t(key)) ) as [label, value] (label)}
				<dt class="text-xs text-faint">{label}</dt>
				<dd class="break-all">{value}</dd>
			{/each}
		</dl>
		<button
			type="button"
			class={primary}
			disabled={busy}
			onclick={downloadPdf}
			data-testid="download-pdf">{t('invoice.app.editor.pdf')}</button
		>
	</section>
{:else if issued}
	<section class="mt-4 space-y-4" data-testid="issued-invoice">
		<h1 class="text-lg font-semibold text-heading">
			{t('invoice.app.editor.issuedHeading', { number: stored.number })}
			<PaymentBadge invoice={stored} />
		</h1>
		{#if stored.cancelledBy}
			<p class="text-sm text-danger" data-testid="cancelled-by">
				{t('invoice.app.editor.cancelled', { number: stored.cancelledBy })}
			</p>
		{/if}
		{#each payoutWarnings as warning, i (i)}
			<p
				class="rounded-md border border-border bg-surface-2 p-3 text-sm text-heading"
				role="alert"
				data-testid="payout-warning"
				data-code={warning.code}
				data-step={warning.step}
			>
				{payoutWarningText(warning)}
			</p>
		{/each}
		{#if stored.paymentPage?.url}
			<div class="rounded-lg border border-border bg-surface p-4 text-sm">
				<span class={label}>{t('invoice.app.editor.paymentPage')}</span>
				<!-- The payout service's page, not one of this app's routes. -->
				<!-- eslint-disable svelte/no-navigation-without-resolve -->
				<a
					class="font-mono break-all text-link hover:underline"
					href={stored.paymentPage.url}
					target="_blank"
					rel="noopener noreferrer"
					data-testid="payment-page">{stored.paymentPage.url}</a
				>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
				<div class="mt-2 space-y-1" role="status" data-testid="payment-page-state">
					{#if pagePaid}
						<p class="text-success">
							{t('invoice.app.editor.paymentPageStates.paid', { date: formatDay(pagePaid.paidOn) })}
						</p>
						{#if stored.cancelledBy}
							<p>{t('invoice.app.editor.paymentPageStates.refund')}</p>
						{/if}
					{:else if pageStep === 'paidElsewhere'}
						{#if pageAsked?.asking}
							<p class="text-faint">{t('invoice.app.editor.paymentPageElsewhere.closing')}</p>
						{:else if pageAsked?.page?.transactions.length}
							<!-- A payment is there: the service closes no page over them. -->
							<p>{pageStateText(pageAsked.page)}</p>
							{@render seenTransactions(pageAsked.page.transactions)}
							<p>{t('invoice.app.editor.paymentPageElsewhere.bitcoinToo')}</p>
						{:else}
							<p class="text-danger">{t('invoice.app.editor.paymentPageElsewhere.open')}</p>
							{#if pageAsked?.error}
								<p>
									{payoutReason(pageAsked.error)}
									{t('invoice.app.editor.paymentPageElsewhere.again')}
								</p>
							{/if}
						{/if}
					{:else if pageClosedHere}
						<p>{t('invoice.app.editor.paymentPageElsewhere.closed')}</p>
					{:else if pageShut}
						<p>{t('invoice.app.editor.paymentPageElsewhere.shut')}</p>
						{#if pageAsked?.error}
							<p>{payoutReason(pageAsked.error)}</p>
						{/if}
					{:else if pageAsked?.asking && !pageAsked.page}
						<p class="text-faint">{t('invoice.app.editor.paymentPageAsking')}</p>
					{:else if pageAsked?.error}
						<p>{payoutReason(pageAsked.error)}</p>
					{:else if pageAsked?.page}
						<p>{pageStateText(pageAsked.page)}</p>
						{@render seenTransactions(pageAsked.page.transactions)}
					{/if}
				</div>
				{#if pageStep === 'paidElsewhere' || pageShut}
					<div class="mt-2">
						<button
							type="button"
							class={secondary}
							disabled={pageAsked?.asking}
							onclick={() => settlePaymentPage(stored.id, pageShut ? 'reopen' : 'paidElsewhere')}
							data-testid="payment-page-settle"
							>{t(
								pageShut
									? 'invoice.app.editor.paymentPageElsewhere.reopen'
									: pageAsked?.page?.transactions.length
										? 'invoice.app.editor.paymentPageAsk'
										: 'invoice.app.editor.paymentPageClose'
							)}</button
						>
					</div>
				{:else if pageOpen}
					<div class="mt-2 flex flex-wrap items-center gap-2">
						{#if pageAsked}
							<button
								type="button"
								class={secondary}
								disabled={pageAsked.asking}
								onclick={() => checkPaymentPage(stored.id)}
								data-testid="payment-page-ask">{t('invoice.app.editor.paymentPageAsk')}</button
							>
						{/if}
						{#if stored.cancelledBy}
							<button
								type="button"
								class={secondary}
								disabled={pageClosing}
								onclick={closePageAgain}
								data-testid="payment-page-close">{t('invoice.app.editor.paymentPageClose')}</button
							>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
		<!-- the customer's card, typed in the draft, still on its way to the address book -->
		<WaitingCards invoice={stored.id} />
		<dl
			class="grid grid-cols-2 gap-2 rounded-lg border border-border bg-surface p-4 text-sm sm:grid-cols-4"
		>
			<div>
				<dt class={label}>{t('invoice.app.list.customer')}</dt>
				<dd>{stored.customer?.name}</dd>
			</div>
			<div>
				<dt class={label}>{t('invoice.app.list.date')}</dt>
				<dd>{formatDay(stored.issueDate)}</dd>
			</div>
			<div>
				<dt class={label}>{t('invoice.app.editor.currency')}</dt>
				<dd>{stored.currency}{stored.network ? ` · ${NETWORKS[stored.network]?.name}` : ''}</dd>
			</div>
			<div>
				<dt class={label}>{t('invoice.app.editor.due')}</dt>
				<dd class="font-mono font-semibold" data-testid="issued-due">
					{totals ? formatMoney(totals.due, unit) : '—'}
				</dd>
			</div>
			{#if payment}
				<div>
					<dt class={label}>{t('invoice.app.editor.dueOn')}</dt>
					<dd>{formatDay(dueOn(stored)) || '—'}</dd>
				</div>
				<div>
					<dt class={label}>{t('invoice.app.editor.paidSum')}</dt>
					<dd class="font-mono" data-testid="paid-sum">{formatMoney(payment.paid, unit)}</dd>
				</div>
				<div>
					<dt class={label}>{t('invoice.app.editor.openSum')}</dt>
					<dd class="font-mono" data-testid="open-sum">
						{formatMoney(payment.total > payment.paid ? payment.total - payment.paid : 0n, unit)}
					</dd>
				</div>
			{/if}
		</dl>
		{#if payments.length > 0}
			<div class="rounded-lg border border-border bg-surface p-4 text-sm" data-testid="payments">
				<h2 class="text-sm font-medium text-heading">{t('invoice.app.editor.paymentsHeading')}</h2>
				<ul class="mt-2 divide-y divide-border">
					{#each payments as p (`${p.reference?.system}/${p.reference?.id}`)}
						<li
							class="flex flex-wrap items-baseline justify-between gap-2 py-1.5"
							data-testid="payment"
						>
							<span class="text-heading"
								>{t('invoice.app.editor.paymentLine', {
									amount: formatMoney(p.units, unit),
									date: formatDay(p.paidOn)
								})}</span
							>
							{#if fromPayoutService(p)}
								<span class="flex flex-wrap items-baseline gap-2 text-xs text-faint">
									{paidIn(p)
										? t('invoice.app.editor.reportedByPayoutIn', { asset: paidIn(p) })
										: t('invoice.app.editor.reportedByPayout')}
									{#each p.transactions ?? [] as transaction, i (i)}
										{@render transactionLink(transaction)}
									{/each}
								</span>
							{:else if fromHand(p)}
								<span class="flex flex-wrap items-baseline gap-2 text-xs text-faint">
									{t('invoice.app.editor.enteredByHand', {
										date: new Date(p.recordedAt).toLocaleDateString('de-DE')
									})}
									{#if !stored.cancelledBy}
										<button
											type="button"
											class="underline hover:text-heading disabled:opacity-50"
											disabled={busy}
											onclick={() => changeMark((store) => takeBackMark(store, stored.id))}
											data-testid="mark-paid-undo">{t('invoice.app.editor.markPaidUndo')}</button
										>
									{/if}
								</span>
							{:else if p.recordedAt}
								<span class="text-xs text-faint"
									>{t('invoice.app.editor.reportedBy', {
										app: p.recordedBy?.label || t('ucep.pairing.unnamed'),
										date: new Date(p.recordedAt).toLocaleDateString('de-DE')
									})}</span
								>
							{/if}
						</li>
					{/each}
				</ul>
				{#if toldTwice(payments)}
					<p class="mt-2 text-xs text-faint" data-testid="payments-told-twice">
						{t('invoice.app.editor.toldTwice')}
					</p>
				{/if}
			</div>
		{/if}
		<div class="flex flex-wrap gap-2">
			<button
				type="button"
				class={primary}
				disabled={busy}
				onclick={downloadPdf}
				data-testid="download-pdf"
				>{t(zugferd ? 'invoice.app.editor.zugferd' : 'invoice.app.editor.pdf')}</button
			>
			{#if xml}
				<button
					type="button"
					class={secondary}
					disabled={busy}
					onclick={downloadXml}
					data-testid="download-xml">{t('invoice.app.editor.xml')}</button
				>
			{/if}
			<button
				type="button"
				class={secondary}
				disabled={busy || !shareReady}
				onclick={share}
				data-testid="share-invoice"
				>{canShare ? t('invoice.app.editor.share') : t('invoice.app.editor.shareByMail')}</button
			>
			{#if canMarkPaid(stored)}
				<button
					type="button"
					class={secondary}
					disabled={busy}
					aria-expanded={marking}
					onclick={toggleMarking}
					data-testid="mark-paid">{t('invoice.app.editor.markPaid')}</button
				>
			{/if}
			{#if !stored.cancelledBy && !stored.cancels}
				<button
					type="button"
					class={secondary}
					disabled={busy}
					onclick={cancelInvoice}
					data-testid="cancel-invoice">{t('invoice.app.editor.cancel')}</button
				>
			{/if}
		</div>
		{#if marking && canMarkPaid(stored)}
			<form
				class="space-y-3 rounded-lg border border-border bg-surface p-4 text-sm"
				data-testid="mark-paid-form"
				onsubmit={(event) => {
					event.preventDefault();
					changeMark((store) => markPaid(store, $state.snapshot(stored), paidDay));
				}}
			>
				<label class="block sm:w-48"
					><span class={label}>{t('invoice.app.editor.markPaidOn')}</span>
					<input
						type="date"
						class={input}
						bind:value={paidDay}
						max={today()}
						required
						data-testid="mark-paid-on"
					/></label
				>
				<p class="text-xs text-faint">
					{t('invoice.app.editor.markPaidHint')}
					{#if stored.paymentPage}{t('invoice.app.editor.markPaidPage')}{/if}
				</p>
				<div class="flex flex-wrap gap-2">
					<button type="submit" class={primary} disabled={busy} data-testid="mark-paid-save"
						>{t('invoice.app.editor.markPaidSave')}</button
					>
					<button type="button" class={secondary} disabled={busy} onclick={toggleMarking}
						>{t('invoice.app.editor.markPaidCancel')}</button
					>
				</div>
			</form>
		{/if}
		{#if markError}<p class="text-sm text-danger" role="alert">{markError}</p>{/if}
		{#if mailed}
			<p class="text-sm text-faint" role="status" data-testid="share-mailed">
				{t('invoice.app.editor.shareMailed')}
			</p>
		{/if}
		{#if shareError}<p class="text-sm text-danger" role="alert">{shareError}</p>{/if}
		{#if !eigenbeleg}
			<!-- What its PDF shows, to read without a download. -->
			<div class="space-y-2" data-testid="issued-view">
				<h2 class="text-sm font-medium text-heading">{t('invoice.app.editor.issuedView')}</h2>
				<InvoicePreview invoice={upgradeInvoice(stored)} labels={invoiceLabels(stored)} />
			</div>
		{/if}
	</section>
{:else}
	<section class="mt-4 space-y-5" data-testid="draft-editor">
		<h1 class="text-lg font-semibold text-heading">{t('invoice.app.editor.draftHeading')}</h1>
		{#if draft.proposal}
			<p
				class="rounded-md border border-border bg-surface-2 p-3 text-sm text-heading"
				data-testid="proposed-by"
			>
				{t('invoice.app.editor.proposedBy', {
					app: draft.proposal.label || t('ucep.pairing.unnamed')
				})}
			</p>
		{/if}

		<fieldset class="grid gap-3 rounded-lg border border-border bg-surface p-4 sm:grid-cols-2">
			<legend class="px-1 text-sm font-medium text-heading">{t('invoice.form.customer')}</legend>
			<ContactSearch onpick={takeCard} />
			<NewCustomer
				invoiceId={draft.id}
				homeCountry={app.settings?.issuer?.country || 'DE'}
				onpick={takeCard}
				ontake={takeTyped}
			/>
			<FormLinkRequest customerName={draft.customer.name} customerEmail={draft.customer.email} />
			<WaitingCards invoice={draft.id} />
			{#if draft.customer.contact}
				<div
					class="space-y-1 text-xs text-faint sm:col-span-2"
					data-testid="customer-from-contacts"
				>
					<p class="flex flex-wrap items-center gap-2">
						<span>{t('contacts.search.taken')}</span>
						<button type="button" class="underline hover:text-heading" onclick={unlinkCard}
							>{t('contacts.search.unlink')}</button
						>
					</p>
					{#if picked?.noCountry && wantsXRechnung(draft)}<p class="text-data-800" role="status">
							{t('contacts.search.noCountry')}
						</p>{/if}
					{#if picked?.truncated}<p class="text-data-800" role="status">
							{t('contacts.search.truncated')}
						</p>{/if}
				</div>
			{/if}
			<label class="text-sm"
				><span class={label}>{t('invoice.form.customerName')}</span>
				<input
					class={input}
					bind:value={draft.customer.name}
					onchange={() => renumber()}
					data-testid="customer-name"
				/></label
			>
			<label class="text-sm"
				><span class={label}>{t('invoice.form.customerVatId')}</span>
				<input
					class={input}
					bind:value={draft.customer.vatId}
					onchange={() => renumber()}
					data-testid="customer-vat-id"
				/></label
			>
			<label class="text-sm sm:col-span-2"
				><span class={label}>{t('invoice.form.customerAddress')}</span>
				<textarea
					class={input}
					rows="3"
					bind:value={draft.customer.address}
					onchange={() => renumber()}
					onblur={fillPostal}
					data-testid="customer-address"></textarea></label
			>
			<CustomerNumber
				bind:number={draft.customer.number}
				customer={draft.customer}
				{numbered}
				fixed={Boolean(draft.cancels)}
				ontyped={() => (filledNumber = '')}
				{input}
				{label}
			/>
			<label class="text-sm"
				><span class={label}>{t('invoice.app.editor.eInvoice')}</span>
				<select
					class={input}
					value={draft.customer.eInvoice ?? 'pdf'}
					onchange={(e) => changeFormat(e.currentTarget.value)}
					data-testid="e-invoice"
				>
					{#each E_INVOICE_FORMATS as format (format)}
						<option value={format}>{t(`invoice.app.editor.eInvoiceFormats.${format}`)}</option>
					{/each}
				</select></label
			>
			{#if wantsXRechnung(draft)}
				<p class="text-xs text-faint sm:col-span-2" data-testid="e-invoice-hint">
					{t(
						eInvoiceRules(draft) === 'en16931'
							? 'invoice.app.editor.zugferdHint'
							: 'invoice.app.editor.eInvoiceHint'
					)}
				</p>
				<label class="text-sm sm:col-span-2"
					><span class={label}>{t('invoice.app.editor.buyerReference')}</span>
					<input
						class={input}
						bind:value={draft.customer.buyerReference}
						data-testid="customer-buyer-reference"
					/></label
				>
				<label class="text-sm"
					><span class={label}>{t('invoice.app.editor.customerEmail')}</span>
					<input
						type="email"
						class={input}
						bind:value={draft.customer.email}
						data-testid="customer-email"
					/></label
				>
				<label class="text-sm"
					><span class={label}>{t('invoice.app.editor.country')}</span>
					<input
						class={input}
						value={draft.customer.country ?? ''}
						oninput={(e) => (draft.customer.country = e.currentTarget.value.trim().toUpperCase())}
						maxlength="2"
						data-testid="customer-country"
					/></label
				>
				<label class="text-sm"
					><span class={label}>{t('invoice.app.editor.postcode')}</span>
					<input
						class={input}
						bind:value={draft.customer.postcode}
						data-testid="customer-postcode"
					/></label
				>
				<label class="text-sm"
					><span class={label}>{t('invoice.app.editor.city')}</span>
					<input
						class={input}
						bind:value={draft.customer.city}
						data-testid="customer-city"
					/></label
				>
			{/if}
		</fieldset>

		<fieldset class="grid gap-3 rounded-lg border border-border bg-surface p-4 sm:grid-cols-3">
			<label class="text-sm"
				><span class={label}>{t('invoice.form.issueDate')}</span>
				<input type="date" class={input} bind:value={draft.issueDate} /></label
			>
			<label class="text-sm"
				><span class={label}>{t('invoice.form.deliveryDate')}</span>
				<input
					type="date"
					class={input}
					bind:value={draft.deliveryDate}
					data-testid="delivery-date"
				/></label
			>
			<label class="text-sm"
				><span class={label}>{t('invoice.form.deliveryFrom')}</span>
				<input
					type="date"
					class={input}
					max={draft.deliveryDate}
					bind:value={draft.deliveryFrom}
					data-testid="delivery-from"
				/></label
			>
			<label class="text-sm"
				><span class={label}>{t('invoice.form.paymentTerms')}</span>
				<input type="number" min="0" class={input} bind:value={draft.paymentTermsDays} /></label
			>
			<label class="text-sm"
				><span class={label}>{t('invoice.form.taxMode')}</span>
				<select class={input} bind:value={draft.taxMode} data-testid="tax-mode">
					{#each TAX_MODES as mode (mode)}
						<option value={mode}>{t(`invoice.app.taxModes.${mode}`)}</option>
					{/each}
				</select></label
			>
			<label class="text-sm"
				><span class={label}>{t('invoice.app.editor.language')}</span>
				<select class={input} bind:value={draft.language} data-testid="invoice-language">
					<option value=""
						>{t('invoice.app.editor.languageAuto', {
							language: t(
								`invoice.app.editor.languages.${invoiceLanguage({ ...draft, language: '' })}`
							)
						})}</option
					>
					{#each INVOICE_LANGUAGES as code (code)}
						<option value={code}>{t(`invoice.app.editor.languages.${code}`)}</option>
					{/each}
				</select></label
			>
			{#if draft.taxMode === 'exempt'}
				<label class="text-sm sm:col-span-2"
					><span class={label}>{t('invoice.form.taxExemption')}</span>
					<input
						class={input}
						bind:value={draft.taxExemption}
						placeholder="§ 4 Nr. 21 UStG"
						data-testid="tax-exemption"
					/></label
				>
			{/if}
			{#if taxModeNeedsCountry(draft.taxMode) && !wantsXRechnung(draft)}
				<label class="text-sm"
					><span class={label}>{t('invoice.app.editor.country')}</span>
					<input
						class={input}
						value={draft.customer.country ?? ''}
						oninput={(e) => (draft.customer.country = e.currentTarget.value.trim().toUpperCase())}
						maxlength="2"
						data-testid="customer-country-tax"
					/></label
				>
			{/if}
			<label class="text-sm"
				><span class={label}>{t('invoice.app.editor.currency')}</span>
				<select
					class={input}
					value={draft.currency}
					onchange={(e) => changeCurrency(e.currentTarget.value)}
					data-testid="currency"
				>
					<!-- An older draft in a retired currency still shows it, and is flagged. -->
					{#each INVOICE_CURRENCIES.includes(draft.currency) ? INVOICE_CURRENCIES : [...INVOICE_CURRENCIES, draft.currency] as code (code)}
						<option value={code}>{code}</option>
					{/each}
				</select></label
			>
			{#if networks.length > 0}
				<label class="text-sm"
					><span class={label}>{t('invoice.app.editor.network')}</span>
					<select class={input} bind:value={draft.network} data-testid="network">
						{#each networks as net (net)}
							<option value={net}>{NETWORKS[net].name}</option>
						{/each}
					</select></label
				>
			{/if}
		</fieldset>

		{#if !draft.cancels}
			<fieldset
				class="grid gap-3 rounded-lg border border-border bg-surface p-4 sm:grid-cols-3"
				data-testid="paid"
			>
				<label class="flex items-center gap-2 text-sm sm:col-span-3">
					<input
						type="checkbox"
						checked={Boolean(draft.paidOn)}
						onchange={(e) => togglePaid(e.currentTarget.checked)}
						data-testid="paid-toggle"
					/>
					<span class="font-medium text-heading">{t('invoice.form.paid')}</span>
				</label>
				{#if draft.paidOn}
					<p class="text-xs text-faint sm:col-span-3">{t('invoice.form.paidHint')}</p>
					<label class="text-sm"
						><span class={label}>{t('invoice.form.paidOn')}</span>
						<input
							type="date"
							class={input}
							bind:value={draft.paidOn}
							max={draft.issueDate}
							data-testid="paid-on"
						/></label
					>
					<label class="text-sm"
						><span class={label}>{t('invoice.form.paidVia')}</span>
						<input
							class={input}
							bind:value={draft.paidVia}
							list="paid-via"
							data-testid="paid-via"
						/></label
					>
					<datalist id="paid-via">
						{#each paidViaOptions as option (option)}<option value={option}></option>{/each}
					</datalist>
					<label class="text-sm"
						><span class={label}>{t('invoice.form.paidReference')}</span>
						<input
							class={input}
							bind:value={draft.paidReference}
							data-testid="paid-reference"
						/></label
					>
				{/if}
			</fieldset>
		{/if}

		{#if draft.currency !== 'EUR' && draft.eurRate}
			<fieldset
				class="grid gap-3 rounded-lg border border-border bg-surface p-4 sm:grid-cols-3"
				data-testid="eur-rate"
			>
				<legend class="px-1 text-sm font-medium text-heading"
					>{t('invoice.app.editor.rateHeading')}</legend
				>
				<p class="text-xs text-faint sm:col-span-3">{t('invoice.app.editor.rateHint')}</p>
				<label class="text-sm"
					><span class={label}
						>{t('invoice.app.editor.ratePerUnit', { currency: draft.currency })}</span
					>
					<input
						class={input}
						bind:value={draft.eurRate.eurPerUnit}
						inputmode="decimal"
						data-testid="rate-per-unit"
					/></label
				>
				<label class="text-sm"
					><span class={label}>{t('invoice.app.editor.rateSource')}</span>
					<input class={input} bind:value={draft.eurRate.source} data-testid="rate-source" /></label
				>
				<label class="text-sm"
					><span class={label}>{t('invoice.app.editor.rateDate')}</span>
					<input
						type="date"
						class={input}
						bind:value={draft.eurRate.date}
						data-testid="rate-date"
					/></label
				>
			</fieldset>
		{/if}

		<fieldset class="space-y-3 rounded-lg border border-border bg-surface p-4">
			<legend class="px-1 text-sm font-medium text-heading">{t('invoice.form.lines')}</legend>
			<p class="text-xs text-faint">{t('invoice.app.editor.lineTextHint')}</p>
			<datalist id="units">
				{#each units as name (name)}<option value={name}></option>{/each}
			</datalist>
			{#each draft.lines as line, index (index)}
				<div
					class="grid items-end gap-2 border-b border-border pb-3 last:border-0 {showsAsset
						? 'sm:grid-cols-[1fr_4.5rem_7rem_7rem_6rem_5rem_auto]'
						: 'sm:grid-cols-[1fr_5rem_6rem_8rem_5rem_auto]'}"
					data-testid="line"
				>
					<label class="text-sm"
						><span class={label}>{t('invoice.form.lineDescription')}</span>
						<LineText class={input} bind:line={draft.lines[index]} /></label
					>
					<label class="text-sm"
						><span class={label}>{t('invoice.form.lineQuantity')}</span>
						<input
							class={input}
							disabled={Boolean(line.crypto)}
							value={String(line.quantity).replace('.', ',')}
							oninput={(e) => changeQuantity(index, e.currentTarget.value)}
							inputmode="decimal"
							data-testid="line-quantity"
						/></label
					>
					<label class="text-sm"
						><span class={label}>{t('invoice.form.lineUnit')}</span>
						<input
							class={input}
							bind:value={line.unit}
							list="units"
							data-testid="line-unit"
						/></label
					>
					<label class="text-sm"
						><span class={label}
							>{t('invoice.app.editor.linePrice', { currency: draft.currency })}</span
						>
						<input
							class="{input} {parseAmount(priceText[index] ?? '', unit) === null
								? 'border-danger'
								: ''}"
							value={priceText[index]}
							readonly={Boolean(line.crypto)}
							oninput={(e) => changePrice(index, e.currentTarget.value)}
							inputmode="decimal"
							data-testid="line-price"
						/></label
					>
					{#if showsAsset}
						{@const choice = agreed[index]?.choice ?? INVOICE_CURRENCY}
						<label class="text-sm"
							><span class={label}>{t('invoice.app.editor.priceIn')}</span>
							<select
								class={input}
								value={choice}
								disabled={assetFixed(line)}
								onchange={(e) => changeAsset(index, e.currentTarget.value)}
								data-testid="line-asset"
							>
								<option value={INVOICE_CURRENCY}>{draft.currency}</option>
								{#each PRICE_ASSETS as asset (asset)}<option value={asset}>{asset}</option>{/each}
								<option value={OTHER}
									>{line.source && !line.crypto
										? assetName(line)
										: t('invoice.app.editor.priceInOther')}</option
								>
							</select></label
						>
					{/if}
					{#if draft.taxMode === 'standard'}
						<label class="text-sm"
							><span class={label}>{t('invoice.form.lineVatRate')}</span>
							<select class={input} bind:value={line.vatRate}>
								{#each [19, 7, 0] as rate (rate)}<option value={rate}>{rate} %</option>{/each}
							</select></label
						>
					{:else}
						<span></span>
					{/if}
					<button
						type="button"
						class="self-end text-sm text-faint hover:text-danger"
						onclick={() => removeLine(index)}
						aria-label={t('invoice.form.removeLine')}>✕</button
					>
					{#if line.crypto}
						<div
							class="grid items-end gap-2 sm:col-span-full {agreed[index]?.choice === OTHER
								? 'sm:grid-cols-[6rem_8rem_8rem_10rem_10rem_1fr]'
								: 'sm:grid-cols-[8rem_8rem_10rem_10rem_1fr]'}"
							data-testid="crypto-line"
						>
							{#if draft.currency === 'EUR'}
								<p class="text-xs text-faint sm:col-span-full" data-testid="crypto-hint">
									{t('invoice.app.editor.cryptoHint', { asset: assetName(line) })}
								</p>
							{/if}
							{#if agreed[index]?.choice === OTHER}
								<label class="text-sm"
									><span class={label}>{t('invoice.app.editor.cryptoAsset')}</span>
									<input
										class={input}
										bind:value={line.crypto.asset}
										oninput={() => changeCrypto(index)}
										placeholder="FIL"
										data-testid="crypto-asset"
									/></label
								>
							{/if}
							<label class="text-sm"
								><span class={label}
									>{t('invoice.app.editor.cryptoQuantity', { asset: assetName(line) })}</span
								>
								<input
									class={input}
									bind:value={line.crypto.quantity}
									oninput={() => changeCrypto(index)}
									inputmode="decimal"
									data-testid="crypto-quantity"
								/></label
							>
							<label class="text-sm"
								><span class={label}
									>{t('invoice.app.editor.cryptoRate', { asset: assetName(line) })}</span
								>
								<input
									class={input}
									bind:value={line.crypto.rate}
									oninput={() => changeCrypto(index)}
									inputmode="decimal"
									data-testid="crypto-rate"
								/></label
							>
							<label class="text-sm"
								><span class={label}>{t('invoice.app.editor.rateSource')}</span>
								<select
									class={input}
									bind:value={line.crypto.rateSource}
									onchange={() => changeCrypto(index)}
									data-testid="crypto-rate-source"
								>
									{#each Object.entries(RATE_SOURCES) as [code, name] (code)}
										<option value={code}>{name}</option>
									{/each}
								</select></label
							>
							<label class="text-sm"
								><span class={label}>{t('invoice.app.editor.rateDate')}</span>
								<input
									type="date"
									class={input}
									bind:value={line.crypto.rateAt}
									onchange={() => changeCrypto(index)}
									data-testid="crypto-rate-date"
								/></label
							>
							<label class="text-sm"
								><span class={label}>{t('invoice.app.editor.cryptoHash')}</span>
								<input
									class="{input} font-mono text-xs"
									bind:value={line.crypto.hash}
									oninput={() => changeCrypto(index)}
									spellcheck="false"
									data-testid="crypto-hash"
								/></label
							>
							{#if line.subtitle}
								<p class="text-xs text-faint sm:col-span-full" data-testid="crypto-subtitle">
									{line.subtitle}
								</p>
							{/if}
						</div>
					{/if}
				</div>
			{/each}
			<button type="button" class={secondary} onclick={addLine} data-testid="add-line"
				>{t('invoice.form.addLine')}</button
			>
		</fieldset>

		<label class="block text-sm"
			><span class={label}>{t('invoice.form.notes')}</span>
			<textarea class={input} rows="2" bind:value={draft.notes}></textarea></label
		>

		{#if totals}
			{#each cryptoSubtotals(totals.lines) as sum (sum.asset)}
				<p class="text-right text-sm text-faint" data-testid="crypto-subtotal">
					{t('invoice.document.cryptoSubtotal', { quantity: sum.quantity, asset: sum.asset })}:
					<span class="font-mono">{formatMoney(sum.net, unit)}</span>
				</p>
			{/each}
			<p class="text-right text-sm text-heading" data-testid="draft-due">
				{t('invoice.app.editor.due')}:
				<span class="font-mono font-semibold">{formatMoney(totals.due, unit)}</span>
			</p>
		{/if}

		{#if problems.length > 0}
			<div
				class="rounded-md border border-data/50 bg-data-100/40 p-3 text-sm text-heading"
				data-testid="problems"
			>
				<p class="font-medium">{t('invoice.app.editor.problems')}</p>
				<ul class="mt-1 list-disc pl-5">
					{#each problems as problem, i (i)}<li data-code={problem.code}>
							{t(problem.code)}
						</li>{/each}
				</ul>
			</div>
		{/if}
		{#if warnings.length > 0}
			<div class="rounded-md border border-border p-3 text-sm" data-testid="warnings">
				<p class="font-medium">{t('invoice.app.editor.warnings')}</p>
				<ul class="mt-1 list-disc pl-5">
					{#each warnings as warning, i (i)}<li>{t(warning.code)}</li>{/each}
				</ul>
			</div>
		{/if}
		{#if error}<p class="text-sm text-danger" role="alert">{error}</p>{/if}

		<div class="flex flex-wrap items-center gap-2">
			<button
				type="button"
				class={secondary}
				disabled={busy}
				onclick={save}
				data-testid="save-draft">{t('invoice.form.save')}</button
			>
			<button
				type="button"
				class={primary}
				disabled={busy || problems.length > 0}
				onclick={issueNow}
				data-testid="issue">{t('invoice.app.editor.issue')}</button
			>
			{#if saved}<span class="text-sm text-success" role="status"
					>{t('invoice.app.editor.saved')}</span
				>{/if}
		</div>

		<div class="space-y-3 border-t border-border pt-4">
			<div class="flex flex-wrap items-center gap-2">
				<button
					type="button"
					class={secondary}
					aria-expanded={previewOpen}
					onclick={() => (previewOpen = !previewOpen)}
					data-testid="preview-toggle"
					>{t(
						previewOpen ? 'invoice.app.editor.previewHide' : 'invoice.app.editor.previewShow'
					)}</button
				>
				<button
					type="button"
					class={secondary}
					disabled={busy}
					onclick={downloadDraftPdf}
					data-testid="preview-pdf">{t('invoice.app.editor.previewPdf')}</button
				>
			</div>
			{#if previewOpen && preview}
				<p class="text-xs text-faint">{t('invoice.app.editor.previewHint')}</p>
				<InvoicePreview invoice={preview} labels={previewLabels} />
			{/if}
		</div>
	</section>
{/if}
