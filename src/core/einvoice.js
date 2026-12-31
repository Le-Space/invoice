/**
 * An invoice of this app as the e-invoice `@le-space/einvoice` writes and
 * checks: the CII XML (XRechnung, ZUGFeRD / Factur-X), its rules and its
 * totals live there, shared with the Eigenbeleg API
 * (Le-Space/eigenbeleg-agent#124). What stays here is how this app's record
 * reads as one: its issuer and customer are the seller and the buyer, a
 * Storno's lines come back with positive quantities, a payment before issue
 * is all of the gross prepaid, and an invoice in dollars carries its VAT in
 * euros (BT-111).
 */

import { computeTotals } from '@le-space/einvoice/totals';
import { dueDay, formatDay } from './document.js';
import { invoiceLanguage, localeOf } from './presentation.js';
import { moneyUnit, paidAtIssue, upgradeInvoice, vatInEuroCents } from './records.js';

/** What BT-22 says of a period of service, in the invoice's language. */
const PERIOD_NOTE = {
	de: 'Leistungszeitraum: {from} bis {to}',
	en: 'Period of service: {from} to {to}'
};

/**
 * The invoice's notes (BT-22), after its period of service, if it has one. The
 * delivery date (BT-72) is the period's last day; `@le-space/einvoice` has no
 * field for its first (BG-14), and the XML must not say less than the page.
 *
 * @param {any} invoice
 */
function noteOf(invoice) {
	const { deliveryFrom: from, deliveryDate: to, notes } = invoice;
	if (!from || !to || from === to) return notes;
	const language = invoiceLanguage(invoice);
	const locale = localeOf(language);
	const period = PERIOD_NOTE[language]
		.replace('{from}', formatDay(from, locale))
		.replace('{to}', formatDay(to, locale));
	return [period, String(notes ?? '').trim()].filter(Boolean).join('\n');
}

/**
 * A party with its address as `@le-space/einvoice` reads one: the street lines
 * found at issue, each on its own, over post code and city. Without them the
 * address goes as it was typed: in a draft, and in an invoice issued before
 * they were kept, whose XML must stay what the customer has.
 *
 * @param {any} party
 */
function withStreet(party) {
	if (!Array.isArray(party?.streetLines)) return party;
	return {
		...party,
		address: [...party.streetLines, `${party.postcode} ${party.city}`].join('\n')
	};
}

/**
 * @param {any} record a draft or an issued invoice
 * @param {{ issuer?: any }} [context] the issuer of a draft (the settings'); an
 *   issued invoice carries its own
 * @returns {import('@le-space/einvoice/cii').EInvoice}
 */
export function toEInvoice(record, { issuer } = {}) {
	const invoice = upgradeInvoice(record) ?? {};
	const credit = Boolean(invoice.cancels);
	const { code: currency, decimals } = moneyUnit(invoice);
	const taxMode = invoice.taxMode ?? 'standard';
	// A Storno keeps the cancelled lines with negative quantities; a credit
	// note states them the way an invoice does, and its type code says which
	// way the money goes.
	const lines = (Array.isArray(invoice.lines) ? invoice.lines : []).map(
		(/** @type {any} */ line) => (credit ? { ...line, quantity: -line.quantity } : line)
	);
	let vatInEuro = null;
	try {
		vatInEuro = vatInEuroCents(invoice, computeTotals(lines, taxMode));
	} catch {
		// A draft with an amount that is none yet has no VAT in euros either.
	}
	const paid = credit ? null : paidAtIssue(invoice);
	const paidOn = String(invoice.paidOn ?? '').trim();
	const party = invoice.state === 'issued' ? withStreet : (/** @type {any} */ typed) => typed;
	return {
		number: String(invoice.number ?? ''),
		issueDate: invoice.issueDate,
		deliveryDate: invoice.deliveryDate,
		currency,
		decimals,
		taxMode,
		taxExemption: invoice.taxExemption,
		note: noteOf(invoice),
		creditNoteFor: invoice.cancels || undefined,
		// A draft whose payment day is typed but not yet valid asks for no
		// transfer either; the form says what is wrong with the day.
		paid: paid ?? (!credit && paidOn ? { on: paidOn } : null),
		dueDate: dueDay(invoice.issueDate, invoice.paymentTermsDays ?? 0),
		paymentTermsDays: invoice.paymentTermsDays ?? 0,
		vatInEuroCents: vatInEuro,
		seller: issuer ?? party(invoice.issuer) ?? {},
		buyer: party(invoice.customer) ?? null,
		lines
	};
}
