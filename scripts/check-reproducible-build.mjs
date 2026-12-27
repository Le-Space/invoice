#!/usr/bin/env node
// The same commit gives the same files.
//
//   node scripts/check-reproducible-build.mjs app/build ../again/app/build
//   node scripts/check-reproducible-build.mjs app/build https://rechnung.le-space.de
//
// compares a built site, file by file, with a second build of the same commit
// or with what an address serves, and names the files that differ. With two
// directories a file only one of them has is a difference too; a site cannot be
// asked for its list, so there only the files of the build are compared (the
// CID covers the rest, docs/verify.md).
//
// Ported from Le-Space/belege (scripts/check-reproducible-build.mjs), published
// here under AGPL-3.0-or-later by its author. Runs in ci.yml (reproducible), on
// a build and a second one from another folder.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Requests at once: the IPFS gateway answers a burst of ~200 with HTTP 429. */
const AT_ONCE = 8;
const TRIES = 4;
/** A chunk that differs renames every chunk that imports it: the first few say enough. */
const NAMED = 40;

/** @param {Uint8Array} bytes */
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** @param {string} dir @returns {string[]} every file below it, sorted, with `/` */
export function filesIn(dir) {
	/** @param {string} at @returns {string[]} */
	const walk = (at) =>
		readdirSync(at).flatMap((name) => {
			const path = join(at, name);
			return statSync(path).isDirectory() ? walk(path) : [path];
		});
	return walk(dir)
		.map((path) => relative(dir, path).split(sep).join('/'))
		.sort();
}

/**
 * @param {string} a a built site
 * @param {string} b another build of the same commit
 * @returns {string[]} the differences
 */
export function compareBuilds(a, b) {
	const [inA, inB] = [new Set(filesIn(a)), new Set(filesIn(b))];
	return [...new Set([...inA, ...inB])].sort().flatMap((file) => {
		if (!inB.has(file)) return [`${file}: only in ${a}`];
		if (!inA.has(file)) return [`${file}: only in ${b}`];
		const same = sha256(readFileSync(join(a, file))) === sha256(readFileSync(join(b, file)));
		return same ? [] : [`${file}: differs`];
	});
}

/**
 * @param {string} dir a built site
 * @param {string} origin where it is served
 * @param {{ fetch?: typeof fetch, wait?: number }} [options] `wait`: the pause
 *   after a failed request, in milliseconds
 * @returns {Promise<string[]>} the differences
 */
export async function compareServed(dir, origin, { fetch: get = fetch, wait = 2000 } = {}) {
	const files = filesIn(dir);
	/** @type {string[]} */
	const findings = [];
	const base = origin.replace(/\/+$/, '');
	/** @param {string} file @returns {Promise<string>} what is wrong with it, or '' */
	const check = async (file) => {
		const url = `${base}/${file.split('/').map(encodeURIComponent).join('/')}`;
		for (let attempt = 1; ; attempt++) {
			try {
				const answer = await get(url, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
				if (answer.status === 404) return `${file}: not served (404)`;
				if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
				const served = sha256(new Uint8Array(await answer.arrayBuffer()));
				return served === sha256(readFileSync(join(dir, file))) ? '' : `${file}: differs`;
			} catch (error) {
				// Not an answer about the file: ask again, then say so.
				if (attempt === TRIES)
					return `${file}: no answer (${error instanceof Error ? error.message : error})`;
				await new Promise((done) => setTimeout(done, wait * attempt));
			}
		}
	};
	const queue = [...files];
	await Promise.all(
		Array.from({ length: AT_ONCE }, async () => {
			for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
				const finding = await check(file);
				if (finding) findings.push(finding);
			}
		})
	);
	return findings.sort();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [dir, other] = process.argv.slice(2);
	if (!dir || !other) {
		console.error(
			'usage: node scripts/check-reproducible-build.mjs <build directory> <build directory | https://…>'
		);
		process.exit(2);
	}
	const served = /^https?:\/\//.test(other);
	// An empty or wrong directory must not pass for a build without differences.
	for (const build of served ? [dir] : [dir, other]) {
		if (!existsSync(join(build, 'index.html'))) {
			console.error(`${build}: no index.html – is this the built site?`);
			process.exit(2);
		}
	}
	const findings = served ? await compareServed(dir, other) : compareBuilds(dir, other);
	for (const finding of findings.slice(0, NAMED)) console.error(finding);
	if (findings.length > NAMED) console.error(`… and ${findings.length - NAMED} more`);
	if (findings.length) {
		console.error(
			served
				? `\n${other} does not serve ${dir}: ${findings.length} files.`
				: `\nTwo builds of one commit differ in ${findings.length} files. Something in the build takes the clock, a folder's path or an order that is not fixed; see buildName() in app/vite.config.js.`
		);
		process.exit(1);
	}
	console.log(`${filesIn(dir).length} files, all the same in ${dir} and ${other}.`);
}
