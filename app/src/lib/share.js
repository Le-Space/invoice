// Sharing an issued invoice: the files it goes out as, handed to the share
// sheet (Web Share API), or — where a browser cannot share files — downloaded
// and a mail to the customer opened.
//
// Nothing here sends anything. The share sheet hands the files to the app the
// user picks there; the fallback opens the user's own mail client, which
// cannot take attachments through `mailto:`: the files are downloaded, and
// the page asks the user to attach them.

/** @typedef {'pdf' | 'xml'} SharedPart */

/**
 * Which files an invoice goes out as, by its e-invoice format (the
 * customer's `eInvoice`). A ZUGFeRD invoice goes out as its hybrid PDF
 * alone, the XML inside it: the page's `pdf` maker builds the hybrid.
 *
 * @type {Readonly<Record<string, readonly SharedPart[]>>}
 */
export const SHARED_PARTS = Object.freeze({
	pdf: /** @type {readonly SharedPart[]} */ (Object.freeze(['pdf'])),
	xrechnung: /** @type {readonly SharedPart[]} */ (Object.freeze(['pdf', 'xml'])),
	zugferd: /** @type {readonly SharedPart[]} */ (Object.freeze(['pdf']))
});

/**
 * The parts an issued invoice is shared as. An XRechnung customer whose
 * invoice cannot have its XML (`hasXml` false) gets the PDF, as the download
 * buttons offer it.
 *
 * @param {{ customer?: { eInvoice?: string } } | null | undefined} invoice
 * @param {{ hasXml?: boolean }} [options]
 * @returns {SharedPart[]}
 */
export function sharedParts(invoice, { hasXml = false } = {}) {
	const format = invoice?.customer?.eInvoice || 'pdf';
	const parts = SHARED_PARTS[format] ?? SHARED_PARTS.pdf;
	return parts.filter((part) => part !== 'xml' || hasXml);
}

/**
 * The files, one per part, from the page's makers (the same bytes and names
 * as its downloads).
 *
 * @param {SharedPart[]} parts
 * @param {Record<SharedPart, () => Promise<File> | File>} makers
 * @returns {Promise<File[]>}
 */
export async function buildFiles(parts, makers) {
	return Promise.all(parts.map((part) => makers[part]()));
}

/**
 * Whether this browser can hand these files to the share sheet.
 *
 * @param {any} nav `navigator`, or a stand-in
 * @param {File[]} files
 */
export function canShareFiles(nav, files) {
	if (!nav || typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return false;
	try {
		return Boolean(nav.canShare({ files }));
	} catch {
		return false;
	}
}

/**
 * Whether this browser can share files at all: asked before the real files
 * are there, with an empty PDF, to label the button.
 *
 * @param {any} nav
 */
export function canShareAnyFile(nav) {
	if (typeof File !== 'function') return false;
	return canShareFiles(nav, [new File([], 'probe.pdf', { type: 'application/pdf' })]);
}

/**
 * A `mailto:` link: to the customer's invoice address (BT-49) if there is one,
 * else to nobody, the user fills it in.
 *
 * @param {{ to?: string, subject: string, body: string }} mail
 */
export function mailtoUrl({ to = '', subject, body }) {
	const address = encodeURIComponent(to.trim()).replace(/%40/g, '@');
	return `mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/**
 * Share the files, or say that the fallback is due.
 *
 * - `shared`: the share sheet took them;
 * - `cancelled`: the user closed the sheet (AbortError), nothing to say;
 * - `fallback`: this browser cannot share these files; download and mail.
 *
 * Any other error is thrown, for the page to show.
 *
 * @param {any} nav
 * @param {{ files: File[], title: string, text: string }} data
 * @returns {Promise<'shared' | 'cancelled' | 'fallback'>}
 */
export async function shareFiles(nav, { files, title, text }) {
	if (!canShareFiles(nav, files)) return 'fallback';
	try {
		await nav.share({ files, title, text });
		return 'shared';
	} catch (e) {
		if (e && /** @type {any} */ (e).name === 'AbortError') return 'cancelled';
		throw e;
	}
}
