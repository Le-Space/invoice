import { describe, expect, it } from 'vitest';
import { settledPayments } from './payments.js';
import { draftFromProposal, netForGross, proposalProblems } from './proposal.js';
import { draftProblems, draftWarnings, invoiceTotals, issue } from './records.js';

const TODAY = '2026-11-02';
const LABELS = {
	subtitle: '{quantity} {asset} zu {rate} € je {asset} ({source}, {date})',
	transaction: 'Transaktion {hash}'
};
const PROPOSAL = {
	label: 'Belege, Büro',
	peerId: '12D3KooWExample',
	at: '2026-11-02T09:00:00.000Z'
};
const ISSUER = {
	name: 'Wolkenfabrik Hosting GmbH',
	address: 'Musterstraße 1\n12345 Musterstadt',
	vatId: 'DE123456789'
};

/** A made-up proposal for a payment of 1,234 FIL that came in without an invoice. */
function args(changes = {}) {
	return {
		customer: { name: 'Beispiel Kunde GmbH', address: 'Kundenweg 7\n54321 Beispielstadt' },
		lines: [
			{
				description: 'Hosting, Oktober 2026',
				quantity: '1',
				unitPrice: { value: '1234.00', currency: 'EUR' },
				crypto: {
					chain: 'eip155:314',
					symbol: 'FIL',
					quantity: '1234',
					txRef: '0x0000000000000000000000000000000000000000000000000000000000000000',
					valuation: {
						rate: '1.000000',
						rateCurrency: 'EUR',
						source: 'coingecko:history',
						at: '2026-10-18T12:00:00+00:00'
					}
				}
			}
		],
		deliveryDate: '2026-10-31',
		paid: { on: '2026-10-18', via: 'Filecoin', reference: '0x0000…0000' },
		reference: { system: 'belege', id: '01J0000000000000000000000E' },
		...changes
	};
}

const fields = (/** @type {{ field: string }[]} */ problems) => problems.map((p) => p.field);

describe('proposalProblems', () => {
	it('passes a complete proposal, and a minimal one', () => {
		expect(proposalProblems(args(), { today: TODAY })).toEqual([]);
		expect(
			proposalProblems(
				{
					customer: { name: 'Beispiel Kunde GmbH' },
					lines: [{ description: 'Beratung', unitPrice: { value: '100.00', currency: 'EUR' } }]
				},
				{ today: TODAY }
			)
		).toEqual([]);
	});

	it('names each wrong argument', () => {
		expect(fields(proposalProblems(null, { today: TODAY }))).toEqual(['']);
		expect(
			fields(
				proposalProblems(
					{
						customer: { name: ' ', country: 'Deutschland' },
						lines: [
							{ description: 'A', unitPrice: { value: '1.00', currency: 'EUR' } },
							{ description: '', quantity: '0', unitPrice: { value: '-1', currency: 'USD' } }
						],
						deliveryDate: '31.10.2026',
						paid: { on: '2026-11-03', via: '' },
						reference: { system: 'belege' }
					},
					{ today: TODAY }
				)
			)
		).toEqual([
			'customer.name',
			'customer.country',
			'lines[1].description',
			'lines[1].quantity',
			'lines[1].unitPrice.currency',
			'deliveryDate',
			'paid.on',
			'paid.via',
			'reference'
		]);
	});

	it('refuses a currency the app does not invoice in, and more decimals than it has', () => {
		expect(
			fields(
				proposalProblems(
					{
						customer: { name: 'X' },
						lines: [{ description: 'A', unitPrice: { value: '1', currency: 'XYZ' } }]
					},
					{ today: TODAY }
				)
			)
		).toContain('lines[0].unitPrice.currency');
		expect(
			fields(
				proposalProblems(
					{
						customer: { name: 'X' },
						lines: [{ description: 'A', unitPrice: { value: '1.001', currency: 'EUR' } }]
					},
					{ today: TODAY }
				)
			)
		).toEqual(['lines[0].unitPrice.value']);
	});

	it('a line tied to a payment is one unit at the booked amount', () => {
		const changed = args();
		changed.lines[0].quantity = '2';
		expect(fields(proposalProblems(changed, { today: TODAY }))).toEqual(['lines[0].quantity']);
	});
});

