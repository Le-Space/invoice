import { describe, expect, it } from 'vitest';
import { fixtures, FIXTURE_ISSUER } from '../../scripts/xrechnung-fixtures.js';
import de from '../i18n/de.json';
import en from '../i18n/en.json';
import { documentModel } from './document.js';
import { documentLabels } from './labels.js';
import { computeTotals } from './money.js';
import { draftProblems, emptyDraft, emptyLine, issue } from './records.js';
import {
	NOTE_KEYS,
	TAX_MODES,
	exemptionFor,
	inEu,
	requiredNoteCode,
	taxModeProblems,
	vatCategoryFor
} from './tax-modes.js';
import { xrechnungXml } from './xrechnung.js';
import { xrechnungProblems } from './xrechnung-rules.js';

const ISSUER = {
	name: 'Wolkenfabrik Hosting GmbH',
	address: 'Musterstraße 1\n12345 Musterstadt',
	country: 'DE',
	vatId: 'DE123456789'
};

const codes = (/** @type {{ code: string }[]} */ problems) => problems.map((p) => p.code);

/** @param {Record<string, any>} changes */
function draft(changes = {}) {
	const { customer, ...rest } = changes;
	return {
		...emptyDraft(),
		customer: {
			...emptyDraft().customer,
			name: 'Beispiel Kunde GmbH',
			address: 'Kundenweg 7\n54321 Beispielstadt',
			...customer
		},
		lines: [emptyLine({ description: 'Beratung', quantity: 1, unitPrice: '10000', vatRate: 19 })],
		...rest
	};
}

/** @param {string} key @param {any} catalogue */
const lookup = (key, catalogue) => key.split('.').reduce((node, part) => node?.[part], catalogue);

const byName = Object.fromEntries(fixtures().map(({ name, invoice }) => [name, invoice]));

describe('the tax modes', () => {
	it('each has its VAT category', () => {
		expect(TAX_MODES.map((mode) => vatCategoryFor(19, mode))).toEqual([
			'S',
			'E',
			'AE',
			'O',
			'K',
			'G',
			'E'
		]);
		expect(vatCategoryFor(0, 'standard')).toBe('Z');
	});

	it('charge no VAT outside standard taxation: one group at 0', () => {
		for (const mode of TAX_MODES.filter((m) => m !== 'standard')) {
			const totals = computeTotals(
				[{ quantity: 2, unitPrice: '10000', vatRate: 19 }],
				/** @type {any} */ (mode)
			);
			expect(totals.tax, mode).toBe('0');
			expect(totals.gross, mode).toBe('20000');
			expect(totals.vatBreakdown, mode).toEqual([
				{ category: vatCategoryFor(0, mode), rate: 0, taxable: '20000', tax: '0' }
			]);
		}
	});

	it('every mode but standard carries a note, in both catalogues', () => {
		for (const mode of TAX_MODES) {
			const code = requiredNoteCode(mode);
			expect(Boolean(code), mode).toBe(mode !== 'standard');
		}
		for (const key of NOTE_KEYS) {
			expect(typeof lookup(key, de), key).toBe('string');
			expect(typeof lookup(key, en), key).toBe('string');
		}
	});

	it('every mode has a name in both catalogues', () => {
		const camel = (/** @type {string} */ mode) =>
			mode.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
		for (const mode of TAX_MODES) {
			expect(typeof lookup(`invoice.taxMode.${camel(mode)}`, de), mode).toBe('string');
			expect(typeof lookup(`invoice.taxMode.${camel(mode)}`, en), mode).toBe('string');
		}
	});

	it('knows the EU, with Northern Ireland only for goods', () => {
		expect(inEu('AT', 'services')).toBe(true);
		expect(inEu('el', 'goods')).toBe(true);
		expect(inEu('CH', 'goods')).toBe(false);
		expect(inEu('XI', 'goods')).toBe(true);
		expect(inEu('XI', 'services')).toBe(false);
	});
});

