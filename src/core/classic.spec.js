// The classic layout (`CLASSIC` in presentation.js): what its document says,
// and that its PDF can be drawn, is the same bytes every time, and carries a
// ZUGFeRD's XML like the other layouts. All names are made up.
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import de from '../i18n/de.json';
import en from '../i18n/en.json';
import { FIXTURE_ISSUER } from '../../scripts/xrechnung-fixtures.js';
import { documentModel } from './document.js';
import { EN16931_GUIDELINE, readFacturXml } from './facturx.js';
import { labelsFrom } from './labels.spec-helpers.js';
import { invoicePdfBytes } from './pdf.js';
import { CLASSIC, LAYOUT, LAYOUTS, layoutChoice, layoutOf } from './presentation.js';
import { cancellationFor, draftProblems, emptyDraft, emptyLine, issue } from './records.js';

const DE = labelsFrom(de);
const EN = labelsFrom(en);
const ISSUER = {
	...FIXTURE_ISSUER,
	web: 'www.example.com',
	register: { ...FIXTURE_ISSUER.register, managingDirector: 'Erika Mustermann' },
	bank: { ...FIXTURE_ISSUER.bank, bic: 'BEISDEXXXXX' }
};

/** @param {Record<string, any>} [values] */
const draft = (values = {}) => ({
	...emptyDraft({ issueDate: '2026-12-30' }),
	deliveryFrom: '2026-12-28',
	deliveryDate: '2026-12-30',
	customer: {
		...emptyDraft().customer,
		number: '7',
		name: 'Beispiel Kunde GmbH',
		address: 'Kundenweg 7\n54321 Beispielstadt',
		postcode: '54321',
		city: 'Beispielstadt',
		country: 'DE'
	},
	lines: [
		emptyLine({
			description: 'Wartung',
			subtitle: 'Serverraum Musterstadt',
			details: ['Updates eingespielt'],
			quantity: 2.5,
			unit: 'Std.',
			unitPrice: '9000',
			vatRate: 19
		})
	],
	...values
});

/** @param {Record<string, any>} [values] @param {Record<string, any>} [options] */
const issued = (values = {}, options = {}) =>
	issue(draft(values), {
		number: '2026-006',
		issuer: ISSUER,
		issuedBy: 'did:key:z6MkExample',
		issuedAt: '2026-12-30T09:00:00.000Z',
		layout: CLASSIC,
		...options
	});

/** The words of a block, with plain spaces: an amount keeps its sign with a protected one. */
const words = (/** @type {any[]} */ blocks) =>
	blocks
		.map((block) => block.runs.map((/** @type {any} */ run) => run.text).join(''))
		.join('\n')
		.replace(/\u00a0/g, ' ');

describe('choosing the layout', () => {
	it('offers the classic one and the letter, and nothing older', () => {
		expect(LAYOUTS).toEqual([CLASSIC, LAYOUT]);
		expect(layoutChoice(CLASSIC)).toBe(CLASSIC);
		expect([1, 99, undefined, '3'].map(layoutChoice)).toEqual([LAYOUT, LAYOUT, LAYOUT, LAYOUT]);
	});

	it('is frozen with the invoice; a draft shows the one of the settings', () => {
		expect(issued().layout).toBe(CLASSIC);
		expect(layoutOf(issued())).toBe(CLASSIC);
		expect(layoutOf({ ...draft(), layout: CLASSIC })).toBe(CLASSIC);
		expect(layoutOf(draft())).toBe(LAYOUT);
		expect(issued({}, { layout: undefined }).layout).toBe(LAYOUT);
	});
});

