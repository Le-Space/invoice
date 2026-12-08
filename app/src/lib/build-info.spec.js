import { describe, expect, it } from 'vitest';
import { shortCommit, SOURCE_URL } from './build-info.js';

describe('build info', () => {
	it('shortens a commit as git log --oneline does', () => {
		expect(shortCommit('C9AFB1E0123456789abcdef0123456789abcdef0')).toBe('c9afb1e');
		expect(shortCommit(' c9afb1e ')).toBe('c9afb1e');
	});

	it('says nothing for what is no commit', () => {
		expect(shortCommit('')).toBe('');
		expect(shortCommit(undefined)).toBe('');
		expect(shortCommit('main')).toBe('');
		expect(shortCommit('abc')).toBe('');
	});

	it('names this repository as the source, never a tool the app uses', () => {
		expect(SOURCE_URL).toBe('https://github.com/Le-Space/invoice');
	});
});
