import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import de from '../i18n/de.json';
import en from '../i18n/en.json';
import { fixtures, FIXTURE_ISSUER } from '../../scripts/xrechnung-fixtures.js';
import { documentModel } from './document.js';
import { labelsFrom } from './labels.spec-helpers.js';
import { invoiceFileName, invoicePdfBytes, wrap } from './pdf.js';
import { LAYOUT, invoiceLanguage, layoutOf, localeOf } from './presentation.js';
import { cancellationFor, emptyDraft, emptyLine, issue } from './records.js';
import { defaultTemplate, parseTemplate, renderBlock } from './template.js';

const DE = labelsFrom(de);
const EN = labelsFrom(en);
const ISSUER = {
	...FIXTURE_ISSUER,
	web: 'www.example.com',
	register: { ...FIXTURE_ISSUER.register, managingDirector: 'Erika Mustermann' },
	bank: { ...FIXTURE_ISSUER.bank, bic: 'BEISDEXXXXX' }
};

/** @param {Record<string, any>} [values] */
function issued(values = {}) {
	return issue(
		{
			...emptyDraft({ issueDate: '2026-10-20' }),
			deliveryDate: '2026-10-15',
			customer: {
				...emptyDraft().customer,
				number: 'K-1001',
				name: 'Beispiel Kunde GmbH',
				address: 'Kundenweg 7\n54321 Beispielstadt'
			},
			lines: [emptyLine({ description: 'Hosting', quantity: 1, unitPrice: '10000', vatRate: 19 })],
			...values
		},
		{
			number: '2026-00000-030',
			issuer: ISSUER,
			issuedBy: 'did:key:z6MkExample',
			issuedAt: '2026-10-20T09:00:00.000Z'
		}
	);
}

describe('the language of an invoice', () => {
	it('follows the customer’s country unless one is chosen', () => {
		const draft = (/** @type {string} */ country, language = '') => ({
			...emptyDraft(),
			language,
			customer: { ...emptyDraft().customer, country }
		});
		expect(invoiceLanguage(draft(''))).toBe('de');
		expect(invoiceLanguage(draft('DE'))).toBe('de');
		expect(invoiceLanguage(draft('at'))).toBe('de');
		expect(invoiceLanguage(draft('CH'))).toBe('de');
		expect(invoiceLanguage(draft('FR'))).toBe('en');
		expect(invoiceLanguage(draft('US'))).toBe('en');
		expect(invoiceLanguage(draft('US', 'de'))).toBe('de');
		expect(invoiceLanguage(draft('DE', 'en'))).toBe('en');
		expect(localeOf('en')).toBe('en-GB');
		expect(localeOf('de')).toBe('de-DE');
	});

	it('is frozen when issued; an invoice issued before is German', () => {
		const invoice = issued({ customer: { ...issued().customer, country: 'US' } });
		expect(invoice.language).toBe('en');
		expect(invoice.layout).toBe(LAYOUT);
		// The customer moves: the invoice that went out stays as it was.
		expect(invoiceLanguage({ ...invoice, customer: { country: 'DE' } })).toBe('en');
		const { language, ...before } = invoice;
		expect(invoiceLanguage(before)).toBe('de');
	});

	it('a Storno speaks the language of the invoice it takes back', () => {
		const original = issued({ language: 'en' });
		expect(cancellationFor(original).language).toBe('en');
		const { language, ...before } = original;
		expect(cancellationFor({ ...before, customer: { country: 'US' } }).language).toBe('de');
	});

	it('writes labels, dates and the file name in English', () => {
		const invoice = issued({ language: 'en' });
		const model = documentModel(invoice, EN);
		expect(model.heading).toBe('Invoice No. 2026-00000-030');
		expect(model.meta[0]).toEqual(['Invoice date', '20 Oct 2026']);
		expect(invoiceFileName(invoice)).toBe('Invoice-2026-00000-030.pdf');
		expect(invoiceFileName(issued())).toBe('Rechnung-2026-00000-030.pdf');
	});
});

