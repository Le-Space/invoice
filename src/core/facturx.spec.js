import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { fixtureLabels, fixtures } from '../../scripts/zugferd-fixtures.js';
import { documentModel } from './document.js';
import {
	EN16931_GUIDELINE,
	FACTURX_FILE_NAME,
	facturxProfile,
	facturxXml,
	facturxXmp,
	hasZugferd,
	readFacturXml
} from './facturx.js';
import { invoicePdfBytes } from './pdf.js';
import { cancellationFor, emptyDraft } from './records.js';
import { XRECHNUNG_GUIDELINE, hasXRechnung } from './xrechnung.js';

const labels = await fixtureLabels();
const byName = Object.fromEntries(fixtures().map(({ name, invoice }) => [name, invoice]));

/** The text of every element with this name, in order. @param {string} xml @param {string} name */
function texts(xml, name) {
	return [...xml.matchAll(new RegExp(`<${name}(?: [^>]*)?>([^<]*)</${name}>`, 'g'))].map(
		(m) => m[1]
	);
}

/** An amount as CII writes it, in cents, without its sign. @param {string} text */
const xmlCents = (text) => BigInt(text.replace(/[-.]/g, ''));

/** An amount as the PDF prints it ("1.234,50 €"), in cents, without its sign. @param {string} text */
const printedCents = (text) => BigInt(text.replace(/\D/g, ''));

describe('a ZUGFeRD / Factur-X PDF', () => {
	it('embeds the XML, and it reads back with the totals the PDF prints', async () => {
		for (const { name, invoice } of fixtures()) {
			const xml = await readFacturXml(await invoicePdfBytes(invoice, labels));
			expect(xml, name).toBe(facturxXml(invoice));
			const model = documentModel(invoice, labels);
			// The classic layout names the currency with the total: "Gesamt EUR".
			const printed = (/** @type {string} */ label) => {
				const row = model.totals.find((r) => r.label === label || r.label === `${label} EUR`);
				if (!row) throw new Error(`${name}: no "${label}" among the totals`);
				return printedCents(row.value);
			};
			expect(
				{
					net: xmlCents(texts(xml ?? '', 'ram:TaxBasisTotalAmount')[0]),
					gross: xmlCents(texts(xml ?? '', 'ram:GrandTotalAmount')[0]),
					due: xmlCents(texts(xml ?? '', 'ram:DuePayableAmount')[0])
				},
				name
			).toEqual({
				net: printed(labels.subtotal),
				gross: printed(labels.totalCurrency),
				due: printed(labels.amountDue)
			});
		}
	});

	it('declares EN 16931, and XRECHNUNG for a public body with its Leitweg-ID', () => {
		expect(facturxProfile(byName['01-standard-19'])).toBe('EN 16931');
		expect(facturxProfile(byName['04-reverse-charge'])).toBe('EN 16931');
		expect(facturxProfile(byName['07-public-body-leitweg-id'])).toBe('XRECHNUNG');
		expect(texts(facturxXml(byName['01-standard-19']), 'ram:ID')).toContain(EN16931_GUIDELINE);
		expect(texts(facturxXml(byName['07-public-body-leitweg-id']), 'ram:ID')).toContain(
			XRECHNUNG_GUIDELINE
		);
	});

	it('is a PDF/A-3b: XMP, output intent, file identifier and the associated file', async () => {
		const invoice = byName['04-reverse-charge'];
		const pdf = await PDFDocument.load(await invoicePdfBytes(invoice, labels), {
			updateMetadata: false
		});
		const catalog = pdf.catalog;

		const metadata = catalog.lookup(PDFName.of('Metadata'));
		expect(metadata).toBeInstanceOf(PDFRawStream);
		// Unfiltered, as PDF/A wants the XMP.
		expect(/** @type {any} */ (metadata).dict.get(PDFName.of('Filter'))).toBeUndefined();
		const xmp = new TextDecoder().decode(/** @type {any} */ (metadata).contents);
		expect(xmp).toContain('<pdfaid:part>3</pdfaid:part>');
		expect(xmp).toContain('<pdfaid:conformance>B</pdfaid:conformance>');
		expect(xmp).toContain('<fx:DocumentFileName>factur-x.xml</fx:DocumentFileName>');
		expect(xmp).toContain('<fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>');
		expect(xmp).toContain('<xmp:CreateDate>2026-10-20T09:00:00Z</xmp:CreateDate>');

		const intents = catalog.lookup(PDFName.of('OutputIntents'));
		expect(intents).toBeInstanceOf(PDFArray);
		const intent = /** @type {PDFDict} */ (/** @type {PDFArray} */ (intents).lookup(0));
		expect(intent.get(PDFName.of('S'))).toBe(PDFName.of('GTS_PDFA1'));
		const profile = /** @type {PDFRawStream} */ (intent.lookup(PDFName.of('DestOutputProfile')));
		const icc = decodePDFRawStream(profile).decode();
		expect(new TextDecoder().decode(icc.slice(36, 40))).toBe('acsp');

		const af = /** @type {PDFArray} */ (catalog.lookup(PDFName.of('AF')));
		const spec = /** @type {PDFDict} */ (af.lookup(0));
		expect(spec.get(PDFName.of('AFRelationship'))).toBe(PDFName.of('Alternative'));
		const file = /** @type {PDFRawStream} */ (
			/** @type {PDFDict} */ (spec.lookup(PDFName.of('EF'))).lookup(PDFName.of('F'))
		);
		expect(file.dict.get(PDFName.of('Subtype'))).toBe(PDFName.of('text/xml'));
		const names = /** @type {PDFDict} */ (catalog.lookup(PDFName.of('Names')));
		expect(String(names)).toContain(FACTURX_FILE_NAME);

		const id = pdf.context.trailerInfo.ID;
		expect(id).toBeInstanceOf(PDFArray);
		expect(/** @type {PDFArray} */ (id).size()).toBe(2);
	});

	it('is the same bytes every time it is drawn', async () => {
		const invoice = byName['06-storno'];
		expect(await invoicePdfBytes(invoice, labels)).toEqual(await invoicePdfBytes(invoice, labels));
	});

	it('escapes the title in the XMP', () => {
		const xmp = facturxXmp({ title: 'A & <B>', date: new Date(0), profile: 'EN 16931' });
		expect(xmp).toContain('A &amp; &lt;B&gt;');
	});

	it('is not what a plain PDF invoice or a draft gets', async () => {
		const plain = {
			...byName['01-standard-19'],
			customer: { ...byName['01-standard-19'].customer, eInvoice: 'pdf' }
		};
		expect(await readFacturXml(await invoicePdfBytes(plain, labels))).toBeNull();
		const draft = {
			...emptyDraft({ issueDate: '2026-10-20' }),
			customer: { ...byName['01-standard-19'].customer }
		};
		expect(await readFacturXml(await invoicePdfBytes(draft, labels))).toBeNull();
	});

	it('is told apart from an XRechnung, and a Storno keeps it', () => {
		const invoice = byName['01-standard-19'];
		expect(hasZugferd(invoice)).toBe(true);
		// The XML is inside the PDF, not a file beside it.
		expect(hasXRechnung(invoice)).toBe(false);
		expect(cancellationFor(invoice).customer.eInvoice).toBe('zugferd');
	});
});
