/**
 * How VAT applies to a whole invoice, and what each way of not charging it
 * asks of the invoice.
 *
 * - `standard`: each line carries its rate (19, 7 or 0).
 * - `kleinunternehmer`: §19 UStG, no VAT may be shown at all (category E).
 * - `reverse-charge`: the recipient owes the VAT (§13b UStG, B2B services
 *   into another EU country); the invoice shows none (AE).
 * - `not-taxable`: the place of supply is not in Germany — a B2B service to a
 *   customer outside the EU, §3a Abs. 2 UStG (O, "not subject to VAT").
 * - `intra-eu-supply`: goods delivered to a business in another EU country,
 *   tax-exempt under §4 Nr. 1 b, §6a UStG (K).
 * - `export`: goods delivered outside the EU, tax-exempt under §4 Nr. 1 a,
 *   §6 UStG (G).
 * - `exempt`: tax-exempt under another number of §4 UStG, which the invoice
 *   names in `taxExemption` (E with that reason).
 *
 * The texts of the notes are a first wording, not tax advice: they are in the
 * catalogues (`invoice.note.*`), where an adviser's wording replaces them
 * without touching this module.
 *
 * @typedef {'standard' | 'kleinunternehmer' | 'reverse-charge' | 'not-taxable' | 'intra-eu-supply' | 'export' | 'exempt'} TaxMode
 */

/** Every tax mode, in the order the forms offer them. */
export const TAX_MODES = /** @type {readonly TaxMode[]} */ (
	Object.freeze([
		'standard',
		'kleinunternehmer',
		'reverse-charge',
		'not-taxable',
		'intra-eu-supply',
		'export',
		'exempt'
	])
);

/** @param {unknown} mode */
export function isTaxMode(mode) {
	return TAX_MODES.includes(/** @type {TaxMode} */ (mode));
}

/**
 * The member states of the EU, as EN 16931 writes their country codes (`EL`
 * for Greece, with `GR` beside it because an address may say so).
 */
const EU = new Set([
	'AT',
	'BE',
	'BG',
	'CY',
	'CZ',
	'DE',
	'DK',
	'EE',
	'EL',
	'GR',
	'ES',
	'FI',
	'FR',
	'HR',
	'HU',
	'IE',
	'IT',
	'LT',
	'LU',
	'LV',
	'MT',
	'NL',
	'PL',
	'PT',
	'RO',
	'SE',
	'SI',
	'SK'
]);

/**
 * Whether a country is inside the EU for this kind of supply. Northern
 * Ireland (`XI`) belongs to the EU's rules for goods, not for services.
 *
 * @param {unknown} country ISO 3166-1 alpha-2
 * @param {'goods' | 'services'} kind
 */
export function inEu(country, kind) {
	const code = String(country ?? '')
		.trim()
		.toUpperCase();
	return EU.has(code) || (kind === 'goods' && code === 'XI');
}

/**
 * The VAT category code EN 16931 uses for a line (BT-151).
 *
 * @param {number} ratePercent
 * @param {TaxMode} taxMode
 * @returns {VatCategory}
 */
export function vatCategoryFor(ratePercent, taxMode) {
	switch (taxMode) {
		case 'kleinunternehmer':
		case 'exempt':
			return 'E';
		case 'reverse-charge':
			return 'AE';
		case 'not-taxable':
			return 'O';
		case 'intra-eu-supply':
			return 'K';
		case 'export':
			return 'G';
		default:
			return ratePercent > 0 ? 'S' : 'Z';
	}
}

/** @typedef {'S' | 'Z' | 'E' | 'AE' | 'O' | 'K' | 'G'} VatCategory */

/** The note each tax mode obliges an invoice to carry, by its catalogue key. */
const NOTE_CODES = /** @type {Partial<Record<TaxMode, string>>} */ ({
	kleinunternehmer: 'invoice.note.kleinunternehmer',
	'reverse-charge': 'invoice.note.reverseCharge',
	'not-taxable': 'invoice.note.notTaxable',
	'intra-eu-supply': 'invoice.note.intraEuSupply',
	export: 'invoice.note.export',
	exempt: 'invoice.note.exempt'
});

/** The keys of every note, for the label map and the catalogue check. */
export const NOTE_KEYS = Object.freeze(Object.values(NOTE_CODES));

