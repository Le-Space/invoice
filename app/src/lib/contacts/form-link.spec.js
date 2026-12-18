// What the app sends with `form-link` and what it accepts back
// (extensions/contacts.md, `form-link` and "Limits").
import { describe, expect, it } from 'vitest';
import { FORM_LINK_PATIENCE, formLinkAnswerOf, formLinkLabel, pendingWait } from './form-link.js';

const NOW = Date.parse('2026-12-18T12:00:00Z');
const DAY = 24 * 60 * 60_000;
const link = 'https://adressbuch.example/#/form/did:key:z6MkBeispiel?k=00112233';

describe('the label', () => {
	it('is trimmed, without control characters, and cut to 60 characters', () => {
		expect(formLinkLabel('  Wolkenfabrik Hosting GmbH\n')).toBe('Wolkenfabrik Hosting GmbH');
		expect(formLinkLabel('Wolken\u0007fabrik')).toBe('Wolken fabrik');
		expect(formLinkLabel('ä'.repeat(70))).toBe('ä'.repeat(60));
		expect(formLinkLabel('😀'.repeat(61))).toHaveLength(120);
		expect(formLinkLabel(undefined)).toBe('');
	});
});

describe('the wait after template-pending', () => {
	it('follows retryAfterMs within a second and half a minute', () => {
		expect(pendingWait(5000)).toBe(5000);
		expect(pendingWait(10)).toBe(FORM_LINK_PATIENCE.retryMinMs);
		expect(pendingWait(10 * 60_000)).toBe(FORM_LINK_PATIENCE.retryMaxMs);
		expect(pendingWait(undefined)).toBe(FORM_LINK_PATIENCE.retryDefaultMs);
		expect(pendingWait(Number.NaN)).toBe(FORM_LINK_PATIENCE.retryDefaultMs);
	});
});

describe('the answer', () => {
	it('takes an https link that expires within 30 days, and nothing else of it', () => {
		const expiresAt = new Date(NOW + 14 * DAY).toISOString();
		expect(formLinkAnswerOf({ link, expiresAt, extra: 1 }, NOW)).toEqual({ link, expiresAt });
		expect(formLinkAnswerOf({ link, expiresAt: '2027-01-01T13:00:00+01:00' }, NOW).expiresAt).toBe(
			'2027-01-01T12:00:00.000Z'
		);
	});

	it.each([
		['no object', null],
		['an http link', { link: link.replace('https', 'http'), expiresAt: '2026-12-30T12:00:00Z' }],
		['a link that is no URL', { link: 'adressbuch', expiresAt: '2026-12-30T12:00:00Z' }],
		[
			'a link with a user',
			{ link: 'https://user:pw@adressbuch.example/#k=1', expiresAt: '2026-12-30T12:00:00Z' }
		],
		[
			'a link of 2001 characters',
			{ link: `${link}${'0'.repeat(2001 - link.length)}`, expiresAt: '2026-12-30T12:00:00Z' }
		],
		['no expiry', { link }],
		['an expiry in the past', { link, expiresAt: '2026-12-01T12:00:00Z' }],
		['an expiry after 31 days', { link, expiresAt: new Date(NOW + 32 * DAY).toISOString() }],
		['an expiry that is no date', { link, expiresAt: 'bald' }]
	])('refuses %s, without repeating the link', (_, answer) => {
		let refused;
		try {
			formLinkAnswerOf(answer, NOW);
		} catch (error) {
			refused = error;
		}
		expect(refused).toMatchObject({ name: 'ContactsAnswerError' });
		expect(String(/** @type {any} */ (refused).message)).not.toContain('00112233');
	});
});
