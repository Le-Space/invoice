import { describe, expect, test, vi } from 'vitest';
import {
	buildFiles,
	canShareAnyFile,
	canShareFiles,
	mailtoUrl,
	sharedParts,
	shareFiles
} from './share.js';

const pdf = () => new File(['%PDF'], 'Rechnung-2026-00000-001.pdf', { type: 'application/pdf' });
const xml = () => new File(['<x/>'], 'Rechnung-2026-00000-001.xml', { type: 'application/xml' });

/** A navigator that shares files, or does not. @param {Partial<{ share: any, canShare: any }>} [over] */
function nav(over = {}) {
	return { share: vi.fn(async () => {}), canShare: vi.fn(() => true), ...over };
}

describe('sharedParts', () => {
	test('a PDF customer gets the PDF', () => {
		expect(sharedParts({ customer: { eInvoice: 'pdf' } }, { hasXml: false })).toEqual(['pdf']);
		expect(sharedParts({ customer: {} })).toEqual(['pdf']);
	});

	test('an XRechnung customer gets the PDF and the XML', () => {
		expect(sharedParts({ customer: { eInvoice: 'xrechnung' } }, { hasXml: true })).toEqual([
			'pdf',
			'xml'
		]);
	});

	test('a ZUGFeRD customer gets the hybrid PDF alone, the XML inside it', () => {
		expect(sharedParts({ customer: { eInvoice: 'zugferd' } }, { hasXml: false })).toEqual(['pdf']);
	});

	test('no XML where the invoice cannot have one, as the downloads', () => {
		expect(sharedParts({ customer: { eInvoice: 'xrechnung' } }, { hasXml: false })).toEqual([
			'pdf'
		]);
	});

	test('an unknown format falls back to the PDF', () => {
		expect(sharedParts({ customer: { eInvoice: 'something-new' } }, { hasXml: true })).toEqual([
			'pdf'
		]);
	});
});

test('buildFiles makes one file per part, in order', async () => {
	const files = await buildFiles(['pdf', 'xml'], { pdf, xml });
	expect(files.map((f) => f.name)).toEqual([
		'Rechnung-2026-00000-001.pdf',
		'Rechnung-2026-00000-001.xml'
	]);
});

describe('canShareFiles', () => {
	test('needs both share and canShare, and canShare saying yes', () => {
		expect(canShareFiles(nav(), [pdf()])).toBe(true);
		expect(canShareFiles(nav({ canShare: () => false }), [pdf()])).toBe(false);
		expect(canShareFiles(nav({ canShare: undefined }), [pdf()])).toBe(false);
		expect(canShareFiles(nav({ share: undefined }), [pdf()])).toBe(false);
		expect(canShareFiles(undefined, [pdf()])).toBe(false);
	});

	test('a canShare that throws is a no', () => {
		const thrower = nav({
			canShare: () => {
				throw new TypeError('nope');
			}
		});
		expect(canShareFiles(thrower, [pdf()])).toBe(false);
	});

	test('canShareAnyFile asks with a PDF', () => {
		const n = nav();
		expect(canShareAnyFile(n)).toBe(true);
		expect(n.canShare.mock.calls[0][0].files[0].type).toBe('application/pdf');
	});
});

describe('shareFiles', () => {
	test('hands files, title and text to the share sheet', async () => {
		const n = nav();
		const files = [pdf(), xml()];
		await expect(
			shareFiles(n, { files, title: 'Rechnung 1', text: 'Rechnung 1 von X' })
		).resolves.toBe('shared');
		expect(n.canShare).toHaveBeenCalledWith({ files });
		expect(n.share).toHaveBeenCalledWith({ files, title: 'Rechnung 1', text: 'Rechnung 1 von X' });
	});

	test('the fallback where files cannot be shared, without calling share', async () => {
		const n = nav({ canShare: () => false });
		await expect(shareFiles(n, { files: [pdf()], title: 't', text: 't' })).resolves.toBe(
			'fallback'
		);
		expect(n.share).not.toHaveBeenCalled();
		await expect(shareFiles({}, { files: [pdf()], title: 't', text: 't' })).resolves.toBe(
			'fallback'
		);
	});

	test('the user closing the sheet is silent', async () => {
		const n = nav({
			share: async () => {
				throw new DOMException('cancelled', 'AbortError');
			}
		});
		await expect(shareFiles(n, { files: [pdf()], title: 't', text: 't' })).resolves.toBe(
			'cancelled'
		);
	});

	test('any other error is thrown', async () => {
		const n = nav({
			share: async () => {
				throw new DOMException('denied', 'NotAllowedError');
			}
		});
		await expect(shareFiles(n, { files: [pdf()], title: 't', text: 't' })).rejects.toThrow(
			'denied'
		);
	});
});

describe('mailtoUrl', () => {
	test('to the customer, subject and body encoded', () => {
		expect(
			mailtoUrl({
				to: 'buchhaltung@example.org',
				subject: 'Rechnung 2026-00000-001',
				body: 'Guten Tag,\n\nanbei & mehr'
			})
		).toBe(
			'mailto:buchhaltung@example.org?subject=Rechnung%202026-00000-001&body=Guten%20Tag%2C%0A%0Aanbei%20%26%20mehr'
		);
	});

	test('no address: the user fills it in', () => {
		expect(mailtoUrl({ subject: 'Rechnung 1', body: 'x' })).toBe(
			'mailto:?subject=Rechnung%201&body=x'
		);
	});

	test('an address cannot smuggle in headers', () => {
		expect(mailtoUrl({ to: 'a@example.org?bcc=b@example.org', subject: 's', body: 'b' })).toBe(
			'mailto:a@example.org%3Fbcc%3Db@example.org?subject=s&body=b'
		);
	});
});
