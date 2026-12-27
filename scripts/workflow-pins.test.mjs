// Ported from Le-Space/belege (scripts/workflow-pins.test.mjs) at a4a37f7 and
// published here under AGPL-3.0-or-later by its author. Changed: this
// repository's workflows, which install nothing outside a lockfile, so the
// list of other chains is empty.
// The tests on the guide are Belege's scripts/verify-guide.test.mjs at 6ffce52,
// in this file because ci.yml runs it for every change.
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
//     way the deploy does: the same commands, with the same settings.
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

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BUILD = 'pnpm app:build';
const GUIDES = ['docs/verify.md', 'docs/verify.de.md'];

/**
 * Settings the build step can see and does not read, so the guide leaves them
 * out. A new setting in deploy.yml fails the test until it stands in the
 * guide or here – and here only what no file of the app names.
 */
const NOT_FOR_THE_BUILD = [
	// The domain the steps after the build link and check.
	'SITE_DOMAIN'
];

const RUN = /^(\s*- |\s+)run:\s*(.*?)\s*$/;
/** @param {string} line */
const indent = (line) => line.search(/\S/);

/**
 * The `NAME: value` pairs of the `env:` that stands `depth` columns in.
 *
 * @param {string[]} lines
 * @param {number} depth
 */
function settingsOf(lines, depth) {
	/** @type {Record<string, string>} */
	const out = {};
	const at = lines.findIndex((line) => indent(line) === depth && /^\s*env:\s*$/.test(line));
	if (at === -1) return out;
	for (const line of lines.slice(at + 1)) {
		if (indent(line) <= depth) break;
		const pair = /^\s*([A-Za-z_][A-Za-z0-9_]*):\s*(.*?)\s*$/.exec(line);
		if (pair) out[pair[1]] = pair[2].replace(/^(['"])(.*)\1$/, '$2');
	}
	return out;
}

/**
 * How a workflow builds the app: what the job runs up to the build, and every
 * setting the build step can see – the workflow's, its job's, its own.
 *
 * @param {string} text the workflow
 */
function releaseBuild(text) {
	const lines = text.split('\n').filter((line) => line.trim() !== '' && !/^\s*#/.test(line));
	const run = lines.findIndex((line) => RUN.exec(line)?.[2] === BUILD);
	assert.notEqual(run, -1, `the release is built with \`${BUILD}\``);
	// A step begins at its dash, two columns before its keys; a job at its
	// name, two columns in.
	const dash = lines[run].indexOf('run:') - 2;
	let step = run;
	while (!(indent(lines[step]) === dash && lines[step][dash] === '-')) step--;
	let stepEnd = step + 1;
	while (stepEnd < lines.length && indent(lines[stepEnd]) > dash) stepEnd++;
	let job = step;
	while (indent(lines[job]) !== 2) job--;
	let jobEnd = job + 1;
	while (jobEnd < lines.length && indent(lines[jobEnd]) > 2) jobEnd++;
	return {
		commands: lines
			.slice(job + 1, stepEnd)
			.map((line) => RUN.exec(line))
			.filter((found) => found?.[1].length === dash + 2)
			.map((found) => /** @type {RegExpExecArray} */ (found)[2]),
		settings: {
			...settingsOf(lines, 0),
			...settingsOf(lines.slice(job + 1, jobEnd), 4),
			...settingsOf(lines.slice(step, stepEnd), dash + 2)
		}
	};
}

/**
 * The guide's recipe: what stands between cloning the tag and computing the CID.
 *
 * @param {string} guide
 */
function recipe(guide) {
	const lines = readFileSync(join(ROOT, guide), 'utf8').split('\n');
	const from = lines.findIndex((line) => line.startsWith('git clone --branch '));
	const to = lines.findIndex((line, i) => i > from && line.startsWith('ipfs add '));
	assert.ok(from !== -1 && to !== -1, `${guide} clones a tag and computes the CID`);
	return lines.slice(from + 1, to);
}

// deploy.yml sets one thing for the whole workflow and one at the build step.
// That a job's settings are seen too, and those of other jobs and later steps
// are not, is shown on a made-up workflow.
test('every setting the build step can see is found', () => {
	const workflow = [
		'env:',
		'  WHOLE_WORKFLOW: one',
		'jobs:',
		'  other:',
		'    env:',
		'      ANOTHER_JOB: no',
		'    steps:',
		'      - run: pnpm lint',
		'  publish:',
		'    env:',
		"      THIS_JOB: 'two'",
		'    steps:',
		'      - uses: actions/checkout@0123456789abcdef0123456789abcdef01234567 # v1.0.0',
		'      - run: pnpm install --frozen-lockfile',
		'      # what is published',
		'      - name: Build',
		'        env:',
		'          THIS_STEP: three',
		'        run: pnpm app:build',
		'      - name: Publish',
		'        env:',
		'          A_LATER_STEP: no',
		'        run: node publish.mjs'
	].join('\n');
	assert.deepEqual(releaseBuild(workflow), {
		commands: ['pnpm install --frozen-lockfile', 'pnpm app:build'],
		settings: { WHOLE_WORKFLOW: 'one', THIS_JOB: 'two', THIS_STEP: 'three' }
	});
});

// v0.6.0's guide said `pnpm app:build`. The release is built with
// VITE_PASSKEY_RP_ID, so whoever followed the guide got another CID than the
// one on the release page, from the same code.
test('the guide builds a release the way deploy.yml builds it', () => {
	const { commands, settings } = releaseBuild(deploy);
	const named = Object.entries(settings).filter(([name]) => !NOT_FOR_THE_BUILD.includes(name));
	for (const [name, value] of named) {
		// A value from the repository's settings: nobody else could build with it.
		assert.ok(!value.includes('${{'), `${name} has a value only this repository knows`);
	}
	const set = named
		.map(([name, value]) => `${name}=${value} `)
		.sort()
		.join('');
	const expected = commands.map((command) => (command === BUILD ? set + command : command));
	for (const guide of GUIDES) assert.deepEqual(recipe(guide), expected, guide);
});

test('what the guide leaves out, no file of the app names', () => {
	for (const name of NOT_FOR_THE_BUILD) {
		// Everything that ends up in the build: the app and the modules it bundles.
		const found = spawnSync('git', ['grep', '-l', '-F', name, '--', 'app', 'src'], {
			cwd: ROOT,
			encoding: 'utf8'
		});
		// git grep: 0 with matches, 1 without.
		assert.equal(
			found.status,
			1,
			`${name} is named in ${found.stdout.trim() || found.stderr.trim()}`
		);
	}
});
