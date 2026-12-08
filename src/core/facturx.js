/**
 * The invoice PDF as ZUGFeRD / Factur-X: a PDF/A-3b with the CII XML embedded
 * as `factur-x.xml`.
 *
 * A recipient's bookkeeping reads the XML and a person reads the page, and
 * both are one file. The XML is the one `xrechnungXml` writes, from the same
 * record and the same `computeTotals`, so the page and the data cannot say two
 * different amounts. Only the guideline (BT-24) differs: EN 16931 for a
 * business, XRechnung for a public body, which is recognised by its Leitweg-ID
 * as the buyer reference.
 *
 * What PDF/A-3b asks of the file, and where it is done:
 *
 * - every font embedded — `pdf.js` refuses the Helvetica fallback for this;
 * - an output intent with an ICC profile for the colours (DeviceRGB): sRGB,
 *   from `srgb-icc.js`;
 * - XMP metadata that names the PDF/A part and conformance, carries the
 *   Factur-X extension schema with its description, and repeats the title,
 *   producer, creator and dates of the document information dictionary;
 * - a file identifier in the trailer — derived from the XML, so the same
 *   invoice is the same bytes every time it is drawn;
 * - the embedded file as an associated file: a file specification with
 *   `/AFRelationship /Alternative`, its MIME type as the stream's subtype, and
 *   `/AF` on the catalogue beside the EmbeddedFiles name tree;
 * - no encryption, which pdf-lib does not do anyway.
 *
 * veraPDF checks the result against PDF/A-3B in CI, and KoSIT the XML read
 * back out of it (`scripts/zugferd.sh`).
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { upgradeInvoice } from './records.js';
import { SRGB_ICC } from './srgb-icc.js';
import { wantsZugferd, xrechnungProblems } from './xrechnung-rules.js';
import { XRECHNUNG_GUIDELINE, xrechnungXml } from './xrechnung.js';

/** The name the Factur-X standard gives the embedded XML. */
export const FACTURX_FILE_NAME = 'factur-x.xml';

/** BT-24 of the EN 16931 profile. */
export const EN16931_GUIDELINE = 'urn:cen.eu:en16931:2017';

/** The namespace of the Factur-X XMP extension schema, version 1.0. */
const FX = 'urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#';

/** The producer and creator a Factur-X of this app names, in Info and XMP alike. */
export const FACTURX_PRODUCER = 'Le-Space invoice';

/**
 * A Leitweg-ID, the buyer reference of a German public body: a coarse
 * address of two to twelve digits, an optional fine address, and two check
 * digits — `04011000-12345-03`.
 */
const LEITWEG_ID = /^\d{2,12}(-[0-9A-Za-z]{1,30})?-\d{2}$/;

/**
 * The Factur-X profile of this invoice: XRECHNUNG for a public body, which is
 * addressed by its Leitweg-ID, EN 16931 for everybody else.
 *
 * @param {any} invoice
 * @returns {'EN 16931' | 'XRECHNUNG'}
 */
export function facturxProfile(invoice) {
	return LEITWEG_ID.test(String(invoice?.customer?.buyerReference ?? '').trim())
		? 'XRECHNUNG'
		: 'EN 16931';
}

/**
 * Whether this record's PDF is a Factur-X: an issued invoice whose customer
 * gets ZUGFeRD, with nothing the check refuses.
 *
 * @param {any} record
 */
export function hasZugferd(record) {
	const invoice = upgradeInvoice(record);
	return (
		invoice?.state === 'issued' &&
		Boolean(invoice.number) &&
		wantsZugferd(invoice) &&
		xrechnungProblems(invoice).length === 0
	);
}

/**
 * The CII XML a Factur-X of this record embeds: the XRechnung, declaring the
 * guideline of its profile.
 *
 * @param {any} record an issued invoice
 */
export function facturxXml(record) {
	const guideline =
		facturxProfile(record) === 'XRECHNUNG' ? XRECHNUNG_GUIDELINE : EN16931_GUIDELINE;
	return xrechnungXml(record, { guideline });
}

