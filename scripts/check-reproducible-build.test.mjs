// node --test scripts/check-reproducible-build.test.mjs – runs in ci.yml.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareBuilds, compareServed, filesIn } from './check-reproducible-build.mjs';

const SCRIPT = fileURLToPath(new URL('./check-reproducible-build.mjs', import.meta.url));

/** @param {Record<string, string>} files @returns {string} a built site */
function site(files) {
	const dir = mkdtempSync(join(tmpdir(), 'invoice-reproducible-'));
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, name)), { recursive: true });
		writeFileSync(join(dir, name), text);
	}
	return dir;
}
const BUILD = { 'index.html': '<p>start</p>', '_app/version.json': '{"version":"c0ffee"}' };
/** @param {string[]} args */
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

test('the same files: no difference', () => {
	assert.deepEqual(compareBuilds(site(BUILD), site(BUILD)), []);
	const { status, stdout } = run(site(BUILD), site(BUILD));
	assert.equal(status, 0);
	assert.match(stdout, /^2 files, all the same/);
});

test('a file that differs, and one only one build has, are named', () => {
	const a = site({ ...BUILD, '_app/a.js': '1' });
	const b = site({
		...BUILD,
		'_app/version.json': '{"version":"1798319974839"}',
		'_app/b.js': '1'
	});
	assert.deepEqual(compareBuilds(a, b), [
		`_app/a.js: only in ${a}`,
		`_app/b.js: only in ${b}`,
		'_app/version.json: differs'
	]);
	const { status, stderr } = run(a, b);
	assert.equal(status, 1);
	assert.match(stderr, /differ in 3 files/);
});

test('a directory that is no built site does not pass', () => {
	assert.equal(run(site({}), site({})).status, 2);
	assert.equal(run(site(BUILD), site({ 'a.txt': '' })).status, 2);
	assert.equal(run(site(BUILD)).status, 2);
});

/**
 * @param {string} dir what is served
 * @param {(path: string, asked: number) => Response | undefined} [instead]
 */
function server(dir, instead = () => undefined) {
	/** @type {Record<string, number>} */
	const asked = {};
	return /** @type {typeof fetch} */ (
		async (url) => {
			const path = decodeURIComponent(new URL(String(url)).pathname.slice(1));
			asked[path] = (asked[path] ?? 0) + 1;
			const answer = instead(path, asked[path]);
			if (answer) return answer;
			return filesIn(dir).includes(path)
				? new Response(readFileSync(join(dir, path)))
				: new Response('', { status: 404 });
		}
	);
}

test('what an address serves: the same, changed, missing', async () => {
	const dir = site({ ...BUILD, 'fonts/a b.woff2': 'x' });
	const at = 'https://example.com/';
	assert.deepEqual(await compareServed(dir, at, { fetch: server(dir) }), []);
	const other = site({ 'index.html': '<p>changed</p>', 'fonts/a b.woff2': 'x' });
	assert.deepEqual(await compareServed(dir, at, { fetch: server(other) }), [
		'_app/version.json: not served (404)',
		'index.html: differs'
	]);
});

test('a gateway that is busy is asked again; one that never answers is no match', async () => {
	const dir = site(BUILD);
	const at = 'https://example.com';
	const busy = new Response('', { status: 429 });
	const once = server(dir, (path, asked) => (asked === 1 ? busy : undefined));
	assert.deepEqual(await compareServed(dir, at, { fetch: once, wait: 0 }), []);
	const never = server(dir, (path) => (path === 'index.html' ? busy : undefined));
	assert.deepEqual(await compareServed(dir, at, { fetch: never, wait: 0 }), [
		'index.html: no answer (HTTP 429)'
	]);
});
