// What the tool checks before anything leaves this computer. The rules of a
// proposal are the app's own (@le-space/invoice/proposal), so the app refuses
// nothing this let through. Two rules are the tool's, because its input is
// written by a language model:
//
// - A field nobody knows is refused, not dropped. The app ignores one, so a
//   misspelt "adress" would give a draft without an address and say nothing.
// - `reference` is required. The app makes one draft per reference, so an
//   agent that runs the same command twice gets the same draft back.

import { proposalProblems } from '@le-space/invoice/proposal';

/** @typedef {{ field: string, code: string }} Problem */

/** The arguments of `create-draft` (ucep-spec, extensions/invoice.md, 0.5.0). */
const SHAPE = {
	customer: { name: 1, address: 1, vatId: 1, number: 1, email: 1, country: 1 },
	lines: [
		{
			description: 1,
			quantity: 1,
			unitPrice: { value: 1, currency: 1 },
			vatRate: 1,
			crypto: {
				chain: 1,
				asset: 1,
				symbol: 1,
				quantity: 1,
				txRef: 1,
				valuation: { rate: 1, rateCurrency: 1, source: 1, at: 1 }
			}
		}
	],
	prices: 1,
	deliveryDate: 1,
	paid: { on: 1, via: 1, reference: 1 },
	notes: 1,
	reference: { system: 1, id: 1 }
};

/**
 * @param {any} value
 * @param {any} shape
 * @param {string} at
 * @returns {Problem[]}
 */
function unknownFields(value, shape, at = '') {
	if (Array.isArray(shape)) {
		if (!Array.isArray(value)) return [];
		return value.flatMap((item, i) => unknownFields(item, shape[0], `${at}[${i}]`));
	}
	if (shape === 1 || !value || typeof value !== 'object' || Array.isArray(value)) return [];
	return Object.entries(value).flatMap(([key, inner]) => {
		const field = at ? `${at}.${key}` : key;
		return Object.hasOwn(shape, key)
			? unknownFields(inner, shape[key], field)
			: [{ field, code: 'not a field of a proposal' }];
	});
}

/** Today where this computer is, YYYY-MM-DD. @param {Date} now */
export function localDay(now) {
	const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/**
 * Everything wrong with a proposal; none when the app will take it.
 *
 * @param {any} proposal
 * @param {{ now?: Date }} [context]
 * @returns {Problem[]}
 */
export function checkProposal(proposal, { now = new Date() } = {}) {
	if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
		return [{ field: '', code: 'not a JSON object' }];
	}
	const problems = [
		...unknownFields(proposal, SHAPE),
		...proposalProblems(proposal, { today: localDay(now) })
	];
	if (proposal.reference === undefined) {
		problems.push({
			field: 'reference',
			code: 'required: { "system", "id" }, an id of your own that stays the same when you try again'
		});
	}
	return problems;
}
