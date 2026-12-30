import { describe, expect, it } from 'vitest';
import { emptyLine } from '@le-space/invoice/records';
import {
	INVOICE_CURRENCY,
	OTHER,
	agreedIn,
	agreeInCrypto,
	agreeInCurrency
} from './agreed-price.js';

const OPTIONS = { unit: 'Pauschale', day: '2026-09-24' };
const line = () =>
	emptyLine({ description: 'Einrichtung', quantity: 2.5, unit: 'Stunde', unitPrice: '8000' });
const source = {
	asset: 'NYM',
	quantity: '125',
	decimals: 1,
	rate: '0.0612',
	rateSource: 'coingecko',
	rateAt: '2026-09-24'
};

describe('what a price was agreed in', () => {
	it('is the invoice’s currency for an ordinary line', () => {
		expect(agreedIn(line())).toBe(INVOICE_CURRENCY);
	});

	it('is the asset of a line in crypto, however it was typed', () => {
		const typed = { ...line(), crypto: { ...source, asset: ' nym ', rateSource: 'kraken' } };
		expect(agreedIn(typed)).toBe('NYM');
		expect(agreedIn({ ...typed, crypto: { ...typed.crypto, asset: 'FIL' } })).toBe(OTHER);
		expect(agreedIn({ ...typed, crypto: { ...typed.crypto, asset: '' } })).toBe(OTHER);
	});

	it('is the asset of a line another app proposed, which has only its source', () => {
		expect(agreedIn({ ...line(), source })).toBe('NYM');
	});
});

describe('a price agreed in crypto', () => {
	it('starts empty, as one unit, on the day given', () => {
		const changed = line();
		agreeInCrypto(changed, 'SOL', OPTIONS);
		expect(changed).toMatchObject({ description: 'Einrichtung', quantity: 1, unit: 'Pauschale' });
		expect(changed.crypto).toEqual({
			asset: 'SOL',
			quantity: '',
			rate: '',
			rateSource: 'coingecko',
			rateAt: '2026-09-24',
			hash: ''
		});
	});

	it('asks for the symbol of one that is not listed', () => {
		const changed = line();
		agreeInCrypto(changed, OTHER, OPTIONS);
		expect(changed.crypto?.asset).toBe('');
	});

	it('keeps the amount and the day in another asset, never the rate or the transaction', () => {
		const changed = line();
		agreeInCrypto(changed, 'NYM', OPTIONS);
		Object.assign(changed.crypto ?? {}, {
			quantity: '12,5',
			rate: '0,0612',
			rateSource: 'kraken',
			rateAt: '2026-09-20',
			hash: '0xab12'
		});
		expect(agreeInCrypto(changed, 'AKT', OPTIONS)).toBeNull();
		expect(changed.crypto).toEqual({
			asset: 'AKT',
			quantity: '12,5',
			rate: '',
			rateSource: 'kraken',
			rateAt: '2026-09-20',
			hash: ''
		});
	});
});

describe('back in the invoice’s currency', () => {
	it('the line says again what it said before', () => {
		const changed = line();
		const before = agreeInCrypto(changed, 'NYM', OPTIONS);
		Object.assign(changed, { unitPrice: '77', subtitle: '12,5 NYM', details: ['x'], source });
		agreeInCurrency(changed, before);
		expect(changed).toEqual(line());
	});

	it('keeps the price the crypto came to when nobody remembers another', () => {
		const changed = { ...line(), quantity: 1, unitPrice: '77', subtitle: '12,5 NYM', source };
		agreeInCurrency(changed, undefined);
		expect(changed).toMatchObject({ quantity: 1, unitPrice: '77', subtitle: '', details: [] });
		expect(changed).not.toHaveProperty('source');
		expect(changed).not.toHaveProperty('crypto');
	});
});