describe('the classic layout', () => {
	it('says the number large, the days beside the address, and the period', () => {
		const model = documentModel(issued(), DE);
		expect([model.title, model.number]).toEqual(['Rechnung', '2026-006']);
		expect(model.meta).toEqual([
			['Rechnungsdatum', '30.12.2026'],
			['Fälligkeitsdatum', '13.01.2027'],
			['Leistungszeitraum', '28.12. bis 30.12.2026'],
			['Kundennr.', '7']
		]);
		expect(model.headerLines.length).toBeGreaterThan(2);
	});

	it('names one day when the work took one', () => {
		const meta = (/** @type {string} */ deliveryFrom) =>
			documentModel(issued({ deliveryFrom }), DE).meta[2];
		expect(meta('')).toEqual(['Leistungsdatum', '30.12.2026']);
		expect(meta('2026-12-30')).toEqual(['Leistungsdatum', '30.12.2026']);
		expect(draftProblems(draft({ deliveryFrom: '2026-12-31' }), {}).map((p) => p.code)).toContain(
			'invoice.problem.deliveryFrom'
		);
	});

	it('asks for the payment under the total, in the usual words or in one’s own', () => {
		const usual = words(documentModel(issued(), DE).paymentBlock);
		expect(usual).toContain('267,75 €');
		expect(usual).toContain('13.01.2027');
		expect(usual).toContain('2026-006');
		const own = issued({}, { template: '## Zahlung\n\nBitte {{betrag}} bis {{faellig}}. Danke!' });
		expect(words(documentModel(own, DE).paymentBlock)).toMatch(
			/^Bitte 267,75 € bis 13\.01\.2027\. Danke!/
		);
		// The letter has no such block.
		expect(documentModel({ ...own, layout: LAYOUT }, DE).paymentBlock).toEqual([]);
	});

	it('asks for nothing on a Storno, and says so when it is paid', () => {
		const storno = issue(
			{ ...cancellationFor(issued()), issueDate: '2026-12-31' },
			{
				number: '2026-007',
				issuer: ISSUER,
				issuedBy: 'did:key:z6MkExample',
				issuedAt: '2026-12-31T09:00:00.000Z',
				layout: CLASSIC
			}
		);
		const model = documentModel(storno, DE);
		expect(words(model.paymentBlock)).not.toMatch(/überweisen/);
		expect(model.giro).toBeNull();
		expect(model.meta.map(([label]) => label)).not.toContain('Fälligkeitsdatum');
		const paid = issued({ paidOn: '2026-12-29', paidVia: 'Überweisung' });
		expect(words(documentModel(paid, DE).paymentBlock)).toContain('29.12.2026');
	});

	it('speaks the customer’s language', () => {
		const customer = { ...draft().customer, country: 'FR', vatId: 'FR12345678901' };
		const model = documentModel(issued({ customer }), EN);
		expect(model.meta.map(([label]) => label)).toContain('Period of service');
	});
});

describe('its PDF', () => {
	it('is one page, and the same bytes every time', async () => {
		const bytes = await invoicePdfBytes(issued(), DE);
		expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
		expect(Buffer.from(await invoicePdfBytes(issued(), DE)).equals(Buffer.from(bytes))).toBe(true);
	});

	it('goes on with as many pages as the lines need', async () => {
		const lines = Array.from({ length: 40 }, () => draft().lines[0]);
		const pdf = await PDFDocument.load(await invoicePdfBytes(issued({ lines }), DE));
		expect(pdf.getPageCount()).toBeGreaterThan(2);
	});

	it('has the GiroCode and the link to pay in Bitcoin side by side, in a ZUGFeRD too', async () => {
		const invoice = {
			...issued({ customer: { ...draft().customer, eInvoice: 'zugferd' } }),
			paymentPage: { url: 'https://pay.example.org/zahlen/AAAA', token: 'AAAA', service: '' }
		};
		const model = documentModel(invoice, DE);
		expect(model.giro).not.toBeNull();
		expect(model.payPage?.url).toBe(invoice.paymentPage.url);
		const bytes = await invoicePdfBytes(invoice, DE);
		expect(await readFacturXml(bytes)).not.toBeNull();
		const pdf = await PDFDocument.load(bytes);
		expect(pdf.getPageCount()).toBe(1);
		// The link can be clicked, not only scanned.
		expect(pdf.getPage(0).node.Annots()?.size()).toBe(1);
	});

	it('carries the XML of a ZUGFeRD, without a buyer reference or an e-mail address', async () => {
		const customer = { ...draft().customer, eInvoice: 'zugferd' };
		expect(draftProblems(draft({ customer }), { issuer: ISSUER })).toEqual([]);
		const xml = String(await readFacturXml(await invoicePdfBytes(issued({ customer }), DE)));
		expect(xml).toContain(EN16931_GUIDELINE);
		// The last day is the delivery date; the whole period is in the note.
		expect(xml).toContain('>20261230<');
		expect(xml).toContain('Leistungszeitraum: 28.12.2026 bis 30.12.2026');
	});
});
