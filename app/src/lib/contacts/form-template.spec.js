// This app's billing template against the rules an address book checks it by
// (extensions/contacts.md, "Form templates"): the rules first against the
// spec's own test vectors, so they are as strict as the spec, then the
// template, its CID and the keys of its extra fields.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import billingTemplateText from './billing-template.json?raw';
import { EXTRA_KEYS } from './cards.js';
import { BILLING_TEMPLATE_CID } from './form-link.js';
import {
	MAX_TEMPLATE_BYTES,
	TemplateRefused,
	checkTemplate,
	checkTemplateCid,
	readTemplate,
	readTemplateFile,
	templateCidOf
} from './form-template.spec-helpers.js';

/** Le-Space/ucep-spec, test-vectors/form-templates-v1.json at 4bbe44a, byte for byte. */
const vectors = JSON.parse(
	readFileSync(new URL('./form-templates-v1.json', import.meta.url), 'utf8')
);
const file = new Uint8Array(readFileSync(new URL('./billing-template.json', import.meta.url)));

/** @param {() => unknown} run */
function refusal(run) {
	try {
		run();
	} catch (error) {
		if (error instanceof TemplateRefused) return { rule: error.rule, at: error.at };
		throw error;
	}
	return null;
}

/** @param {() => Promise<unknown>} run */
async function refusalOf(run) {
	try {
		await run();
	} catch (error) {
		if (error instanceof TemplateRefused) return { rule: error.rule, at: error.at };
		throw error;
	}
	return null;
}

/** @param {any} vector @returns {Uint8Array} */
function bytesOf(vector) {
	if (vector.bytesBase64) return new Uint8Array(Buffer.from(vector.bytesBase64, 'base64'));
	const from = bytesOf(vectors.files.find((/** @type {any} */ f) => f.name === vector.bytesFrom));
	const padded = new Uint8Array(Number(vector.padWithSpacesTo)).fill(0x20);
	padded.set(from);
	return padded;
}

describe('the rules, against the spec’s test vectors', () => {
	for (const vector of /** @type {any[]} */ (vectors.templates)) {
		it(`template ${vector.name}`, () => {
			const refused = refusal(() => checkTemplate(vector.template));
			if (vector.expected === 'valid') {
				expect(refused).toBeNull();
				if (vector.font) expect(checkTemplate(vector.template).font).toBe(vector.font);
			} else {
				expect(refused).toEqual({ rule: vector.rule, at: vector.at });
			}
		});
	}

	for (const vector of /** @type {any[]} */ (vectors.files)) {
		it(`file ${vector.name}`, () => {
			const bytes = bytesOf(vector);
			expect(bytes.length).toBe(Number(vector.size));
			const refused = refusal(() => checkTemplate(readTemplateFile(bytes)));
			if (vector.expected === 'valid') expect(refused).toBeNull();
			else expect(refused?.rule).toBe(vector.rule);
		});
	}

	for (const vector of /** @type {any[]} */ (vectors.cids)) {
		it(`CID ${vector.name}`, async () => {
			const block = bytesOf(vectors.files.find((/** @type {any} */ f) => f.name === vector.block));
			const refused = await refusalOf(() => checkTemplateCid(vector.cid, block));
			if (vector.expected === 'accepted') expect(refused).toBeNull();
			// deContact, and this port, read a CIDv0 (Qm…) as not base32 before they look at
			// its version: refused all the same, under another rule than the vector names
			else if (vector.name === 'cidv0') expect(refused?.rule).toBe('cid-not-base32');
			else expect(refused?.rule).toBe(vector.rule);
		});
	}
});

describe('the billing template', () => {
	it('keeps every rule an address book checks', async () => {
		expect(file.length).toBeLessThanOrEqual(MAX_TEMPLATE_BYTES);
		await expect(readTemplate(BILLING_TEMPLATE_CID, file)).resolves.toMatchObject({
			font: null
		});
	});

	it('is named by the CID an address book makes when its person adds the file', async () => {
		expect(await templateCidOf(file)).toBe(BILLING_TEMPLATE_CID);
		expect(BILLING_TEMPLATE_CID).toMatch(/^bagaaiera[a-z2-7]+$/);
		// what the app offers for download is the file, byte for byte
		expect(new TextEncoder().encode(billingTemplateText)).toEqual(file);
	});

	it('asks for what an invoice needs, under the keys the search fills in', () => {
		const { template } = checkTemplate(JSON.parse(billingTemplateText));
		expect(template.lang).toBe('de');
		const required = template.fields
			.filter((/** @type {any} */ f) => f.required)
			.map((/** @type {any} */ f) => f.field);
		expect(required).toEqual(['name', 'street', 'postalCode', 'city', 'country', 'email']);
		expect(template.extras.map((/** @type {any} */ x) => x.key)).toEqual([
			EXTRA_KEYS.vatId,
			EXTRA_KEYS.buyerReference
		]);
		const vatId = new RegExp(`^(?:${template.extras[0].pattern})$`, 'v');
		expect(vatId.test('DE000000000')).toBe(true);
		expect(vatId.test('ATU00000000')).toBe(true);
		expect(vatId.test('DE 000 000 000')).toBe(false);
		expect(vatId.test('de000000000')).toBe(false);
		// no personal data, no look of its own: the address book's
		expect(template).not.toHaveProperty('look');
	});
});
