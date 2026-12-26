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
import { dueDay } from './document.js';
import { moneyUnit, paidAtIssue, upgradeInvoice, vatInEuroCents } from './records.js';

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
	return {
		number: String(invoice.number ?? ''),
		issueDate: invoice.issueDate,
		deliveryDate: invoice.deliveryDate,
		currency,
		decimals,
		taxMode,
		taxExemption: invoice.taxExemption,
		note: invoice.notes,
		creditNoteFor: invoice.cancels || undefined,
		// A draft whose payment day is typed but not yet valid asks for no
		// transfer either; the form says what is wrong with the day.
		paid: paid ?? (!credit && paidOn ? { on: paidOn } : null),
		dueDate: dueDay(invoice.issueDate, invoice.paymentTermsDays ?? 0),
		paymentTermsDays: invoice.paymentTermsDays ?? 0,
		vatInEuroCents: vatInEuro,
		seller: issuer ?? invoice.issuer ?? {},
		buyer: invoice.customer ?? null,
		lines
	};
}