describe('the layout of an invoice', () => {
	it('a draft is drawn in the current layout, an issued invoice in its own', () => {
		expect(layoutOf(emptyDraft())).toBe(LAYOUT);
		expect(layoutOf({ ...emptyDraft(), layout: 1 })).toBe(LAYOUT);
		expect(layoutOf(issued())).toBe(2);
		const { layout, ...before } = issued();
		expect(layoutOf(before)).toBe(1);
		expect(layoutOf({ ...before, layout: 99 })).toBe(LAYOUT);
	});

	it('an invoice issued in layout 1 draws the same bytes as before layout 2', async () => {
		// SHA-256 of the PDFs main drew before layout 2 for these fixtures, issued
		// without `layout` and `language`: get-pdf's CID of an invoice that went
		// out must not change.
		const before = {
			'01-standard-19': '8a5609a6ae0b5cfd6882cd087a4d9d08d38501451ad788c235c5df95c99b6db1',
			'06-storno': '068ce1e8e805f3caeeb363e0b2bb6deb3803983fe73147e11bf0259d631ac661',
			'08-usd-vat-in-euro': 'ed44d112cc4e06690bb1f86e9709c8881eae57843ec0e2a34c48cd7e243f0d30',
			'13-already-paid': '5becf128470593b0e6820661339b6b53f4cef8029785944411f6cb602749fbca'
		};
		for (const { name, invoice } of fixtures().filter((f) => f.name in before)) {
			const { layout, language, ...legacy } = invoice;
			const bytes = await invoicePdfBytes(legacy, DE);
			expect(createHash('sha256').update(bytes).digest('hex'), name).toBe(
				before[/** @type {keyof typeof before} */ (name)]
			);
		}
	});

	it('an invoice issued in layout 2 draws the same bytes as before the classic layout', async () => {
		// SHA-256 of the PDFs main drew before layout 3 for these fixtures.
		const before = {
			'01-standard-19': '4ccbe97eb5365e9b4df03492f78a76b28b8abdd3f9bc7ad59389fe974b0a6648',
			'04-reverse-charge': '61918a5eee3f6a900c54cc26fe9510a1079e203743d5955f2abd10a005be178e',
			'06-storno': 'f251547e8408f1e2f323ebc5526fa717c378f769d469243b9efc97d4ba3609a8',
			'08-usd-vat-in-euro': 'f5a0c46da381a467557ad32704cd8d8fe722d4fb7696feeb68efd9daad327538',
			'13-already-paid': 'e7ea14fa2c401d70f7b6311cd26da8f05df9e64195d832058116d4fbc6026c66'
		};
		const cases = fixtures().filter((f) => f.name in before);
		expect(cases.length).toBe(Object.keys(before).length);
		for (const { name, invoice } of cases) {
			const bytes = await invoicePdfBytes(invoice, DE);
			expect(createHash('sha256').update(bytes).digest('hex'), name).toBe(
				before[/** @type {keyof typeof before} */ (name)]
			);
		}
	});

	it('layout 2: the dates and the contact beside the address, the delivery date among them', () => {
		const model = documentModel(issued(), DE);
		expect(model.layout).toBe(2);
		expect(model.heading).toBe('Rechnung Nr. 2026-00000-030');
		expect(model.meta).toEqual([
			['Rechnungsdatum', '20.10.2026'],
			['Leistungsdatum', '15.10.2026'],
			['Kundennr.', 'K-1001'],
			['Fälligkeitsdatum', '03.11.2026'],
			['Ansprechpartner', 'Erika Mustermann']
		]);
		expect(model.deliveryNote).toBe('');
	});

	it('layout 2: a slim header, the company once in the foot, in columns', () => {
		const model = documentModel(issued(), DE);
		expect(model.header.map((row) => row.value)).toEqual([
			'Wolkenfabrik Hosting GmbH',
			'Musterstraße 1',
			'12345 Musterstadt',
			'+49 30 1234567',
			'rechnung@example.com',
			'www.example.com'
		]);
		expect(model.footerColumns).toEqual([
			[
				{ label: '', value: 'Wolkenfabrik Hosting GmbH' },
				{ label: 'Geschäftsführer:', value: 'Erika Mustermann' }
			],
			[
				{ label: 'Registergericht:', value: 'Amtsgericht Musterstadt' },
				{ label: 'Registernummer:', value: 'HRB 12345' }
			],
			[
				{ label: 'USt.-IdNr.:', value: 'DE123456789' },
				{ label: 'Steuernr.:', value: '12/345/67890' }
			]
		]);
		// Nothing of the header, nor the account, is repeated in the foot.
		expect(JSON.stringify([model.footer, model.footerColumns])).not.toMatch(
			/Musterstraße|example\.com|IBAN/
		);
	});

	it('layout 2: the account where the payment sentence asks for the transfer', () => {
		const model = documentModel(issued(), DE);
		expect(model.payment).toMatch(/auf das folgende Konto .*Verwendungszweck an:$/);
		expect(model.account).toEqual([
			{ label: 'Kontoinhaber:', value: 'Wolkenfabrik Hosting GmbH' },
			{ label: 'IBAN:', value: 'DE79 0000 0000 1234 5678 90' },
			{ label: 'BIC:', value: 'BEISDEXXXXX' },
			{ label: 'Bank:', value: 'Beispielbank' }
		]);
		// Nothing to transfer, no account: paid already, or a Storno.
		expect(
			documentModel(issued({ paidOn: '2026-10-18', paidVia: 'Überweisung' }), DE).account
		).toEqual([]);
		const storno = issued({
			cancels: '2026-00000-001',
			lines: [emptyLine({ description: 'Hosting', quantity: -1, unitPrice: '10000', vatRate: 19 })]
		});
		expect(documentModel(storno, DE).account).toEqual([]);
	});

	it('layout 1 stays as it was', () => {
		const { layout, ...before } = issued();
		const model = documentModel(before, DE);
		expect(model.layout).toBe(1);
		expect(model.account).toEqual([]);
		expect(model.footerColumns).toEqual([]);
		expect(model.deliveryNote).toBe('Leistungsdatum 15.10.2026');
		expect(model.meta.map(([label]) => label)).not.toContain('Ansprechpartner');
	});

	it('draws one page for an invoice with the default letter', async () => {
		const { PDFDocument } = await import('pdf-lib');
		const invoice = issued({ template: defaultTemplate('de', { issuer: ISSUER }) });
		const pdf = await PDFDocument.load(await invoicePdfBytes(invoice, DE));
		expect(pdf.getPageCount()).toBe(1);
	});
});

