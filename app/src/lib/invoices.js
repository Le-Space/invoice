// What the screens do with invoices, on top of the core (@le-space/invoice)
// and the sealed store. Kept apart from the components so it can be tested
// without a browser.

import {
	cancellationFor,
	emptyDraft,
	emptyLine,
	invoiceTotals,
	issue,
	requiredNoteCode,
	upgradeInvoice
} from '@le-space/invoice/records';
import {
	BY_HAND,
	applyPayment,
	isDay,
	paidUnits,
	paymentStatus,
	settledPayments
} from '@le-space/invoice/payments';
import { defaultTemplate, withNetworkNotice } from '@le-space/invoice/template';
import { CLASSIC, invoiceLanguage, layoutChoice } from '@le-space/invoice/presentation';
import { nextNumberFor } from '@le-space/invoice/settings';
import { wantsXRechnung } from '@le-space/invoice/xrechnung-rules';
import { setSetting } from './store/settings.js';
import { PayoutError, paymentPageRequest } from './payout.js';

/** @typedef {import('./store/repository.js').Collection} Collection */
/** @typedef {{ invoices: Collection, settings: Collection }} Store */

/**
 * A record for the store: the core's own `inv_…` id is left out, so the store
 * gives it a ULID of its own (store/repository.js).
 *
 * @param {Record<string, any>} draft
 */
function forStore(draft) {
	const rest = { ...draft };
	delete rest.id;
	return rest;
}

/**
 * A new draft in euros, with the settings' tax mode, payment terms and format
 * (PDF, XRechnung or ZUGFeRD). Its
 * currency and network are chosen in the draft itself.
 *
 * @param {Store} store
 * @param {any} settings normalised invoice settings
 */
export async function createDraft(store, settings) {
	/** @type {any} */
	const draft = {
		...emptyDraft({
			taxMode: settings?.taxMode ?? 'standard',
			customer: { eInvoice: settings?.eInvoice ?? 'pdf' }
		}),
		paymentTermsDays: settings?.paymentTermsDays ?? 14
	};
	// The first line in the unit the settings name for new lines.
	if (settings?.defaultUnit) {
		draft.lines = draft.lines.map((/** @type {any} */ line) => ({
			...line,
			unit: settings.defaultUnit
		}));
	}
	return store.invoices.put(forStore(draft));
}

/**
 * Save a draft as it is. An issued invoice is never rewritten.
 *
 * @param {Store} store
 * @param {any} draft
 */
export async function saveDraft(store, draft) {
	const stored = await store.invoices.get(draft.id);
	if (stored && stored.state !== 'draft') throw new Error('An issued invoice is not rewritten.');
	return store.invoices.put(draft);
}

/**
 * Keep the payments of an issued invoice: what another app reported (UCEP
 * `record-payment`), the payout service confirmed, or a person entered. The one
 * write an issued invoice takes after issuing, and it writes nothing but
 * `payments`: every other field stays as it was issued. A draft, an Eigenbeleg
 * or an unknown id is refused.
 *
 * One at a time, whoever writes: a paired app and the payout service's answer
 * can come together, and each reads the payments before it writes them back.
 *
 * @param {{ invoices: Collection }} store
 * @param {string} id
 * @param {(payments: any[]) => any[]} change the payments so far → the payments now
 */
export function updatePayments(store, id, change) {
	const written = writingPayments.then(() => writePayments(store, id, change));
	writingPayments = written.catch(() => {});
	return written;
}

/** @type {Promise<unknown>} */
let writingPayments = Promise.resolve();

/** @param {{ invoices: Collection }} store @param {string} id @param {(payments: any[]) => any[]} change */
async function writePayments(store, id, change) {
	const stored = await store.invoices.get(id);
	if (!stored || stored.deleted || stored.state !== 'issued' || stored.kind === 'eigenbeleg') {
		throw new Error('Payments are kept for issued invoices only.');
	}
	const payments = change(Array.isArray(stored.payments) ? stored.payments : []);
	return store.invoices.put({ id, payments });
}

/**
 * What the screens say about an issued invoice's payment, or null where there
 * is nothing to say: a draft, an Eigenbeleg, a cancelled invoice, a Storno.
 *
 * @param {any} invoice upgraded, with `cancelledBy` folded in (session.svelte.js)
 * @param {string} today YYYY-MM-DD
 * @returns {{ status: 'paid' | 'partially-paid' | 'overdue' | 'open', paidOn: string | null, total: bigint, paid: bigint } | null}
 */
export function paymentOf(invoice, today) {
	if (
		invoice?.state !== 'issued' ||
		invoice.kind === 'eigenbeleg' ||
		invoice.cancelledBy ||
		invoice.cancels
	) {
		return null;
	}
	let total;
	try {
		total = BigInt(invoiceTotals(invoice).gross);
	} catch {
		return null;
	}
	if (total <= 0n) return null;
	return {
		...paymentStatus(invoice, total, today),
		total,
		paid: paidUnits(settledPayments(invoice))
	};
}

