/**
 * What every invoice of this list starts from: who is charging, and in which
 * series the numbers are handed out.
 *
 * It lives in the list itself rather than in this browser, because the list is
 * what travels between the devices of one business — a second device must not
 * invent a second issuer address. The series is the exception it cannot be:
 * each identity gets its own, and that is exactly what lets both devices issue
 * while neither can see the other (see `series.js`).
 */

import { nextInvoiceNumber } from './numbering.js';
import { LAYOUT, layoutChoice } from './presentation.js';
import { circleForIdentity } from './series.js';
import { E_INVOICE_FORMATS } from './xrechnung-rules.js';

/** Where the settings sit in the list. Not a todo, not an invoice. */
export const INVOICE_SETTINGS_KEY = 'settings/invoice';

/** @param {string} key */
export function isInvoiceSettingsKey(key) {
	return key === INVOICE_SETTINGS_KEY;
}

/**
 * Who is charging, in the detail a German invoice is expected to carry.
 *
 * §14 Abs. 4 UStG asks for the issuer's full name and address, their VAT id or
 * tax number, and the invoice's own particulars. The rest of the footer — the
 * register entry, the managing director, the bank — is not the UStG's business
 * but §35a GmbHG's and §5 TMG's, and every invoice a business sends carries it
 * anyway, because that is where a customer looks for where to pay.
 *
 * `contactName`, `postcode`, `city` and `country` are what an XRechnung needs
 * beyond the printed footer: a contact person (BT-41, BR-DE-5), and the post
 * code, city and ISO 3166-1 country of the address on their own (BR-DE-3/4).
 * The PDF keeps printing `address` as it is typed.
 *
 * @typedef {{
 *   name: string, address: string, vatId: string, taxNumber: string,
 *   email: string, phone: string, web: string,
 *   contactName: string, postcode: string, city: string, country: string,
 *   bank: { name: string, iban: string, bic: string },
 *   crypto: { btc: string, eth: string },
 *   register: { court: string, number: string, managingDirector: string },
 *   logo: string
 * }} Issuer
 */

/** @param {Partial<Issuer>} [values] @returns {Issuer} */
export function emptyIssuer(values = {}) {
	return {
		name: '',
		address: '',
		vatId: '',
		taxNumber: '',
		email: '',
		phone: '',
		web: '',
		contactName: '',
		postcode: '',
		city: '',
		country: '',
		...values,
		bank: { name: '', iban: '', bic: '', ...(values.bank ?? {}) },
		// Where an invoice in that currency is paid to (payment-code.js); `eth`
		// serves ETH, POL and USDC alike, an EVM address being the same on each.
		// Only these two: addresses on other chains are not published (an
		// earlier build had NYM and Akash; the next save drops them).
		crypto: { btc: values.crypto?.btc ?? '', eth: values.crypto?.eth ?? '' },
		register: { court: '', number: '', managingDirector: '', ...(values.register ?? {}) },
		// A PNG as a data URL. It travels with the list, because a logo that
		// lives on one device is missing from every invoice the other one writes.
		logo: values.logo ?? ''
	};
}

/**
 * Where a euro invoice can also be paid in Bitcoin (Le-Space/invoice#88): the
 * payout service a new invoice is registered with, and whether it is. Off by
 * default; the bank transfer works either way.
 *
 * @typedef {{ bitcoin: boolean, origin: string }} PayoutSettings
 */

/** The payout service of Le Space, next to its credits. */
export const DEFAULT_PAYOUT_ORIGIN = 'https://credits.le-space.de';

/**
 * The payout settings as they are kept: the switch on only when it is `true`,
 * the service's address trimmed and without a trailing slash, the default
 * where none is given. Whether the address is one the app talks to is the
 * app's question (app/src/lib/payout.js), asked when it is used.
 *
 * @param {unknown} value
 * @returns {PayoutSettings}
 */
export function normalisePayout(value) {
	const payout = value && typeof value === 'object' ? /** @type {any} */ (value) : {};
	const origin = typeof payout.origin === 'string' ? payout.origin.trim().replace(/\/+$/, '') : '';
	return { bitcoin: payout.bitcoin === true, origin: origin || DEFAULT_PAYOUT_ORIGIN };
}

/**
 * @param {string} identityId
 * @returns {{
 *   issuer: Issuer,
 *   circles: Record<string, import('./numbering.js').NumberCircle>,
 *   taxMode: import('./records.js').TaxMode,
 *   paymentTermsDays: number,
 *   template: string,
 *   layout: number,
 *   eInvoice: 'pdf' | 'xrechnung' | 'zugferd',
 *   units: string[],
 *   defaultUnit: string,
 *   cryptoUnit: string,
 *   payout: PayoutSettings
 * }}
 */