/**
 * The note an invoice must carry because of its tax mode, or null.
 *
 * @param {TaxMode | undefined} taxMode
 * @returns {string | null}
 */
export function requiredNoteCode(taxMode) {
	return (taxMode && NOTE_CODES[taxMode]) || null;
}

/**
 * The exemption reason (BT-120) and its code (BT-121) the XML gives for a tax
 * mode that charges no VAT. German, as the XML of every invoice is; the PDF's
 * note is in the invoice's language.
 *
 * @param {{ taxMode?: TaxMode, taxExemption?: string }} invoice
 * @returns {{ reason: string, code?: string } | null}
 */
export function exemptionFor(invoice) {
	switch (invoice.taxMode) {
		case 'kleinunternehmer':
			return { reason: 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.' };
		case 'reverse-charge':
			return {
				reason: 'Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge, § 13b UStG).',
				code: 'VATEX-EU-AE'
			};
		case 'not-taxable':
			return {
				reason: 'Nicht im Inland steuerbare Leistung (Leistungsort nach § 3a Abs. 2 UStG).',
				code: 'VATEX-EU-O'
			};
		case 'intra-eu-supply':
			return {
				reason: 'Steuerfreie innergemeinschaftliche Lieferung (§ 4 Nr. 1 Buchst. b, § 6a UStG).',
				code: 'VATEX-EU-IC'
			};
		case 'export':
			return {
				reason: 'Steuerfreie Ausfuhrlieferung (§ 4 Nr. 1 Buchst. a, § 6 UStG).',
				code: 'VATEX-EU-G'
			};
		case 'exempt':
			return { reason: `Steuerfrei nach ${String(invoice.taxExemption ?? '').trim()}.` };
		default:
			return null;
	}
}

/**
 * What a tax mode needs of the draft before it can be issued, as problem
 * codes under `invoice.problem.*`.
 *
 * - Reverse charge, an intra-Community supply: the customer's VAT id
 *   (§13b Abs. 5, §14a Abs. 1 and 3 UStG).
 * - An intra-Community supply: the issuer's VAT id too (§14a Abs. 3 UStG),
 *   and a customer in another member state.
 * - Not taxable here, an export: a customer outside the EU.
 * - Exempt under §4: the number it is exempt under.
 *
 * @param {any} draft
 * @param {{ issuer?: any }} [context]
 * @returns {{ code: string, field: string }[]}
 */
export function taxModeProblems(draft, { issuer } = {}) {
	/** @type {{ code: string, field: string }[]} */
	const problems = [];
	const text = (/** @type {unknown} */ value) => (typeof value === 'string' ? value.trim() : '');
	const mode = draft?.taxMode ?? 'standard';
	const country = text(draft?.customer?.country).toUpperCase();
	const home = text(issuer?.country).toUpperCase() || 'DE';

	if ((mode === 'reverse-charge' || mode === 'intra-eu-supply') && !text(draft?.customer?.vatId)) {
		problems.push({
			code:
				mode === 'reverse-charge'
					? 'invoice.problem.customerVatId'
					: 'invoice.problem.customerVatIdSupply',
			field: 'customer.vatId'
		});
	}
	if (mode === 'intra-eu-supply') {
		if (!text(issuer?.vatId)) {
			problems.push({ code: 'invoice.problem.issuerVatIdSupply', field: 'issuer.vatId' });
		}
		if (!inEu(country, 'goods') || country === home) {
			problems.push({ code: 'invoice.problem.customerCountryEu', field: 'customer.country' });
		}
	}
	if (mode === 'not-taxable' || mode === 'export') {
		if (!/^[A-Z0-9]{2}$/.test(country) || inEu(country, mode === 'export' ? 'goods' : 'services')) {
			problems.push({
				code: 'invoice.problem.customerCountryOutsideEu',
				field: 'customer.country'
			});
		}
	}
	if (mode === 'exempt' && !text(draft?.taxExemption)) {
		problems.push({ code: 'invoice.problem.taxExemption', field: 'taxExemption' });
	}
	return problems;
}

/**
 * Whether the draft form has to ask for the customer's country because of
 * the tax mode, whether or not an e-invoice wants it.
 *
 * @param {TaxMode | undefined} taxMode
 */
export function taxModeNeedsCountry(taxMode) {
	return taxMode === 'not-taxable' || taxMode === 'intra-eu-supply' || taxMode === 'export';
}
