/**
 * An issued invoice as an XRechnung: UN/CEFACT CII (D16B), CIUS XRechnung 3.0,
 * EN 16931. The XML is written by `@le-space/einvoice` (`ciiXml`), from the
 * record as `toEInvoice` reads it.
 *
 * It is written from the issued record, as the PDF is, and its figures come
 * from the same `computeTotals`: the XML and the PDF of one invoice cannot add
 * up differently. What it needs beyond the PDF is checked by
 * `xrechnungProblems` before the invoice is issued, and `xrechnungXml` refuses
 * an invoice that would still fail it. KoSIT's validator checks the result in
 * CI (`scripts/kosit.sh`, the fixtures from `scripts/xrechnung-fixtures.js`).
 *
 * A Storno is a credit note (type code 381): its lines come back with the
 * quantities positive, and it names the invoice it cancels (BT-25). It pays
 * nothing in, so its payment means is "not defined" rather than the issuer's
 * account.
 *
 * Element order follows the CII schema, which is a sequence: an element out of
 * order is a schema error, not a style question.
 */

import { ciiXml, unitCode, XRECHNUNG_GUIDELINE } from '@le-space/einvoice/cii';
import { toEInvoice } from './einvoice.js';
import { upgradeInvoice } from './records.js';
import { xrechnungProblems } from './xrechnung-rules.js';

export { unitCode, XRECHNUNG_GUIDELINE };
/** BT-23: the business process, which PEPPOL-EN16931-R001 requires. */
export { BUSINESS_PROCESS as XRECHNUNG_PROCESS } from '@le-space/einvoice/cii';

/**
 * The XRechnung's file name, beside the PDF's.
 *
 * @param {{ number?: string }} invoice
 */
export function xrechnungFileName(invoice) {
	const number = String(invoice?.number ?? 'Entwurf').replace(/[^A-Za-z0-9._-]/g, '-');
	return `Rechnung-${number}.xml`;
}

/**
 * Whether this record has an XRechnung beside its PDF: an issued invoice whose
 * customer gets one, with nothing the check refuses. A ZUGFeRD invoice carries
 * its XML inside the PDF instead (`hasZugferd` in `facturx.js`). An invoice issued
 * before the app knew XRechnung has none; it stays the PDF it was.
 *
 * @param {any} record
 */
export function hasXRechnung(record) {
	const invoice = upgradeInvoice(record);
	return (
		invoice?.state === 'issued' &&
		Boolean(invoice.number) &&
		invoice.customer?.eInvoice === 'xrechnung' &&
		xrechnungProblems(invoice).length === 0
	);
}

/**
 * The XRechnung of an issued invoice, as a UTF-8 XML string.
 *
 * `guideline` is BT-24. A Factur-X of a business declares EN 16931 instead of
 * XRechnung (`facturx.js`); the rest of the XML is the same, and an XRechnung
 * is EN 16931 with more rules, so it passes both.
 *
 * @param {any} record an issued invoice
 * @param {{ guideline?: string }} [options]
 * @returns {string}
 */
export function xrechnungXml(record, { guideline = XRECHNUNG_GUIDELINE } = {}) {
	const invoice = upgradeInvoice(record);
	if (invoice?.state !== 'issued' || !invoice.number) {
		throw new Error('Only an issued invoice has an XRechnung.');
	}
	const problems = xrechnungProblems(invoice);
	if (problems.length > 0) {
		throw new Error(`This invoice cannot be an XRechnung: ${problems[0].code}`);
	}
	// The app checks a draft against XRechnung's rules whatever the guideline,
	// so a ZUGFeRD in the EN 16931 profile is held to them too.
	return ciiXml(toEInvoice(invoice), { guideline, profile: 'xrechnung' });
}