/**
 * Whether a person can mark an invoice as paid: it is issued, somebody owes
 * something on it, and nothing says yet that it is paid.
 *
 * @param {any} invoice upgraded, with `cancelledBy` folded in
 * @param {string} [day]
 */
export function canMarkPaid(invoice, day = today()) {
	const payment = paymentOf(invoice, day);
	return payment !== null && payment.status !== 'paid';
}

/**
 * Mark an invoice as paid by hand, all of it, on the day the money came. Kept
 * beside the invoice like a payment another app reported, and not added to one
 * (`paidUnits`): Belege may report the same transfer later.
 *
 * @param {{ invoices: Collection }} store
 * @param {any} invoice upgraded, with `cancelledBy` folded in
 * @param {string} paidOn YYYY-MM-DD, not in the future
 * @param {{ now?: Date }} [options]
 */
export async function markPaid(store, invoice, paidOn, { now = new Date() } = {}) {
	const day = today(now);
	if (!isDay(paidOn) || paidOn > day) throw new Error('The day paid is a day up to today.');
	const payment = paymentOf(invoice, day);
	if (!payment || payment.status === 'paid') {
		throw new Error('Only an invoice that is still open is marked as paid.');
	}
	return updatePayments(store, invoice.id, (payments) =>
		applyPayment(payments, {
			paidOn,
			units: String(payment.total),
			reference: BY_HAND,
			recordedAt: now.toISOString()
		})
	);
}

/**
 * Take the entry made by hand back; what others told of stays.
 *
 * @param {{ invoices: Collection }} store
 * @param {string} id
 */
export function takeBackMark(store, id) {
	return updatePayments(store, id, (payments) =>
		applyPayment(payments, { paidOn: null, reference: BY_HAND })
	);
}

/** Today as YYYY-MM-DD, in the local time zone. */
export function today(date = new Date()) {
	const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
	return local.toISOString().slice(0, 10);
}

/**
 * What went wrong with the payout service while issuing, for the page to
 * say; the invoice was issued all the same.
 *
 * - `register`: the invoice went out without the link to the payment page.
 * - `cancel`: the Storno is issued, but the cancelled invoice's payment page
 *   is still open (or, with `PAID`, was paid already).
 *
 * @typedef {{ step: 'register' | 'cancel', code: string, message: string, number: string }} PayoutWarning
 */

/**
 * Issue a draft: the next number of this passkey's circle, the issuer from the
 * settings, and the wording of the settings, with the sentence on currency and
 * network added when it is paid on a chain — all of it frozen by `issue`
 * (records.js), which refuses a draft with problems. A draft made from one of
 * the chain templates the app once offered is issued the same way.
 *
 * With `payout` (Le-Space/invoice#88), a euro invoice with an amount due is
 * registered with the payout service first, and the link to its payment page
 * is frozen with everything else; an e-invoice names it in its XML too. A
 * service that cannot be reached, or that refuses, costs the invoice its link
 * and nothing else: it is issued without, and `onPayoutWarning` hears why. A Storno of an invoice with a link closes
 * that page once the Storno is stored, with the client `closePaymentPage`
 * gives for the service the invoice was registered with.
 *
 * @param {Store} store
 * @param {{
 *   draft: any, settings: any, did: string, invoices: any[], now?: Date,
 *   payout?: import('./payout.js').PayoutClient | null,
 *   closePaymentPage?: ((page: { service: string, token: string }) => Promise<unknown>) | null,
 *   onPayoutWarning?: (warning: PayoutWarning) => void
 * }} params
 */
export async function issueDraft(
	store,
	{
		draft,
		settings,
		did,
		invoices,
		now = new Date(),
		payout = null,
		closePaymentPage = null,
		onPayoutWarning = () => {}
	}
) {
	const numbers = invoices
		.filter((invoice) => invoice.state === 'issued' && invoice.number)
		.map((invoice) => invoice.number);
	const number = nextNumberFor(settings, did, numbers, now);
	const upgraded = upgradeInvoice(draft);
	// Issued first and stored last: a draft with problems is refused before
	// the service hears of its number.
	const issued = issue(upgraded, {
		number,
		issuer: settings.issuer,
		issuedBy: did,
		issuedAt: now.toISOString(),
		template: issuingTemplate(upgraded, settings),
		layout: layoutChoice(settings?.layout)
	});
	const request = payout ? paymentPageRequest(issued, number) : null;
	/** @type {{ url: string, token: string, service: string, inEInvoice?: true } | null} */
	let paymentPage = null;
	if (payout && request) {
		try {
			paymentPage = await payout.register(request);
			// Said on the invoice, so that the XML of one issued before this stays as it is.
			if (wantsXRechnung(issued)) paymentPage = { ...paymentPage, inEInvoice: true };
		} catch (error) {
			onPayoutWarning(payoutWarning('register', number, error));
		}
	}
	const stored = await store.invoices.put(paymentPage ? { ...issued, paymentPage } : issued);

	// A Storno takes back an invoice; one with a payment page gets it closed.
	const cancels = /** @type {{ cancels?: string }} */ (upgraded).cancels;
	const cancelled = cancels
		? invoices.find(
				(invoice) => invoice.state === 'issued' && invoice.number === cancels && invoice.paymentPage
			)
		: null;
	if (cancelled && closePaymentPage) {
		try {
			await closePaymentPage(cancelled.paymentPage);
		} catch (error) {
			onPayoutWarning(payoutWarning('cancel', cancelled.number, error));
		}
	}
	return stored;
}

