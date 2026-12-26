/**
 * The invoice PDF as ZUGFeRD / Factur-X: a PDF/A-3b with the CII XML embedded
 * as `factur-x.xml`.
 *
 * The XML, the XMP, the output intent and the embedding are
 * `@le-space/einvoice`'s (shared with the Eigenbeleg API); this module reads
 * this app's record for it and names this app as the producer. `pdf.js`
 * draws the page with every font embedded and calls `makeFacturX` last.
 *
 * veraPDF checks the result against PDF/A-3B in CI, and KoSIT the XML read
 * back out of it (`scripts/zugferd.sh`).
 */

import {
	FACTURX_FILE_NAME,
	facturxProfile as profileOf,
	facturxXmp as xmpOf,
	makeFacturX as embed,
	readFacturXml
} from '@le-space/einvoice/facturx';
import { EN16931_GUIDELINE, XRECHNUNG_GUIDELINE } from '@le-space/einvoice/cii';
import { upgradeInvoice } from './records.js';
import { wantsZugferd, xrechnungProblems } from './xrechnung-rules.js';
import { xrechnungXml } from './xrechnung.js';

export { EN16931_GUIDELINE, FACTURX_FILE_NAME, readFacturXml };

/** The producer and creator a Factur-X of this app names, in Info and XMP alike. */
export const FACTURX_PRODUCER = 'Le-Space invoice';

/**
 * The Factur-X profile of this invoice: XRECHNUNG for a public body, which is
 * addressed by its Leitweg-ID, EN 16931 for everybody else.
 *
 * @param {any} invoice
 * @returns {'EN 16931' | 'XRECHNUNG'}
 */
export function facturxProfile(invoice) {
	return profileOf({ buyer: invoice?.customer ?? null });
}

/**
 * Whether this record's PDF is a Factur-X: an issued invoice whose customer
 * gets ZUGFeRD, with nothing the check refuses.
 *
 * @param {any} record
 */
export function hasZugferd(record) {
	const invoice = upgradeInvoice(record);
	return (
		invoice?.state === 'issued' &&
		Boolean(invoice.number) &&
		wantsZugferd(invoice) &&
		xrechnungProblems(invoice).length === 0
	);
}

/**
 * The CII XML a Factur-X of this record embeds: the XRechnung, declaring the
 * guideline of its profile.
 *
 * @param {any} record an issued invoice
 */
export function facturxXml(record) {
	const guideline =
		facturxProfile(record) === 'XRECHNUNG' ? XRECHNUNG_GUIDELINE : EN16931_GUIDELINE;
	return xrechnungXml(record, { guideline });
}

/**
 * The XMP packet of a Factur-X of this app.
 *
 * @param {{ title: string, date: Date, profile: string }} options
 */
export function facturxXmp({ title, date, profile }) {
	return xmpOf({ title, date, profile, producer: FACTURX_PRODUCER });
}

/**
 * Turns a drawn invoice into a Factur-X: XMP, output intent, file identifier
 * and the embedded XML. Call it last, before `save`, on a document whose
 * fonts are all embedded.
 *
 * @param {any} pdf the pdf-lib document
 * @param {typeof import('pdf-lib')} lib
 * @param {{ xml: string, profile: 'EN 16931' | 'XRECHNUNG', title: string, date: Date }} options
 */
export function makeFacturX(pdf, lib, options) {
	embed(pdf, lib, { ...options, producer: FACTURX_PRODUCER });
}
