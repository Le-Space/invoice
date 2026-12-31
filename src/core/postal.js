/**
 * The street lines of an address block, for an e-invoice's XML.
 *
 * `@le-space/einvoice` takes the lines of the block that do not hold the post
 * code. An address typed in one line ("Musterstraße 1, 12345 Musterstadt")
 * is that line whole, so its street was in the PDF and missing from the XML,
 * and nothing said so. Here the line with the post code is read further: what
 * stands before the post code and the city is street, what stands after them
 * is too unless it is the country.
 */

import { postalFromAddress } from '@le-space/einvoice/rules';

/** What separates the parts of an address written in one line. */
const SEPARATOR = /\s*[,;·•|]\s*|\s+[-–—]\s+/;

/** The country before a post code, as in "D-12345". */
const COUNTRY_PREFIX = /(?:^|\s)[A-Z]{1,2}\s?-\s?$/;

/** @param {string} text a part of a line, without the separators around it */
const trimmed = (text) => text.replace(/^[\s,;·•|–—-]+|[\s,;·•|–—-]+$/g, '');

/** @param {string} text */
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Where `word` stands in `line` as a word of its own, or -1: "Berlin" is not
 * in "Berliner Straße". With `last`, the last place instead of the first.
 *
 * @param {string} line
 * @param {string} word
 * @param {{ last?: boolean }} [options]
 */
function placeOf(line, word, { last = false } = {}) {
	if (!word) return -1;
	const found = [
		...line.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escaped(word)}(?![\\p{L}\\p{N}])`, 'giu'))
	];
	return (last ? found.at(-1) : found[0])?.index ?? -1;
}

/** Whether this is only a country's name, which the XML has as its code. @param {string} text */
const isCountry = (text) => {
	const read = postalFromAddress(text);
	return Boolean(read.country) && read.lines.length === 0;
};

/**
 * @param {{ address?: unknown, postcode?: unknown, city?: unknown } | null | undefined} party
 * @returns {string[]}
 */
export function streetLines(party) {
	const postcode = String(party?.postcode ?? '').trim();
	const city = String(party?.city ?? '').trim();
	const { lines } = postalFromAddress(party?.address);
	return lines.flatMap((line) => {
		// The last one: a house number can have the digits of a post code.
		const at = placeOf(line, postcode, { last: true });
		// No post code in it (`postalFromAddress` has taken off a line of just
		// post code and city already, and a country's line below it).
		if (at < 0) return isCountry(line) ? [] : [line];
		const before = line.slice(0, at);
		const after = line.slice(at + postcode.length);
		const cityAfter = placeOf(after, city);
		if (cityAfter >= 0) {
			// "Musterstraße 1, 12345 Musterstadt, Deutschland"
			const rest = after.slice(cityAfter + city.length);
			return [
				trimmed(before.replace(COUNTRY_PREFIX, '')),
				// "Frankfurt am Main" for "Frankfurt" is still the city.
				...(/^\s*[,;·•|]/.test(rest) ? rest.split(SEPARATOR) : [])
			]
				.map(trimmed)
				.filter((part) => part && !isCountry(part));
		}
		// "100 Sample Street, Springfield, IL 62701"
		const cityBefore = placeOf(before, city, { last: true });
		return [trimmed(cityBefore >= 0 ? before.slice(0, cityBefore) : before)].filter(Boolean);
	});
}