/**
 * @param {'register' | 'cancel'} step
 * @param {string} number
 * @param {unknown} error
 * @returns {PayoutWarning}
 */
function payoutWarning(step, number, error) {
	const code = error instanceof PayoutError ? error.code : 'UNREACHABLE';
	const message = error instanceof Error ? error.message : String(error);
	return { step, code, message, number };
}

/**
 * Close the payment page of an invoice a Storno took back, again: for a
 * cancelled invoice whose page could not be closed when the Storno was
 * issued. Closing a closed page is no error.
 *
 * @param {any} invoice issued and cancelled, with `paymentPage`
 * @param {(page: { service: string, token: string }) => Promise<unknown>} closePaymentPage
 */
export async function closeCancelledPaymentPage(invoice, closePaymentPage) {
	if (invoice?.state !== 'issued' || !invoice.cancelledBy || !invoice.paymentPage?.token) {
		throw new Error('Only a cancelled invoice with a payment page has one to close.');
	}
	return closePaymentPage(invoice.paymentPage);
}

/**
 * The wording a draft is issued with, in the invoice's language
 * (`invoiceLanguage`): the settings' template, or the default letter where
 * the settings have none, with the sentence on currency and network when it
 * is paid on a chain. The classic layout goes without a letter nobody wrote.
 *
 * @param {any} draft upgraded
 * @param {any} settings
 */
function issuingTemplate(draft, settings) {
	const language = invoiceLanguage(draft);
	const own = String(settings?.template ?? '');
	const template =
		own.trim() === '' && layoutChoice(settings?.layout) !== CLASSIC
			? defaultTemplate(language, { ...draft, issuer: settings?.issuer })
			: own;
	return withNetworkNotice(template, draft, { language });
}

/**
 * A draft as issuing it now would show it, for the preview: the issuer from
 * the settings, the wording and the tax note issuing would freeze, but no
 * number and still a draft, so the document and its PDF say that it is one.
 * Nothing is stored.
 *
 * @param {any} draft
 * @param {any} settings
 */
export function draftPreview(draft, settings) {
	const upgraded = upgradeInvoice(draft);
	return {
		...upgraded,
		state: 'draft',
		number: '',
		issuer: settings?.issuer ?? {},
		template: issuingTemplate(upgraded, settings),
		layout: layoutChoice(settings?.layout),
		noteCode: requiredNoteCode(upgraded.taxMode),
		// Issuing will register it with the payout service: the preview says
		// so, without a link, which only the service gives.
		...(settings?.payout?.bitcoin && paymentPageRequest(upgraded, 'draft')
			? { paymentPage: { url: '' } }
			: {})
	};
}

/**
 * An example invoice to a made-up customer, as these settings would draw it:
 * what the settings show before anything is saved. It carries the number that
 * comes next and still says that it is a draft, on the page and in its PDF.
 *
 * @param {any} settings the settings as they are being typed
 * @param {string} number
 */
export function sampleInvoice(settings, number) {
	const vatRate = 19;
	const unit = settings?.defaultUnit ?? 'Stück';
	const draft = {
		...emptyDraft({
			taxMode: settings?.taxMode ?? 'standard',
			customer: {
				number: '1',
				name: 'Beispielkunde GmbH',
				address: 'Beispielweg 2\n54321 Beispielstadt',
				country: 'DE'
			}
		}),
		paymentTermsDays: settings?.paymentTermsDays ?? 14,
		lines: [
			emptyLine({
				description: 'Beispielposition',
				subtitle: 'Eine Zeile, die sie erklärt',
				details: ['Was getan wurde', 'Was noch getan wurde'],
				quantity: 2.5,
				unit,
				unitPrice: '10000',
				vatRate
			}),
			emptyLine({ description: 'Zweite Position', unit, unitPrice: '5000', vatRate })
		]
	};
	return { ...draftPreview(draft, settings), number };
}

/**
 * The draft of a Storno for an issued invoice (§31 Abs. 5 UStDV), stored and
 * ready to be issued like any other.
 *
 * @param {Store} store
 * @param {any} issued
 */
export async function draftCancellation(store, issued) {
	const draft = cancellationFor(upgradeInvoice(issued));
	return store.invoices.put(forStore(draft));
}

/**
 * @param {Store} store
 * @param {any} settings
 */
export async function saveSettings(store, settings) {
	return setSetting(store.settings, 'invoice', settings);
}