describe('draftFromProposal', () => {
	it('starts in the settings’ format, and reads a line’s explanation out of its text', () => {
		const made = draftFromProposal(
			{
				customer: { name: 'Beispiel Kunde GmbH' },
				lines: [
					{
						description: 'Wartung\nServerraum Musterstadt\n- Updates eingespielt',
						unitPrice: { value: '100.00', currency: 'EUR' }
					}
				]
			},
			{ settings: { eInvoice: 'zugferd' }, today: TODAY, proposal: PROPOSAL, labels: LABELS }
		);
		if (!('draft' in made)) throw new Error(made.code);
		expect(made.draft.customer.eInvoice).toBe('zugferd');
		expect(made.draft.lines[0]).toMatchObject({
			description: 'Wartung',
			subtitle: 'Serverraum Musterstadt',
			details: ['Updates eingespielt']
		});
	});

	it('becomes a draft with the settings, already paid, marked with who proposed it', () => {
		const made = draftFromProposal(args(), {
			settings: { taxMode: 'kleinunternehmer', paymentTermsDays: 30, defaultUnit: 'Monat' },
			today: TODAY,
			proposal: PROPOSAL,
			labels: LABELS
		});
		if (!('draft' in made)) throw new Error(made.code);
		const { draft } = made;
		expect(draft).toMatchObject({
			state: 'draft',
			taxMode: 'kleinunternehmer',
			currency: 'EUR',
			issueDate: TODAY,
			deliveryDate: '2026-10-31',
			paymentTermsDays: 30,
			paidOn: '2026-10-18',
			paidVia: 'Filecoin',
			paidReference: '0x0000…0000',
			customer: { name: 'Beispiel Kunde GmbH', address: 'Kundenweg 7\n54321 Beispielstadt' },
			proposal: {
				label: 'Belege, Büro',
				peerId: '12D3KooWExample',
				reference: { system: 'belege', id: '01J0000000000000000000000E' }
			}
		});
		// The booked amount, the coin and its rate stated on the line.
		expect(draft.lines).toHaveLength(1);
		expect(draft.lines[0]).toMatchObject({
			description: 'Hosting, Oktober 2026',
			quantity: 1,
			unit: 'Monat',
			unitPrice: '123400',
			source: { asset: 'FIL', quantity: '1234', decimals: 0, rateSource: 'coingecko' }
		});
		expect(draft.lines[0].subtitle).toMatch(
			/^1\.234 FIL zu .* € je FIL \(CoinGecko, 18\.10\.2026\)$/
		);
		expect(draft.lines[0].details[0]).toMatch(/^Transaktion 0x0+$/);
		// The person completes nothing but what the proposal lacks.
		expect(draftProblems(draft, { issuer: ISSUER })).toEqual([]);
	});

	it('a plain line keeps its quantity and price; the rate is a suggestion', () => {
		const made = draftFromProposal(
			{
				customer: { name: 'Beispiel Kunde GmbH' },
				lines: [
					{
						description: 'Beratung',
						quantity: '2.5',
						unitPrice: { value: '95.00', currency: 'EUR' },
						vatRate: '7'
					},
					{
						description: 'Anfahrt',
						unitPrice: { value: '30.00', currency: 'EUR' },
						vatRate: '16'
					}
				]
			},
			{ settings: {}, today: TODAY, proposal: PROPOSAL, labels: LABELS }
		);
		if (!('draft' in made)) throw new Error(made.code);
		expect(
			made.draft.lines.map((/** @type {any} */ l) => [l.quantity, l.unitPrice, l.vatRate])
		).toEqual([
			[2.5, '9500', 7],
			[1, '3000', 19]
		]);
		expect(made.draft.paidOn).toBe('');
		expect(made.draft.deliveryDate).toBe(TODAY);
		expect(made.draft.proposal.reference).toBeUndefined();
	});

	it('issued, its payment is named by the proposal’s reference', () => {
		const made = draftFromProposal(args(), {
			settings: {},
			today: TODAY,
			proposal: PROPOSAL,
			labels: LABELS
		});
		if (!('draft' in made)) throw new Error(made.code);
		const invoice = issue(made.draft, {
			number: 'RE-2026-0100',
			issuer: ISSUER,
			issuedBy: 'did:key:z6MkExample',
			issuedAt: '2026-11-02T10:00:00.000Z'
		});
		expect(invoiceTotals(invoice)).toMatchObject({ gross: '146846', due: '0' });
		expect(settledPayments(invoice)).toEqual([
			{
				paidOn: '2026-10-18',
				units: '146846',
				reference: { system: 'belege', id: '01J0000000000000000000000E' }
			}
		]);
	});
});

describe('gross prices: what came in', () => {
	it('finds the net whose VAT makes the gross, or the nearest below', () => {
		expect(netForGross(11900n, 19)).toBe(10000n);
		expect(netForGross(10700n, 7)).toBe(10000n);
		expect(netForGross(123400n, 0)).toBe(123400n);
		// No net reaches 1,234.00 at 19 %: 1,233.99 rather than 1,234.01.
		expect(netForGross(123400n, 19)).toBe(103697n);
	});

	it('in standard taxation the total is what came in; the editor warns where a cent is missing', () => {
		const plain = draftFromProposal(
			{
				customer: { name: 'Beispiel Kunde GmbH' },
				prices: 'gross',
				paid: { on: '2026-10-18', via: 'Überweisung' },
				lines: [{ description: 'Beratung', unitPrice: { value: '119.00', currency: 'EUR' } }]
			},
			{ settings: { taxMode: 'standard' }, today: TODAY, proposal: PROPOSAL, labels: LABELS }
		);
		if (!('draft' in plain)) throw new Error(plain.code);
		expect(plain.draft.lines[0].unitPrice).toBe('10000');
		expect(plain.draft.paidAmount).toBe('11900');
		expect(invoiceTotals(plain.draft).gross).toBe('11900');
		expect(draftWarnings(plain.draft)).toEqual([]);

		const fil = draftFromProposal(
			{ ...args(), prices: 'gross' },
			{ settings: { taxMode: 'standard' }, today: TODAY, proposal: PROPOSAL, labels: LABELS }
		);
		if (!('draft' in fil)) throw new Error(fil.code);
		expect(invoiceTotals(fil.draft).gross).toBe('123399');
		expect(draftWarnings(fil.draft)).toEqual([
			{ code: 'invoice.warning.paidAmount', field: 'paidOn' }
		]);
	});

	it('without VAT the gross is the net', () => {
		const made = draftFromProposal(
			{ ...args(), prices: 'gross' },
			{ settings: { taxMode: 'not-taxable' }, today: TODAY, proposal: PROPOSAL, labels: LABELS }
		);
		if (!('draft' in made)) throw new Error(made.code);
		expect(made.draft.lines[0].unitPrice).toBe('123400');
		expect(draftWarnings(made.draft)).toEqual([]);
	});
});
