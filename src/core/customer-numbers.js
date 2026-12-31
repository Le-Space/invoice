/**
 * Customer numbers: what each customer is called in the books.
 *
 * There is no list of customers beside the invoices to keep in step with them.
 * The invoices are the list: every one keeps its customer as it was written,
 * number included, so the last invoice to a customer says which number they
 * have, and the numbers together say which is free.
 *
 * A number is the issuer's to give and never a must (§14 UStG does not ask for
 * one). So nothing here hands one out by itself: a customer who has a number
 * gets it again, a new one is offered the next free one.
 *
 * Two devices that do not see each other can offer the same number to two
 * customers. That breaks nothing (an invoice is told apart by its own number),
 * and both see it once their books meet.
 */

/** How long a customer number may be, in characters. */
export const CUSTOMER_NUMBER_MAX = 40;

const CONTROL = /[\p{Cc}\u2028\u2029]/u;

/**
 * @typedef {{ number?: string, name?: string, address?: string, vatId?: string,
 *   contact?: { book: string, ref: string } }} Customer
 * @typedef {{ customer: Customer, number: string, invoice: string }} Numbered
 *   a customer with a number, and the invoice that says so ('' for a draft)
 */

/**
 * A customer number as it is kept: trimmed, or '' for what is none – empty,
 * too long, or with control characters in it.
 *
 * @param {unknown} value
 */
export function customerNumber(value) {
	const number = typeof value === 'string' ? value.trim() : '';
	return CONTROL.test(number) || [...number].length > CUSTOMER_NUMBER_MAX ? '' : number;
}

/** Spelled the same, whatever the case, the commas and the line breaks. @param {unknown} value */
const spelled = (value) =>
	String(value ?? '')
		.normalize('NFC')
		.toLowerCase()
		.replace(/[\s,]+/g, ' ')
		.trim();

/** A VAT ID without the spaces and dots people type into one. @param {unknown} value */
const vatIdOf = (value) =>
	String(value ?? '')
		.toUpperCase()
		.replace(/[^A-Z0-9]/g, '');

/**
 * Whether two customers are one: `sure` when they come from the same card of
 * the same address book, have the same VAT ID, or the same name at the same
 * address; `maybe` when only the name is the same, for somebody who moved is
 * still the customer, and a namesake is not; null otherwise.
 *
 * @param {Customer | null | undefined} a
 * @param {Customer | null | undefined} b
 * @returns {'sure' | 'maybe' | null}
 */
export function sameCustomer(a, b) {
	if (!a || !b) return null;
	if (a.contact?.ref && a.contact.ref === b.contact?.ref && a.contact.book === b.contact.book) {
		return 'sure';
	}
	const vatIds = [vatIdOf(a.vatId), vatIdOf(b.vatId)];
	if (vatIds[0] && vatIds[1]) return vatIds[0] === vatIds[1] ? 'sure' : null;
	const name = spelled(a.name);
	if (!name || name !== spelled(b.name)) return null;
	const address = spelled(a.address);
	return address && address === spelled(b.address) ? 'sure' : 'maybe';
}

/**
 * The customers with a number, in the order of the invoices. A draft another
 * app proposed counts only once it is issued: until then nobody has read it.
 * A Storno never does: it repeats the invoice it takes back, and would bring
 * back a number that was changed since.
 *
 * @param {any[]} invoices newest first
 * @param {string} [except] the id of the draft being written
 * @returns {Numbered[]}
 */
export function numberedCustomers(invoices, except) {
	return invoices
		.filter((invoice) => invoice.id !== except && !invoice.deleted && !invoice.cancels)
		.filter((invoice) => invoice.state === 'issued' || !invoice.proposal)
		.map((invoice) => ({
			customer: invoice.customer ?? {},
			number: customerNumber(invoice.customer?.number),
			invoice: invoice.state === 'issued' ? String(invoice.number ?? '') : ''
		}))
		.filter((entry) => entry.number !== '');
}

/**
 * The number this customer has: from the newest invoice to them, and only
 * where there is none from one to somebody who may be them.
 *
 * @param {Customer} customer
 * @param {Numbered[]} numbered newest first
 * @returns {(Numbered & { sure: boolean }) | null}
 */
export function knownNumber(customer, numbered) {
	const sure = numbered.find((entry) => sameCustomer(entry.customer, customer) === 'sure');
	if (sure) return { ...sure, sure: true };
	const maybe = numbered.find((entry) => sameCustomer(entry.customer, customer) === 'maybe');
	return maybe ? { ...maybe, sure: false } : null;
}

/**
 * Who else has the number the customer is given, or null: for a number
 * nobody has, and for one this customer had before.
 *
 * @param {Customer} customer
 * @param {Numbered[]} numbered
 * @returns {Numbered | null}
 */
export function numberTakenBy(customer, numbered) {
	const number = customerNumber(customer.number).toLowerCase();
	if (!number) return null;
	const holders = numbered.filter((entry) => entry.number.toLowerCase() === number);
	return holders.some((entry) => sameCustomer(entry.customer, customer))
		? null
		: (holders[0] ?? null);
}

/** What a counter can still count: fifteen digits stay exact. */
const COUNTED = /^(.*?)(\d{1,15})$/su;

/**
 * The next free number, counted on from those there are: `10042` → `10043`,
 * `K-0099` → `K-0100`. Where they are written in several ways, the one most
 * customers have goes on, of two the newer. Null where there is none yet, or
 * none that ends in digits: the first is for a person to choose.
 *
 * @param {Numbered[]} numbered newest first
 * @returns {string | null}
 */
export function nextCustomerNumber(numbered) {
	/** @type {Map<string, Map<number, number>>} what stands before the counter → the counts, with their width */
	const series = new Map();
	for (const { number } of numbered) {
		const [, before, digits] = COUNTED.exec(number) ?? [];
		if (digits === undefined) continue;
		const counts = series.get(before) ?? new Map();
		counts.set(Number(digits), Math.max(counts.get(Number(digits)) ?? 0, digits.length));
		series.set(before, counts);
	}
	/** @type {[string, Map<number, number>] | null} */
	let most = null;
	for (const entry of series) if (!most || entry[1].size > most[1].size) most = entry;
	if (!most) return null;
	const [before, counts] = most;
	const highest = Math.max(...counts.keys());
	const count = String(highest + 1).padStart(counts.get(highest) ?? 1, '0');
	// Longer than what is counted: the digits before it would have to count along.
	if (/\d$/.test(before) && count.length > (counts.get(highest) ?? 1)) return null;
	return customerNumber(`${before}${count}`) || null;
}

/**
 * The number a draft goes on with once its customer was filled in or changed.
 *
 * A customer who surely has a number gets it, else the one their card carries
 * (`card`). A number typed before stays only with the customer it was typed
 * for: `before` is that customer, who may have had no name yet. It never goes
 * to the next one, and one that is only likely is never set, only offered
 * beside the field.
 *
 * @param {Customer} customer as it is now, still with the number from before
 * @param {Numbered[]} numbered newest first
 * @param {{ card?: string, before?: Customer }} [from]
 * @returns {string}
 */
export function numberForCustomer(customer, numbered, { card = '', before } = {}) {
	const known = knownNumber(customer, numbered);
	if (known?.sure) return known.number;
	if (customerNumber(card)) return customerNumber(card);
	const theirs = before && (!spelled(before.name) || sameCustomer(before, customer));
	return theirs && !numberTakenBy(customer, numbered) ? String(customer.number ?? '') : '';
}
