#!/usr/bin/env node
// Ported from Le-Space/belege (scripts/check-production-build.mjs) at a4a37f7 and
// published here under AGPL-3.0-or-later by its author. Changed: this app's test
// hooks.
//
// A production build carries no test hook.
//
//   node scripts/check-production-build.mjs app/build
//
// Reads every text file of the built site and fails when one of them names
// what only a build for the end-to-end tests may contain. The names are
// property names on `window`/`globalThis` and strings, which a minifier keeps
// as they are – so a hook that is compiled in is found, whether or not it
// would run. Runs in deploy.yml on the very directory that is published.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** What a production build must not contain, and why it would be there. */
export const FORBIDDEN = [
	{
		// The page's hook for the specs (lib/session.svelte.js): the DID and the
		// secrets, to look for them on disk.
		name: 'the test global (__invoiceE2E)',
		pattern: /__invoiceE2E/g
	},
	{
		// The flag itself: where it is left in the bundle, a branch for the
		// tests was kept instead of dropped.
		name: 'the test build flag (VITE_E2E)',
		pattern: /VITE_E2E/g
	},
	{
		// node.js hands the session's keys to the E2E hook under this name.
		name: 'the key export for tests (secretsForE2E)',
		pattern: /secretsForE2E/g
	},
	{
		// The backup's stand-in for Aleph, set by a spec (lib/backup.js): in a
		// published build it would send the backup wherever localStorage says.
		name: 'the fake Aleph switch (invoice.e2e.alephUrl)',
		pattern: /invoice\.e2e\.alephUrl/g
	},
	{
		// The relying party a spec sets (lib/relying-party.js): in a published
		// build, a page script could move new passkeys to another relying party.
		name: 'the relying party override (invoice.e2e.rpId)',
		pattern: /invoice\.e2e\.rpId/g
	}
];

const TEXT = /\.(m?js|html?|css|json|webmanifest|svg|txt|xml|map)$/;

/** @param {string} dir @returns {string[]} */
function filesIn(dir) {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? filesIn(path) : [path];
	});
}

/**
 * @param {string} dir the built site
 * @returns {{ scripts: number, files: number, findings: { file: string, name: string, match: string, count: number }[] }}
 */
export function checkBuild(dir) {
	const files = filesIn(dir).filter((file) => TEXT.test(file));
	/** @type {{ file: string, name: string, match: string, count: number }[]} */
	const findings = [];
	for (const file of files) {
		const text = readFileSync(file, 'utf8');
		for (const { name, pattern } of FORBIDDEN) {
			/** @type {Map<string, number>} */
			const counts = new Map();
			for (const [match] of text.matchAll(pattern)) counts.set(match, (counts.get(match) ?? 0) + 1);
			for (const [match, count] of counts) {
				findings.push({ file: relative(dir, file), name, match, count });
			}
		}
	}
	return {
		scripts: files.filter((f) => /\.m?js$/.test(f)).length,
		files: files.length,
		findings
	};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const dir = process.argv[2];
	if (!dir) {
		console.error('usage: node scripts/check-production-build.mjs <build directory>');
		process.exit(2);
	}
	const { scripts, files, findings } = checkBuild(dir);
	// An empty or wrong directory must not pass for a clean build.
	if (scripts === 0) {
		console.error(`${dir}: no script found – is this the built site?`);
		process.exit(2);
	}
	for (const f of findings) {
		console.error(`${f.file}: ${f.name}: ${f.match}${f.count > 1 ? ` (${f.count}×)` : ''}`);
	}
	if (findings.length) {
		console.error(`\n${dir}: this build contains test hooks. A production build must not.`);
		process.exit(1);
	}
	console.log(`${dir}: no test hook in ${files} files (${scripts} scripts).`);
}