export function defaultInvoiceSettings(identityId) {
	return {
		issuer: emptyIssuer(),
		// One circle per identity, kept under the identity it belongs to: a
		// second device adds its own and rewrites nobody else's. Before there is
		// an identity — the page is open, the passkey is not — there is nothing
		// to derive a series from, and settings without a series are still
		// settings.
		circles: identityId ? { [identityId]: circleForIdentity(identityId) } : {},
		taxMode: 'standard',
		paymentTermsDays: 14,
		// The wording of the letter, as Markdown. Empty means "whatever this
		// reader's language says by default", which the app fills in.
		template: '',
		// How a new invoice is drawn (`presentation.js`), and the format a new
		// customer gets it in; both can be chosen anew at any time, and an issued
		// invoice keeps its own.
		layout: LAYOUT,
		eInvoice: 'pdf',
		// The units a line may be counted in, as the person keeps them; a new
		// line gets `defaultUnit`, a crypto line `cryptoUnit`.
		units: [...DEFAULT_UNITS],
		defaultUnit: 'Stück',
		cryptoUnit: 'Pauschale',
		payout: normalisePayout(null)
	};
}

/** The units a new list starts with. */
export const DEFAULT_UNITS = Object.freeze(['Stück', 'Stunde', 'Tag', 'Monat', 'Pauschale']);
/** How long a unit may be, and how many there may be. */
export const UNIT_MAX_LENGTH = 30;
export const UNITS_MAX = 50;

/**
 * The units as they are kept: trimmed, none empty, none twice (whatever the
 * case), none longer than `UNIT_MAX_LENGTH`; the defaults when none is left.
 *
 * @param {unknown} units
 * @returns {string[]}
 */
export function normaliseUnits(units) {
	/** @type {string[]} */
	const kept = [];
	for (const unit of Array.isArray(units) ? units : []) {
		const name = String(unit ?? '').trim();
		if (!name || name.length > UNIT_MAX_LENGTH) continue;
		if (kept.some((k) => k.toLowerCase() === name.toLowerCase())) continue;
		kept.push(name);
		if (kept.length >= UNITS_MAX) break;
	}
	return kept.length > 0 ? kept : [...DEFAULT_UNITS];
}

/**
 * @param {unknown} wanted
 * @param {string[]} units
 * @param {string} fallback
 */
function unitAmong(wanted, units, fallback) {
	const name = String(wanted ?? '').trim();
	if (units.includes(name)) return name;
	return units.includes(fallback) ? fallback : units[0];
}

/**
 * Read stored settings back, filling in what is missing.
 *
 * A device that opens a list for the first time finds settings without its own
 * circle in them; it adds one rather than borrowing another device's, which
 * would be the one way to make two devices share a counter.
 *
 * @param {unknown} stored
 * @param {string} identityId
 */
export function normaliseInvoiceSettings(stored, identityId) {
	const defaults = defaultInvoiceSettings(identityId);
	const value = stored && typeof stored === 'object' ? /** @type {any} */ (stored) : {};
	const circles = value.circles && typeof value.circles === 'object' ? { ...value.circles } : {};
	if (identityId && !circles[identityId]?.pattern) {
		circles[identityId] = defaults.circles[identityId];
	}

	return {
		// Nested groups are filled in one by one: settings written before the
		// footer existed carry an issuer without a bank, and reading them must
		// not produce an issuer without a bank either.
		issuer: emptyIssuer(value.issuer ?? {}),
		circles,
		taxMode: value.taxMode ?? defaults.taxMode,
		paymentTermsDays: Number.isInteger(value.paymentTermsDays)
			? value.paymentTermsDays
			: defaults.paymentTermsDays,
		template: typeof value.template === 'string' ? value.template : defaults.template,
		layout: layoutChoice(value.layout),
		eInvoice: /** @type {'pdf' | 'xrechnung' | 'zugferd'} */ (
			E_INVOICE_FORMATS.includes(value.eInvoice) ? value.eInvoice : defaults.eInvoice
		),
		...(() => {
			const units = value.units === undefined ? defaults.units : normaliseUnits(value.units);
			return {
				units,
				defaultUnit: unitAmong(value.defaultUnit, units, defaults.defaultUnit),
				cryptoUnit: unitAmong(value.cryptoUnit, units, defaults.cryptoUnit)
			};
		})(),
		payout: normalisePayout(value.payout)
	};
}

/**
 * The circle this identity issues from.
 *
 * @param {ReturnType<typeof normaliseInvoiceSettings>} settings
 * @param {string} identityId
 */
export function circleOf(settings, identityId) {
	if (settings.circles[identityId]) return settings.circles[identityId];
	return identityId ? circleForIdentity(identityId) : null;
}

/**
 * The number this identity's next invoice gets.
 *
 * `issuedNumbers` is every number in the list, from every device: the circle
 * itself decides which of them are its own, because another identity's numbers
 * do not fit this pattern and are therefore not counted.
 *
 * @param {ReturnType<typeof normaliseInvoiceSettings>} settings
 * @param {string} identityId
 * @param {string[]} issuedNumbers
 * @param {Date} [date]
 */
export function nextNumberFor(settings, identityId, issuedNumbers, date = new Date()) {
	const circle = circleOf(settings, identityId);
	return circle ? nextInvoiceNumber(circle, issuedNumbers, date) : '';
}
