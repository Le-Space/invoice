import { describe, expect, it } from 'vitest';
import { lineText, parseLineText, saysLine } from './line-text.js';

describe('a line typed as one text', () => {
	it('is the description, a subtitle, and bullets', () => {
		expect(
			parseLineText(
				'Wartung der Server\nRechenzentrum Musterstadt\nim Oktober\n– Updates eingespielt\n- Sicherung geprüft\n* Bericht'
			)
		).toEqual({
			description: 'Wartung der Server',
			subtitle: 'Rechenzentrum Musterstadt\nim Oktober',
			details: ['Updates eingespielt', 'Sicherung geprüft', 'Bericht']
		});
	});

	it('is only a description when one line is typed, whatever it starts with', () => {
		expect(parseLineText('Hosting')).toEqual({
			description: 'Hosting',
			subtitle: '',
			details: []
		});
		expect(parseLineText('')).toEqual({ description: '', subtitle: '', details: [] });
		// A dash inside a word or an amount is no bullet.
		expect(parseLineText('Hosting\n-20 % Nachlass').subtitle).toBe('-20 % Nachlass');
	});

	it('continues a bullet on the next line, and skips empty lines', () => {
		expect(parseLineText('Hosting\r\n\r\n- Updates\r\n  auf drei Servern\r\n')).toEqual({
			description: 'Hosting',
			subtitle: '',
			details: ['Updates auf drei Servern']
		});
	});

	it('reads back what it writes', () => {
		const line = { description: 'Hosting', subtitle: 'Oktober', details: ['Updates', 'Bericht'] };
		expect(lineText(line)).toBe('Hosting\nOktober\n– Updates\n– Bericht');
		expect(parseLineText(lineText(line))).toEqual(line);
		expect(lineText({ description: 'Hosting' })).toBe('Hosting');
		expect(lineText(null)).toBe('');
	});

	it('knows when a text still says what the line keeps', () => {
		const line = parseLineText('Hosting\n- Updates');
		// Half typed: a space at the end, an empty line, another kind of dash.
		expect(saysLine('Hosting \n\n* Updates\n', line)).toBe(true);
		expect(saysLine('Hosting', line)).toBe(false);
	});
});
