/**
 * What an invoice needs before it can go out as an XRechnung, checked in the
 * app before it is issued.
 *
 * The rules themselves live in `@le-space/einvoice` (`einvoiceProblems`),
 * shared with the Eigenbeleg API; KoSIT checks them in CI there and here
 * (`scripts/kosit.sh`). This module chooses the format with the customer and
 * names each problem under this app's catalogue keys
 * (`invoice.problem.xr.*`), with its issuer and customer for the package's
 * seller and buyer.
 *
 * The address stays the free text the PDF prints. XRechnung wants the post
 * code, the city and the country on their own (BR-DE-3/4/8/9, BR-9/11), so
 * those are kept beside it, and the check makes sure the two agree.
 */

import { einvoiceProblems } from '@le-space/einvoice/rules';
import { toEInvoice } from './einvoice.js';

export { addressAgrees, isCountryCode, isEmail, postalFromAddress } from '@le-space/einvoice/rules';

/**
 * The formats an invoice can be sent in, as chosen with its customer: the PDF
 * alone, the PDF with an XRechnung beside it, or ZUGFeRD / Factur-X, the PDF
 * with the same XML embedded in it.
 */
export const E_INVOICE_FORMATS = Object.freeze(['pdf', 'xrechnung', 'zugferd']);

/**
 * Whether this invoice carries an e-invoice's XML: on its own (`xrechnung`) or
 * embedded in its PDF (`zugferd`). Either is checked before it is issued, by
 * the rules of `eInvoiceRules`. The format is chosen with the customer, and a
 * Storno keeps the customer of what it cancels.
 *
 * @param {{ customer?: { eInvoice?: string } } | null | undefined} invoice
 */
export function wantsXRechnung(invoice) {
	const format = invoice?.customer?.eInvoice;
	return format === 'xrechnung' || format === 'zugferd';
}

/**
 * Whether this invoice's PDF is to be a ZUGFeRD / Factur-X, with the XML
 * embedded.
 *
 * @param {{ customer?: { eInvoice?: string } } | null | undefined} invoice
 */
export function wantsZugferd(invoice) {
	return invoice?.customer?.eInvoice === 'zugferd';
}

/**
 * A Leitweg-ID, as `facturxProfile` of `@le-space/einvoice/facturx` reads it to
 * tell a public body. Written here again because that module brings pdf-lib
 * with it, which a page loads only to export; the spec holds the two together.
 */
const LEITWEG_ID = /^\d{2,12}(-[0-9A-Za-z]{1,30})?-\d{2}$/;

/**
 * The rules this e-invoice is checked by. An XRechnung, and a ZUGFeRD for a
 * public body (one with a Leitweg-ID), meet XRechnung's: a buyer reference, a
 * contact person, e-mail addresses. A ZUGFeRD for a business is EN 16931, which
 * is what § 14 UStG asks of an e-invoice, and needs none of those.
 *
 * @param {{ customer?: { eInvoice?: string, buyerReference?: string } | null } | null | undefined} invoice
 * @returns {'en16931' | 'xrechnung'}
 */
export function eInvoiceRules(invoice) {
	const reference = String(invoice?.customer?.buyerReference ?? '').trim();
	return wantsZugferd(/** @type {any} */ (invoice)) && !LEITWEG_ID.test(reference)
		? 'en16931'
		: 'xrechnung';
}

/**
 * What the package checks that this app asks for elsewhere: the names, the
 * VAT ids and countries a tax mode needs, the § 4 number (`draftProblems`,
 * `taxModeProblems`), with their own keys.
 */
const CHECKED_ELSEWHERE = new Set([
	'sellerName',
	'buyerName',
	'buyerVatId',
	'buyerCountryEu',
	'buyerCountryOutsideEu',
	'taxExemption'
]);

/** The package's seller and buyer, as this app's issuer and customer. @param {string} name */
const appName = (name) =>
	name
		.replace(/^seller/, 'issuer')
		.replace(/^buyer(?!Reference)/, 'customer')
		.replace(/^seller\./, 'issuer.');

/** @param {string} field */
const appField = (field) => field.replace(/^seller\./, 'issuer.').replace(/^buyer\./, 'customer.');

/**
 * What the e-invoice of this invoice would be rejected for, as problem codes
 * under `invoice.problem.xr.*`. A draft is checked against the issuer in the
 * settings, an issued invoice against the issuer frozen with it.
 *
 * @param {any} invoice a draft or an issued invoice
 * @param {{ issuer?: any }} [context]
 * @returns {{ code: string, field: string, line?: number }[]}
 */
export function xrechnungProblems(invoice, { issuer = invoice?.issuer } = {}) {
	return einvoiceProblems(toEInvoice(invoice, { issuer: issuer ?? {} }), {
		profile: eInvoiceRules(invoice)
	})
		.filter((problem) => !CHECKED_ELSEWHERE.has(problem.code))
		.map(({ code, field, line }) => ({
			code: `invoice.problem.xr.${appName(code)}`,
			field: appField(field),
			...(line === undefined ? {} : { line })
		}));
}
