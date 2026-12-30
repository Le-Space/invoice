import { describe, expect, it } from 'vitest';
import { checkProposal, localDay } from './proposal.js';
import { example } from './example.spec-helpers.js';

const fields = (/** @type {any} */ proposal) => checkProposal(proposal).map((p) => p.field);

describe('checkProposal', () => {
	it('lets a proposal through that the app will take', () => {
		expect(checkProposal(example())).toEqual([]);
	});

	it('names what the app would refuse', () => {
		expect(fields({ ...example(), customer: { name: ' ' } })).toEqual(['customer.name']);
		expect(fields({ ...example(), lines: [] })).toEqual(['lines']);
		const asNumber = example();
		asNumber.lines[0].unitPrice.value = /** @type {any} */ (100);
		expect(fields(asNumber)).toEqual(['lines[0].unitPrice.value']);
	});

	it('refuses a field nobody knows instead of dropping it', () => {
		const misspelt = { ...example(), customer: { name: 'Beispiel Kunde GmbH', adress: 'Weg 1' } };
		expect(fields(misspelt)).toEqual(['customer.adress']);
		const inLine = example();
		/** @type {any} */ (inLine.lines[0]).price = '100';
		expect(fields(inLine)).toEqual(['lines[0].price']);
		// What only the app decides cannot even be asked for.
		expect(fields({ ...example(), number: 'RE-1', issuer: {}, iban: 'DE00' })).toEqual([
			'number',
			'issuer',
			'iban'
		]);
	});

	it('knows every field of a crypto line and of a payment', () => {
		const line = {
			description: 'Hosting',
			unitPrice: { value: '10.00', currency: 'EUR' },
			vatRate: '19',
			crypto: {
				chain: 'eip155:1',
				asset: 'eip155:1/slip44:60',
				symbol: 'ETH',
				quantity: '0.01',
				txRef: `0x${'0'.repeat(64)}`,
				valuation: {
					rate: '1000',
					rateCurrency: 'EUR',
					source: 'coingecko:history',
					at: '2026-11-30T12:00:00Z'
				}
			}
		};
		const paid = { on: '2026-11-30', via: 'Ethereum', reference: 'TX-0000-EXAMPLE' };
		const proposal = { ...example(), lines: [line], prices: 'gross', paid, notes: '' };
		expect(checkProposal(proposal, { now: new Date(2026, 11, 1) })).toEqual([]);
	});

	it('requires a reference, so that a second try makes no second draft', () => {
		const { reference, ...without } = example();
		expect(reference).toBeTruthy();
		expect(fields(without)).toEqual(['reference']);
		expect(fields({ ...without, reference: { system: 'invoice-agent' } })).toEqual(['reference']);
	});

	it('refuses what is no object', () => {
		for (const value of [null, 'text', 1, []]) expect(fields(value)).toEqual(['']);
	});

	it('takes the day of this computer, not of UTC', () => {
		expect(localDay(new Date(2026, 0, 2, 0, 30))).toBe('2026-01-02');
	});
});
