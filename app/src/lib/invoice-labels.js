// The words of the printed invoice, in the invoice's own language
// (`@le-space/invoice/presentation`), not in the language the app is shown in:
// an invoice for a customer abroad is written in English, and an issued one
// keeps the language it was issued in.

import { documentLabels } from '@le-space/invoice/labels';
import { invoiceLanguage } from '@le-space/invoice/presentation';
import en from '@le-space/invoice/i18n/en.json';
import { t } from './i18n/index.js';

/**
 * @param {any} catalogue
 * @param {string} key
 * @returns {string | undefined}
 */
function lookup(catalogue, key) {
	/** @type {any} */
	let node = catalogue;
	for (const part of key.split('.')) {
		if (node === null || typeof node !== 'object') return undefined;
		node = node[part];
	}
	return typeof node === 'string' ? node : undefined;
}

/**
 * The label map `documentModel` and the PDF read, for this invoice.
 *
 * German comes from the app's catalogue, as it always did, so an invoice
 * issued in German draws the same bytes as before; English from the core's.
 *
 * @param {any} invoice a draft or an issued invoice
 * @returns {Record<string, string>}
 */
export function invoiceLabels(invoice) {
	if (invoiceLanguage(invoice) === 'en') {
		return documentLabels((key) => lookup(en, key) ?? t(key));
	}
	return documentLabels((key) => t(key));
}
