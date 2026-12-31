import { describe, expect, it } from 'vitest';
import { streetLines } from './postal.js';

/** @param {string} address @param {string} [postcode] @param {string} [city] */
const of = (address, postcode = '12345', city = 'Musterstadt') =>
	streetLines({ address, postcode, city });

describe('the street lines of an address', () => {
	it('are the lines above the post code, as in a letter', () => {
		expect(of('Musterstraße 1\n12345 Musterstadt')).toEqual(['Musterstraße 1']);
		expect(of('Hinterhaus\nMusterstraße 1\n12345 Musterstadt\nDeutschland')).toEqual([
			'Hinterhaus',
			'Musterstraße 1'
		]);
	});

	it('are found in an address written in one line', () => {
		for (const address of [
			'Musterstraße 1, 12345 Musterstadt',
			'Musterstraße 1, 12345 Musterstadt, Deutschland',
			'Musterstraße 1 · 12345 Musterstadt',
			'Musterstraße 1 - 12345 Musterstadt',
			'Musterstraße 1 12345 Musterstadt',
			'Musterstraße 1, D-12345 Musterstadt',
			'Musterstraße 1,12345 Musterstadt\nDeutschland'
		]) {
			expect(of(address), address).toEqual(['Musterstraße 1']);
		}
	});

	it('keep what is above such a line, and a part of the city behind it', () => {
		expect(of('Hinterhaus\nMusterstraße 1, 12345 Musterstadt')).toEqual([
			'Hinterhaus',
			'Musterstraße 1'
		]);
		expect(of('Musterstraße 1, 12345 Musterstadt, OT Kleindorf, Deutschland')).toEqual([
			'Musterstraße 1',
			'OT Kleindorf'
		]);
	});

	it('take a street named after the city, and a house number like a post code', () => {
		expect(of('Musterstadter Straße 1, 12345 Musterstadt')).toEqual(['Musterstadter Straße 1']);
		expect(of('Musterweg 12345, 12345 Musterstadt')).toEqual(['Musterweg 12345']);
	});

	it('leave out a city written longer than its field', () => {
		expect(of('Musterstraße 1, 12345 Musterstadt am Fluss')).toEqual(['Musterstraße 1']);
	});

	it('are found where the city stands before the post code', () => {
		expect(of('100 Sample Street\nSpringfield, IL 62701\nUSA', '62701', 'Springfield')).toEqual([
			'100 Sample Street',
			'USA'
		]);
		expect(of('100 Sample Street, Springfield, IL 62701', '62701', 'Springfield')).toEqual([
			'100 Sample Street'
		]);
	});

	it('are none where the address names no street, or there is no address', () => {
		expect(of('12345 Musterstadt')).toEqual([]);
		expect(of('12345 Musterstadt, Deutschland')).toEqual([]);
		expect(of('')).toEqual([]);
		expect(streetLines(null)).toEqual([]);
	});
});