describe('the default letter', () => {
	it('greets, says what follows and closes with the contact person', () => {
		const { blocks } = parseTemplate(defaultTemplate('de', { issuer: ISSUER }));
		expect(blocks.intro).toMatch(/^Sehr geehrte Damen und Herren,\n\nvielen Dank/);
		expect(blocks.closing).toMatch(/Mit freundlichen Grüßen\nErika Mustermann$/);
		const english = parseTemplate(defaultTemplate('en', { issuer: { name: 'Wolkenfabrik' } }));
		expect(english.blocks.intro).toMatch(/^Dear Sir or Madam,/);
		expect(english.blocks.closing).toMatch(/Kind regards\nWolkenfabrik$/);
	});

	it('a Storno says what it takes back', () => {
		const { blocks } = parseTemplate(
			defaultTemplate('de', { cancels: '2026-00000-001', issuer: ISSUER })
		);
		expect(blocks.intro).toMatch(/stornieren wir die Rechnung 2026-00000-001 in voller Höhe\.$/);
	});

	it('keeps its blank lines as paragraphs', () => {
		const { blocks } = parseTemplate(defaultTemplate('de', { issuer: ISSUER }));
		expect(renderBlock(blocks.intro).map((item) => item.gap ?? false)).toEqual([false, true]);
	});
});

describe('wrapping (layout 2)', () => {
	const font = { widthOfTextAtSize: (/** @type {string} */ text) => text.length };

	it('breaks a long URL where a URL can break, and drops no character', () => {
		const url = 'https://docs.example.com/wolkenfabrik/zugang?ref=rechnung-2026-00000-020';
		const lines = wrap(url, font, 10, 40, { urls: true });
		expect(lines.join('')).toBe(url);
		expect(lines.every((line) => line.length <= 40)).toBe(true);
		expect(lines[0]).toMatch(/[/.?&=_#-]$/);
		// Layout 1 broke anywhere.
		expect(wrap(url, font, 10, 40)[0]).toHaveLength(40);
	});
});