/** @param {unknown} value */
function escapeXml(value) {
	return String(value ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

/** An instant as XMP writes it: ISO 8601 to the second, in UTC. @param {Date} date */
function xmpDate(date) {
	return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * The XMP packet: PDF/A identification, the document's title, producer,
 * creator and dates, the Factur-X properties and the extension schema that
 * declares them (PDF/A allows no property it is not told about).
 *
 * @param {{ title: string, date: Date, profile: string }} options
 */
export function facturxXmp({ title, date, profile }) {
	const property = (
		/** @type {string} */ name,
		/** @type {string} */ description
	) => `            <rdf:li rdf:parseType="Resource">
              <pdfaProperty:name>${name}</pdfaProperty:name>
              <pdfaProperty:valueType>Text</pdfaProperty:valueType>
              <pdfaProperty:category>external</pdfaProperty:category>
              <pdfaProperty:description>${description}</pdfaProperty:description>
            </rdf:li>`;
	return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
      <pdfaid:part>3</pdfaid:part>
      <pdfaid:conformance>B</pdfaid:conformance>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:format>application/pdf</dc:format>
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(title)}</rdf:li></rdf:Alt></dc:title>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
      <pdf:Producer>${FACTURX_PRODUCER}</pdf:Producer>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
      <xmp:CreatorTool>${FACTURX_PRODUCER}</xmp:CreatorTool>
      <xmp:CreateDate>${xmpDate(date)}</xmp:CreateDate>
      <xmp:ModifyDate>${xmpDate(date)}</xmp:ModifyDate>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
      <pdfaExtension:schemas>
        <rdf:Bag>
          <rdf:li rdf:parseType="Resource">
            <pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>
            <pdfaSchema:namespaceURI>${FX}</pdfaSchema:namespaceURI>
            <pdfaSchema:prefix>fx</pdfaSchema:prefix>
            <pdfaSchema:property>
              <rdf:Seq>
${property('DocumentFileName', 'The name of the embedded XML document')}
${property('DocumentType', 'The type of the hybrid document in capital letters, e.g. INVOICE or ORDER')}
${property('Version', 'The actual version of the standard applying to the embedded XML document')}
${property('ConformanceLevel', 'The conformance level of the embedded XML document')}
              </rdf:Seq>
            </pdfaSchema:property>
          </rdf:li>
        </rdf:Bag>
      </pdfaExtension:schemas>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:fx="${FX}">
      <fx:DocumentType>INVOICE</fx:DocumentType>
      <fx:DocumentFileName>${FACTURX_FILE_NAME}</fx:DocumentFileName>
      <fx:Version>1.0</fx:Version>
      <fx:ConformanceLevel>${profile}</fx:ConformanceLevel>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

/** @param {string} value */
function fromBase64(value) {
	const binary = atob(value);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

/** @param {Uint8Array} bytes */
function hex(bytes) {
	return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Turns a drawn invoice into a Factur-X: XMP, output intent, file identifier
 * and the embedded XML. Call it last, before `save`, on a document whose
 * fonts are all embedded.
 *
 * @param {any} pdf the pdf-lib document
 * @param {typeof import('pdf-lib')} lib
 * @param {{ xml: string, profile: string, title: string, date: Date }} options
 */
export function makeFacturX(pdf, lib, { xml, profile, title, date }) {
	const { PDFName, PDFString, PDFHexString } = lib;
	const context = pdf.context;
	const catalog = pdf.catalog;

	// Info and XMP say the same.
	pdf.setTitle(title);
	pdf.setProducer(FACTURX_PRODUCER);
	pdf.setCreator(FACTURX_PRODUCER);
	pdf.setCreationDate(date);
	pdf.setModificationDate(date);

	// XMP, unfiltered as PDF/A wants it.
	const xmp = context.stream(new TextEncoder().encode(facturxXmp({ title, date, profile })), {
		Type: 'Metadata',
		Subtype: 'XML'
	});
	catalog.set(PDFName.of('Metadata'), context.register(xmp));

	// The output intent: every colour on the page is DeviceRGB, read as sRGB.
	const icc = context.flateStream(fromBase64(SRGB_ICC), { N: 3 });
	const intent = context.obj({
		Type: 'OutputIntent',
		S: 'GTS_PDFA1',
		OutputConditionIdentifier: PDFString.of('sRGB IEC61966-2.1'),
		Info: PDFString.of('sRGB IEC61966-2.1'),
		RegistryName: PDFString.of('http://www.color.org'),
		DestOutputProfile: context.register(icc)
	});
	catalog.set(PDFName.of('OutputIntents'), context.obj([context.register(intent)]));

	// The XML as an associated file.
	const xmlBytes = new TextEncoder().encode(xml);
	const stamp = PDFString.fromDate(date);
	const file = context.flateStream(xmlBytes, {
		Type: 'EmbeddedFile',
		Subtype: 'text/xml',
		Params: { Size: xmlBytes.byteLength, CreationDate: stamp, ModDate: stamp }
	});
	const fileRef = context.register(file);
	const spec = context.register(
		context.obj({
			Type: 'Filespec',
			F: PDFString.of(FACTURX_FILE_NAME),
			UF: PDFHexString.fromText(FACTURX_FILE_NAME),
			EF: { F: fileRef, UF: fileRef },
			Desc: PDFString.of('Factur-X / ZUGFeRD invoice data'),
			AFRelationship: 'Alternative'
		})
	);
	catalog.set(
		PDFName.of('Names'),
		context.obj({ EmbeddedFiles: { Names: [PDFString.of(FACTURX_FILE_NAME), spec] } })
	);
	catalog.set(PDFName.of('AF'), context.obj([spec]));

	// The file identifier: the same invoice, the same identifier.
	const id = PDFHexString.of(hex(sha256(xmlBytes).slice(0, 16)));
	context.trailerInfo.ID = context.obj([id, id]);
}

/**
 * The embedded `factur-x.xml` of a Factur-X, read back with pdf-lib — for the
 * specs and for the CI script that hands it to KoSIT.
 *
 * @param {Uint8Array} bytes
 * @returns {Promise<string | null>}
 */
export async function readFacturXml(bytes) {
	const { PDFDocument, PDFName, PDFArray, PDFDict, PDFRawStream, decodePDFRawStream } =
		await import('pdf-lib');
	const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
	const af = pdf.catalog.lookup(PDFName.of('AF'));
	if (!(af instanceof PDFArray)) return null;
	for (let index = 0; index < af.size(); index += 1) {
		const spec = af.lookup(index);
		if (!(spec instanceof PDFDict)) continue;
		const name = /** @type {any} */ (spec.lookup(PDFName.of('UF')) ?? spec.lookup(PDFName.of('F')));
		if (name?.decodeText?.() !== FACTURX_FILE_NAME) continue;
		const ef = spec.lookup(PDFName.of('EF'));
		const stream = ef instanceof PDFDict ? ef.lookup(PDFName.of('F')) : null;
		if (!(stream instanceof PDFRawStream)) return null;
		return new TextDecoder().decode(decodePDFRawStream(stream).decode());
	}
	return null;
}
