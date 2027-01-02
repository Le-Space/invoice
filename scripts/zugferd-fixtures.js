/**
 * Made-up invoices as ZUGFeRD / Factur-X PDFs, for veraPDF and KoSIT to check
 * in CI (`scripts/zugferd.sh`) and for the core's round-trip spec.
 *
 * The cases of `xrechnung-fixtures.js` that matter for the hybrid: 19 %,
 * reverse charge, a Storno, and a public body, whose Leitweg-ID makes the
 * profile XRECHNUNG instead of EN 16931. And the 19 % case once more with a
 * payment page in Bitcoin (Le-Space/invoice#88), whose clickable link has to
 * leave the PDF a PDF/A-3B and stands in the XML too, and once in the classic
 * layout with a logo, issued before the XML named the link. Every name,
 * address, number, account and link is invented.
 *
 * Writes `<name>.pdf` into `<directory>/pdf`, and the XML read back out of
 * each PDF into `<directory>/xml/<profile>/<name>.xml`, so KoSIT checks what
 * a recipient would extract rather than what was put in.
 *
 *   node scripts/zugferd-fixtures.js <directory>
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { facturxProfile, readFacturXml } from '../src/core/facturx.js';
import { documentLabels } from '../src/core/labels.js';
import { invoicePdfBytes } from '../src/core/pdf.js';
import { CLASSIC } from '../src/core/presentation.js';
import { fixtures as xrechnungFixtures } from './xrechnung-fixtures.js';

const ZUGFERD_CASES = [
	'01-standard-19',
	'04-reverse-charge',
	'06-storno',
	'07-public-body-leitweg-id',
	'09-not-taxable',
	'10-intra-eu-supply',
	'13-already-paid',
	'14-address-in-one-line'
];

/** A logo as the settings keep it: a PNG without transparency, 2 × 1 pixels. */
const FIXTURE_LOGO =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGPQqY34sMAAAAkgAsJ7nQT6AAAAAElFTkSuQmCC';

/** @returns {{ name: string, invoice: any }[]} */
export function fixtures() {
	const cases = xrechnungFixtures()
		.filter(({ name }) => ZUGFERD_CASES.includes(name))
		.map(({ name, invoice }) => ({
			name,
			invoice: { ...invoice, customer: { ...invoice.customer, eInvoice: 'zugferd' } }
		}));
	const standard = cases.find(({ name }) => name === '01-standard-19');
	if (!standard) return cases;
	const token = 'AAAAAAAAAAAAAAAAAAAAAA';
	const paymentPage = {
		url: `https://pay.example.org/zahlen/${token}`,
		token,
		service: 'https://pay.example.org'
	};
	return [
		...cases,
		{
			// The classic layout with all it can carry: a logo, a period, and the
			// payment page in Bitcoin beside the GiroCode. The customer gave neither
			// a reference nor an e-mail address: EN 16931 asks for neither.
			name: '14-classic-19-bitcoin-link',
			invoice: {
				...standard.invoice,
				layout: CLASSIC,
				deliveryFrom: '2026-10-01',
				paymentPage,
				customer: { ...standard.invoice.customer, buyerReference: '', email: '' },
				issuer: { ...standard.invoice.issuer, logo: FIXTURE_LOGO }
			}
		},
		{
			name: '08-standard-19-bitcoin-link',
			invoice: {
				...standard.invoice,
				paymentPage: { ...paymentPage, inEInvoice: true }
			}
		}
	];
}

/** The printed invoice's words, from the core's German catalogue. */
export async function fixtureLabels() {
	const root = join(dirname(fileURLToPath(import.meta.url)), '..');
	const de = JSON.parse(await readFile(join(root, 'src/i18n/de.json'), 'utf8'));
	return documentLabels(
		(key) => key.split('.').reduce((/** @type {any} */ node, part) => node?.[part], de) ?? ''
	);
}

/** @param {string} directory */
export async function writeFixtures(directory) {
	const labels = await fixtureLabels();
	for (const { name, invoice } of fixtures()) {
		const bytes = await invoicePdfBytes(invoice, labels);
		await mkdir(join(directory, 'pdf'), { recursive: true });
		await writeFile(join(directory, 'pdf', `${name}.pdf`), bytes);
		const xml = await readFacturXml(bytes);
		if (!xml) throw new Error(`${name}: no factur-x.xml in the PDF`);
		const profile = facturxProfile(invoice) === 'XRECHNUNG' ? 'xrechnung' : 'en16931';
		await mkdir(join(directory, 'xml', profile), { recursive: true });
		await writeFile(join(directory, 'xml', profile, `${name}.xml`), xml);
	}
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	const directory = process.argv[2];
	if (!directory) {
		console.error('usage: node scripts/zugferd-fixtures.js <directory>');
		process.exit(2);
	}
	await writeFixtures(directory);
	console.log(`${fixtures().length} ZUGFeRD fixtures in ${directory}`);
}
