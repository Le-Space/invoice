// Ported from Le-Space/belege (scripts/workflow-pins.test.mjs) at a4a37f7 and
// published here under AGPL-3.0-or-later by its author. Changed: this
// repository's workflows, which install nothing outside a lockfile, so the
// list of other chains is empty.
//
// node --test scripts/workflow-pins.test.mjs – runs in ci.yml (core).
//
// The deploy chain (docs/deploy.md): whoever can change what a workflow runs
// can change what rechnung.le-space.de serves. So
//   - every action is named by a commit, with its version beside it – a tag
//     can be moved to other code, a commit cannot;
//   - nothing a workflow installs comes from outside a lockfile;
//   - a deploy takes a release tag and nothing else;
//   - the guide on building a release oneself (docs/verify.md) builds it the
//     way the deploy does.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../.github/workflows', import.meta.url));
const workflows = readdirSync(DIR)
	.filter((name) => /\.ya?ml$/.test(name))
	.map((name) => ({ name, text: readFileSync(join(DIR, name), 'utf8') }));
/** A workflow's lines without its comments. @param {string} text */
const code = (text) =>
	text
		.split('\n')
		.map((line, i) => ({ line, number: i + 1 }))
		.filter(({ line }) => !/^\s*#/.test(line));

test('there are workflows to check', () => {
	assert.ok(workflows.some((w) => w.name === 'deploy.yml'));
});

test('every action is pinned to a commit, with its version as a comment', () => {
	/** @type {string[]} */
	const loose = [];
	for (const { name, text } of workflows) {
		for (const { line, number } of code(text)) {
			const uses = /^\s*(?:-\s*)?uses:\s*(\S+)(.*)$/.exec(line);
			if (!uses) continue;
			const [, what, rest] = uses;
			// A workflow or action of this repository: the same commit as the caller.
			if (what.startsWith('./')) continue;
			if (!/@[0-9a-f]{40}$/.test(what) || !/^\s+#\s*\S/.test(rest)) {
				loose.push(`${name}:${number}: ${line.trim()}`);
			}
		}
	}
	assert.deepEqual(loose, []);
});

/**
 * Installs that take whatever the registry serves under a name today, outside
 * the deploy chain of the site: named here so that a new one fails this test.
 * Each is to move into a lockfile too.
 */
/** @type {RegExp[]} */
const OTHER_CHAINS = [];

test('nothing is installed from outside a lockfile', () => {
	/** @type {string[]} */
	const found = [];
	for (const { name, text } of workflows) {
		for (const { line } of code(text)) {
			// `npm install`, `npx <package>`, `pnpm add`, `pnpm dlx`, a `pnpm install`
			// that may change the lockfile: each fetches what a name resolves to today.
			const fetches =
				/\bnpm\s+(install|i|add)\b/.test(line) ||
				/\b(npx|pnpm\s+dlx|pnpm\s+add|yarn\s+add|yarn\s+dlx)\s/.test(line) ||
				(/\bpnpm\s+install\b/.test(line) && !/--frozen-lockfile/.test(line));
			if (fetches) found.push(`${name}: ${line.trim()}`);
		}
	}
	const unknown = found.filter((line) => !OTHER_CHAINS.some((known) => known.test(line)));
	assert.deepEqual(unknown, []);
	// The list is not longer than what is there: an entry that no longer matches goes.
	for (const known of OTHER_CHAINS)
		assert.ok(
			found.some((line) => known.test(line)),
			String(known)
		);
	// The site's own chain has none at all.
	assert.deepEqual(
		found.filter((line) => /^(deploy|release|ci)\.yml:/.test(line)),
		[]
	);
});

const deploy = String(workflows.find((w) => w.name === 'deploy.yml')?.text);

test('the deploy tool comes from its own lockfile, pinned to one version', () => {
	const root = fileURLToPath(new URL('..', import.meta.url));
	const pkg = JSON.parse(readFileSync(join(root, 'deploy/package.json'), 'utf8'));
	assert.match(pkg.dependencies['@le-space/node'], /^\d+\.\d+\.\d+$/);
	const lock = readFileSync(join(root, 'deploy/pnpm-lock.yaml'), 'utf8');
	assert.ok(lock.includes(`'@le-space/node@${pkg.dependencies['@le-space/node']}`));
	// Both jobs that hold the key install it frozen, apart from the workspace, without scripts.
	const installs = deploy.match(
		/working-directory: deploy\n\s+run: pnpm install --frozen-lockfile --ignore-workspace --ignore-scripts/g
	);
	assert.equal(installs?.length, 2);
	assert.ok(!deploy.includes('/tmp/le-space-deployer'));
});

test('both jobs that hold the key run in the environment `production`, after the tag was checked', () => {
	for (const job of ['publish', 'link-domain']) {
		const body =
			new RegExp(`\\n  ${job}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)`).exec(deploy)?.[1] ?? '';
		assert.match(body, /\n    environment: production\n/, job);
		assert.match(body, /(^|\n)    needs: \[tag, /, job);
		assert.match(body, /ref: refs\/tags\/\$\{\{ needs\.tag\.outputs\.tag \}\}/, job);
		assert.match(body, /ALEPH_PRIVATE_KEY: \$\{\{ secrets\.ALEPH_PRIVATE_KEY \}\}/, job);
	}
	// Nothing else is checked out: not a branch, not what a caller passes as it is.
	assert.ok(!/ref: \$\{\{ (inputs\.ref|github\.ref)/.test(deploy));
	// The key is named in those two jobs only.
	assert.equal(deploy.match(/secrets\.ALEPH_PRIVATE_KEY/g)?.length, 2);
});

/** The shell of the step that decides which tag is deployed, run with an event's values. */
function whichTag(/** @type {Record<string, string>} */ env) {
	const script = /- name: Which tag\n[\s\S]*?run: \|\n([\s\S]*?)\n      - uses:/.exec(deploy)?.[1];
	assert.ok(script, 'the step is there');
	const out = join(mkdtempSync(join(tmpdir(), 'invoice-deploy-tag-')), 'output');
	writeFileSync(out, '');
	const run = spawnSync('bash', ['-c', script.replace(/^ {10}/gm, '')], {
		env: {
			PATH: process.env.PATH ?? '',
			GITHUB_OUTPUT: out,
			RELEASED: '',
			REF: '',
			...env
		},
		encoding: 'utf8'
	});
	return { status: run.status, output: readFileSync(out, 'utf8').trim(), said: run.stdout };
}

test('a deploy takes a release tag and nothing else', () => {
	// A published release; a run of deploy.yml on a tag, by hand or started by release.yml.
	assert.deepEqual(whichTag({ EVENT: 'release', RELEASED: 'v1.2.3' }).output, 'tag=v1.2.3');
	assert.deepEqual(
		whichTag({ EVENT: 'workflow_dispatch', REF: 'refs/tags/v0.43.0' }).output,
		'tag=v0.43.0'
	);
	// From a branch (a reusable call from release.yml on main was one); a tag that is no release.
	for (const env of [
		{ EVENT: 'workflow_dispatch', REF: 'refs/heads/main' },
		{ EVENT: 'workflow_dispatch', REF: 'refs/heads/v1.2.3' },
		{ EVENT: 'workflow_dispatch', REF: 'refs/tags/nightly' },
		{ EVENT: 'workflow_dispatch', REF: 'refs/tags/v1.2.3-rc.1' },
		{ EVENT: 'workflow_dispatch', REF: 'refs/tags/v1.2.3\nmain' },
		{ EVENT: 'push', REF: 'refs/heads/main' },
		{ EVENT: 'release', RELEASED: 'nightly' }
	]) {
		const run = whichTag(env);
		assert.equal(run.status, 1, JSON.stringify(env));
		assert.equal(run.output, '', JSON.stringify(env));
	}
});

/** What the step that builds the release sets, as `NAME=value`. @returns {string[]} */
function releaseBuildSettings() {
	const lines = code(workflows.find((w) => w.name === 'deploy.yml')?.text ?? '').map(
		({ line }) => line
	);
	const at = lines.findIndex((line) => /^\s*- run: pnpm app:build\s*$/.test(line));
	assert.notEqual(at, -1, 'deploy.yml builds the release with `pnpm app:build`');
	const step = lines[at].indexOf('-');
	const settings = [];
	let inEnv = false;
	for (const line of lines.slice(at + 1)) {
		if (line.trim() === '') continue;
		// the next step, or the end of the steps
		if (line.search(/\S/) <= step) break;
		const setting = inEnv && line.match(/^\s*([A-Za-z0-9_]+):\s*(.+?)\s*$/);
		if (setting) settings.push(`${setting[1]}=${setting[2]}`);
		inEnv ||= /^\s*env:\s*$/.test(line);
	}
	return settings;
}

// v0.6.0's guide said `pnpm app:build`. The release is built with
// VITE_PASSKEY_RP_ID, so whoever followed the guide got another CID than the
// one on the release page, from the same code.
test('the guide builds a release with the settings the deploy builds it with', () => {
	const settings = releaseBuildSettings().sort();
	for (const guide of ['docs/verify.md', 'docs/verify.de.md']) {
		const text = readFileSync(fileURLToPath(new URL(`../${guide}`, import.meta.url)), 'utf8');
		const command = text.split('\n').find((line) => /(^|\s)pnpm app:build\s*$/.test(line));
		assert.ok(command, `${guide} has the build command`);
		const set = command
			.replace(/pnpm app:build\s*$/, '')
			.split(/\s+/)
			.filter(Boolean)
			.sort();
		assert.deepEqual(set, settings, guide);
	}
});