describe('what a tax mode needs before issuing', () => {
	it('not taxable here: a customer outside the EU', () => {
		expect(codes(taxModeProblems(draft({ taxMode: 'not-taxable' }), { issuer: ISSUER }))).toEqual([
			'invoice.problem.customerCountryOutsideEu'
		]);
		expect(
			taxModeProblems(draft({ taxMode: 'not-taxable', customer: { country: 'FR' } }), {
				issuer: ISSUER
			})
		).toHaveLength(1);
		expect(
			taxModeProblems(draft({ taxMode: 'not-taxable', customer: { country: 'CH' } }), {
				issuer: ISSUER
			})
		).toEqual([]);
	});

	it('an export: a customer outside the EU, and not Northern Ireland', () => {
		expect(
			taxModeProblems(draft({ taxMode: 'export', customer: { country: 'XI' } }), {
				issuer: ISSUER
			})
		).toHaveLength(1);
		expect(
			taxModeProblems(draft({ taxMode: 'export', customer: { country: 'US' } }), {
				issuer: ISSUER
			})
		).toEqual([]);
	});

	it('an intra-Community supply: both VAT ids, another member state', () => {
		expect(
			codes(
				taxModeProblems(draft({ taxMode: 'intra-eu-supply', customer: { country: 'DE' } }), {
					issuer: { ...ISSUER, vatId: '' }
				})
			)
		).toEqual([
			'invoice.problem.customerVatIdSupply',
			'invoice.problem.issuerVatIdSupply',
			'invoice.problem.customerCountryEu'
		]);
		expect(
			taxModeProblems(
				draft({
					taxMode: 'intra-eu-supply',
					customer: { country: 'AT', vatId: 'ATU12345678' }
				}),
				{ issuer: ISSUER }
			)
		).toEqual([]);
	});

	it('an exemption: the provision it is exempt under', () => {
		expect(codes(taxModeProblems(draft({ taxMode: 'exempt' }), { issuer: ISSUER }))).toEqual([
			'invoice.problem.taxExemption'
		]);
		expect(
			taxModeProblems(draft({ taxMode: 'exempt', taxExemption: '§ 4 Nr. 21 UStG' }), {
				issuer: ISSUER
			})
		).toEqual([]);
	});

	it('is part of draftProblems', () => {
		expect(codes(draftProblems(draft({ taxMode: 'exempt' }), { issuer: ISSUER }))).toContain(
			'invoice.problem.taxExemption'
		);
	});

	it('as an XRechnung: an export names the seller’s VAT id, a supply not taxable here the register', () => {
		const noVatId = { ...FIXTURE_ISSUER, vatId: '' };
		expect(codes(xrechnungProblems({ ...byName['11-export'], issuer: noVatId }))).toContain(
			'invoice.problem.xr.issuerVatId'
		);
		const noRegister = { ...FIXTURE_ISSUER, register: { court: '', number: '' } };
		expect(codes(xrechnungProblems({ ...byName['09-not-taxable'], issuer: noRegister }))).toContain(
			'invoice.problem.xr.issuerRegister'
		);
	});
});

describe('the XML of each mode', () => {
	it('not taxable here: category O, no VAT id on either side, no rate on the line', () => {
		const xml = xrechnungXml(byName['09-not-taxable']);
		expect(xml).not.toContain('schemeID="VA"');
		expect(xml).toContain('<ram:ExemptionReasonCode>VATEX-EU-O</ram:ExemptionReasonCode>');
		const line = xml.slice(
			xml.indexOf('<ram:SpecifiedLineTradeSettlement>'),
			xml.indexOf('</ram:SpecifiedLineTradeSettlement>')
		);
		expect(line).toContain('<ram:CategoryCode>O</ram:CategoryCode>');
		expect(line).not.toContain('RateApplicablePercent');
	});

	it('an intra-Community supply: category K and the country it went to', () => {
		const xml = xrechnungXml(byName['10-intra-eu-supply']);
		expect(xml).toContain('<ram:ExemptionReasonCode>VATEX-EU-IC</ram:ExemptionReasonCode>');
		expect(xml).toMatch(/<ram:ShipToTradeParty>.*<ram:CountryID>AT<\/ram:CountryID>/s);
	});

	it('an export: category G', () => {
		expect(xrechnungXml(byName['11-export'])).toContain(
			'<ram:ExemptionReasonCode>VATEX-EU-G</ram:ExemptionReasonCode>'
		);
	});

	it('an exemption under §4: category E with the provision as its reason', () => {
		const xml = xrechnungXml(byName['12-exempt-section-4']);
		expect(xml).toContain('<ram:CategoryCode>E</ram:CategoryCode>');
		expect(xml).toContain('Steuerfrei nach § 4 Nr. 21 UStG.');
		expect(exemptionFor({ taxMode: 'standard' })).toBeNull();
	});
});

describe('the printed note', () => {
	it('names the provision of an exemption, in the invoice’s language', () => {
		const invoice = issue(
			draft({ taxMode: 'exempt', taxExemption: '§ 4 Nr. 21 UStG', issueDate: '2026-10-20' }),
			{
				number: 'RE-2026-0001',
				issuer: ISSUER,
				issuedBy: 'did:key:z6MkExample',
				issuedAt: '2026-10-20T09:00:00.000Z'
			}
		);
		const translate = (/** @type {any} */ catalogue) => (/** @type {string} */ key) =>
			String(lookup(key, catalogue) ?? key);
		expect(documentModel(invoice, documentLabels(translate(de)), { locale: 'de-DE' }).note).toBe(
			'Steuerfreie Leistung nach § 4 Nr. 21 UStG.'
		);
		expect(documentModel(invoice, documentLabels(translate(en)), { locale: 'en-GB' }).note).toBe(
			'Tax-exempt supply under § 4 Nr. 21 UStG.'
		);
	});
});
