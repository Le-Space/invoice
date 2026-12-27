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
//   - the CID a release published is signed by sign.yml, on main, after it
//     asked GitHub about the run that published; the deploy itself, which runs
//     on the tag, signs nothing; and the guide accepts that one signer.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	chmodSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	writeFileSync
} from 'node:fs';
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

// ── Signed releases ─────────────────────────────────────────────────────────
// A signature names the workflow file and the ref it ran from. deploy.yml runs
// on the release tag, and whoever may push a tag can put any deploy.yml behind
// one. So sign.yml signs, as it stands on main, and only what GitHub itself
// says about the run that published.

const sign = String(workflows.find((w) => w.name === 'sign.yml')?.text);
/** A workflow without its comment lines. @param {string} text */
const bare = (text) =>
	code(text)
		.map(({ line }) => line)
		.join('\n');
/**
 * One job of a workflow, without comments: from its name to the next job.
 *
 * @param {string} text
 * @param {string} name
 */
const jobOf = (text, name) =>
	new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)`).exec(bare(text))?.[1] ?? '';
/** What a job may do with its token. @param {string} job */
const permissionsOf = (job) =>
	(/(?:^|\n) {4}permissions:\n((?: {6}.*\n)+)/.exec(job)?.[1] ?? '')
		.split('\n')
		.map((line) => line.replace(/#.*$/, '').trim())
		.filter(Boolean);
/** The actions a job uses, without their commits. @param {string} job */
const actionsOf = (job) => [...job.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1].split('@')[0]);
/**
 * The shell of a step, as bash gets it.
 *
 * @param {string} text the workflow
 * @param {string} name the step's name
 */
function shellOf(text, name) {
	const script = new RegExp(
		`- name: ${name}\\n[\\s\\S]*?\\n {8}run: \\|\\n([\\s\\S]*?)(?=\\n {6}- |\\n*$)`
	).exec(text)?.[1];
	assert.ok(script, `the step "${name}" is there`);
	return script.replace(/^ {10}/gm, '');
}

const CID = 'bafybeib2qgvebfe2thdcc6sw6f2rytiyxevk6yjp2rsvdwq5udpmtpztlq';
const NOT_A_CID = ['', 'bafy', `${CID}a`, CID.toUpperCase(), `Qm${CID.slice(2)}`, `${CID}\n${CID}`];

test('the deploy signs nothing: it keeps the CID as a file of its run and starts sign.yml on main', () => {
	// The run is on the tag: nothing in it may ask for the identity a signature names.
	assert.ok(!/id-token|attestations|actions\/attest/.test(bare(deploy)));
	const job = jobOf(deploy, 'hand-over');
	// Only after the domain was linked: a test publish is not signed.
	assert.match(job, /(^|\n) {4}needs: \[publish, link-domain\]\n/);
	// It builds nothing, checks nothing out and holds no key.
	assert.deepEqual(permissionsOf(job), ['actions: write']);
	assert.equal(bare(deploy).match(/actions: write/g)?.length, 1);
	assert.deepEqual(actionsOf(job), ['actions/upload-artifact']);
	assert.ok(!/environment:|secrets\.|\b(pnpm|npm|npx|node)\b/.test(job));
	// The file sign.yml asks for, and nothing may be missing from it.
	assert.match(job, /\n {10}name: published-site\n {10}path: published\/cid\n/);
	assert.match(job, /\n {10}if-no-files-found: error\n/);
	// sign.yml as it stands on main, told the number of this run and nothing else.
	assert.ok(
		job.includes(
			'gh workflow run sign.yml -R "$GITHUB_REPOSITORY" --ref main -f run="$GITHUB_RUN_ID"'
		)
	);
	assert.equal(bare(deploy).match(/gh workflow run/g)?.length, 1);
});

test('the deploy hands over a CID and nothing else', () => {
	const script = shellOf(deploy, 'The CID, as a file of this run');
	/** @param {string} cid */
	const run = (cid) => {
		const cwd = mkdtempSync(join(tmpdir(), 'invoice-hand-over-'));
		const done = spawnSync('bash', ['-c', script], {
			cwd,
			env: { PATH: process.env.PATH ?? '', CID: cid },
			encoding: 'utf8'
		});
		const file = join(cwd, 'published/cid');
		return { status: done.status, kept: existsSync(file) ? readFileSync(file, 'utf8') : null };
	};
	// As `echo` writes it: the file the guide's reader makes from a CID.
	assert.deepEqual(run(CID), { status: 0, kept: `${CID}\n` });
	for (const cid of NOT_A_CID) assert.deepEqual(run(cid), { status: 1, kept: null }, cid);
});

test('sign.yml signs on main only, checks nothing out and holds no key', () => {
	// Started by a run or by hand, never by a push or a pull request.
	assert.match(bare(sign), /\non:\n {2}workflow_dispatch:\n {4}inputs:\n {6}run:\n/);
	assert.ok(
		!/\b(push|pull_request|pull_request_target|workflow_run|workflow_call|schedule|release):/.test(
			bare(sign)
		)
	);
	assert.match(bare(sign), /\npermissions: \{\}\n/);
	const job = jobOf(sign, 'sign');
	// From a branch it would be signed for as that branch's copy of the file.
	assert.match(job, /(^|\n) {4}if: github\.ref == 'refs\/heads\/main'\n/);
	// It reads, and it signs: it can write nothing to the repository.
	assert.deepEqual(permissionsOf(job), [
		'contents: read',
		'actions: read',
		'id-token: write',
		'attestations: write'
	]);
	assert.deepEqual(actionsOf(job), ['actions/attest']);
	assert.ok(!/actions\/checkout|environment:|secrets\.|\b(pnpm|npm|npx|node)\b/.test(job));
	// The one job of the one workflow that can sign.
	assert.deepEqual(
		[...bare(sign).matchAll(/\n {2}([a-z-]+):\n {4}/g)]
			.map((m) => m[1])
			.filter((n) => n !== 'workflow_dispatch'),
		['sign']
	);
	for (const { name, text } of workflows) {
		if (name !== 'sign.yml') assert.ok(!/id-token|attestations/.test(bare(text)), name);
	}
	// Who the signature names: this file, as it stands on main.
	assert.equal(
		settingsOf(bare(sign).split('\n'), 0).SIGNER,
		'https://github.com/Le-Space/invoice/.github/workflows/sign.yml@refs/heads/main'
	);
	// The same site as the deploy's.
	assert.equal(
		settingsOf(bare(sign).split('\n'), 0).SITE_DOMAIN,
		settingsOf(bare(deploy).split('\n'), 0).SITE_DOMAIN
	);
	// It checks what it signed with the guide's command: a release whose
	// signature the guide would not accept ends red.
	assert.ok(
		job.includes(
			`gh attestation verify cid.txt --repo "$GITHUB_REPOSITORY" --cert-identity "$SIGNER" --predicate-type "$STATEMENT" --bundle "$BUNDLE" --format json --jq '.[].verificationResult.statement.predicate'`
		)
	);
});

const REPO = 'Le-Space/invoice';
const COMMIT = '641afc60a48269eb30b074f07d85e7c665eeb033';
/**
 * What GitHub answers about run 777, by the path asked for: a run of deploy.yml
 * on v1.2.3, whose commit is on main, that kept a CID.
 */
const PUBLISHED = {
	[`repos/${REPO}/actions/runs/777`]: {
		path: '.github/workflows/deploy.yml',
		event: 'workflow_dispatch',
		head_branch: 'v1.2.3',
		head_sha: COMMIT,
		repository: { full_name: REPO },
		head_repository: { full_name: REPO }
	},
	[`repos/${REPO}/commits/refs/tags/v1.2.3`]: { sha: COMMIT },
	[`repos/${REPO}/compare/main...${COMMIT}`]: { status: 'behind' },
	'the file published/cid': `${CID}\n`
};

/**
 * A `gh` that answers from a file what the real one answers from GitHub, with
 * the filter it is given, and refuses every other question: a step that asks
 * something else, or for another run, fails here as it would there.
 */
const GH = `#!/usr/bin/env bash
set -eu
known() { jq -e --arg key "$1" 'has($key)' "$ANSWERS" > /dev/null; }
if [ "$#" = 4 ] && [ "$1" = api ] && [ "$3" = --jq ]; then
  known "$2" || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
  jq --arg key "$2" '.[$key]' "$ANSWERS" | jq -r "$4"
  exit
fi
if [ "$*" = "run download 777 -R ${REPO} -n published-site -D published" ]; then
  known 'the file published/cid' || { echo "no valid artifacts found to download" >&2; exit 1; }
  mkdir -p published
  jq -j '.["the file published/cid"]' "$ANSWERS" > published/cid
  exit
fi
echo "gh: not a question this test knows: $*" >&2
exit 2
`;

/**
 * sign.yml's step that decides what is signed, run against those answers.
 *
 * @param {Record<string, unknown>} answers
 * @param {string} [run]
 */
function whatIsSigned(answers, run = '777') {
	const cwd = mkdtempSync(join(tmpdir(), 'invoice-sign-'));
	const bin = mkdtempSync(join(tmpdir(), 'invoice-sign-bin-'));
	writeFileSync(join(bin, 'gh'), GH);
	// The step waits for a file that may still be on its way; the test does not.
	writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n');
	for (const tool of ['gh', 'sleep']) chmodSync(join(bin, tool), 0o755);
	const file = join(bin, 'answers.json');
	writeFileSync(file, JSON.stringify(answers));
	const output = join(bin, 'output');
	writeFileSync(output, '');
	const done = spawnSync('bash', ['-c', shellOf(sign, 'What is signed')], {
		cwd,
		env: {
			PATH: `${bin}:${process.env.PATH ?? ''}`,
			ANSWERS: file,
			RUN: run,
			GITHUB_REPOSITORY: REPO,
			GITHUB_SERVER_URL: 'https://github.com',
			GITHUB_OUTPUT: output,
			SITE_DOMAIN: settingsOf(bare(sign).split('\n'), 0).SITE_DOMAIN
		},
		encoding: 'utf8'
	});
	/** @param {string} name */
	const read = (name) =>
		existsSync(join(cwd, name)) ? readFileSync(join(cwd, name), 'utf8') : null;
	return {
		status: done.status,
		said: done.stdout + done.stderr,
		subject: read('rechnung-v1.2.3.cid'),
		statement: read('statement.json'),
		output: readFileSync(output, 'utf8').trim()
	};
}

test('a run of deploy.yml on a release tag, from a commit on main, is signed: its CID, version and commit', () => {
	const signed = whatIsSigned(PUBLISHED);
	assert.equal(signed.status, 0, signed.said);
	// The subject: the CID as `echo` writes it, which the guide's reader can make.
	assert.equal(signed.subject, `${CID}\n`);
	assert.deepEqual(JSON.parse(String(signed.statement)), {
		site: 'rechnung.le-space.de',
		version: 'v1.2.3',
		commit: COMMIT,
		cid: CID,
		run: `https://github.com/${REPO}/actions/runs/777`
	});
	assert.equal(signed.output, 'subject=rechnung-v1.2.3.cid');
	// A published release starts the deploy as well; and main may be that very commit.
	const run = `repos/${REPO}/actions/runs/777`;
	const state = `repos/${REPO}/compare/main...${COMMIT}`;
	for (const answers of [
		{ ...PUBLISHED, [run]: { ...PUBLISHED[run], event: 'release' } },
		{ ...PUBLISHED, [state]: { status: 'identical' } }
	]) {
		assert.equal(whatIsSigned(answers).status, 0);
	}
});

test('nothing else is signed', () => {
	const run = `repos/${REPO}/actions/runs/777`;
	const tag = `repos/${REPO}/commits/refs/tags/v1.2.3`;
	const state = `repos/${REPO}/compare/main...${COMMIT}`;
	/** @param {Record<string, unknown>} change */
	const otherRun = (change) => ({ ...PUBLISHED, [run]: { ...PUBLISHED[run], ...change } });
	/** @param {string} key */
	const without = (key) => Object.fromEntries(Object.entries(PUBLISHED).filter(([k]) => k !== key));
	/** What is refused, GitHub's answers, why, and the run asked for. @type {[string, Record<string, unknown>, RegExp, string?][]} */
	const cases = [
		['not the number of a run', PUBLISHED, /Not the number of a run/, '777 '],
		['two numbers', PUBLISHED, /Not the number of a run/, '777\n778'],
		['a run GitHub does not know', PUBLISHED, /Could not read run 778/, '778'],
		[
			'a run of another workflow',
			otherRun({ path: '.github/workflows/ci.yml' }),
			/not of deploy\.yml/
		],
		[
			'a pull request that changed deploy.yml',
			otherRun({ event: 'pull_request' }),
			/started by 'pull_request'/
		],
		[
			'code of a fork',
			otherRun({ head_repository: { full_name: 'someone/invoice' } }),
			/built code of 'someone\/invoice'/
		],
		['a fork that is gone', otherRun({ head_repository: null }), /built code of ''/],
		['a run on a branch', otherRun({ head_branch: 'main' }), /not run on a release tag: 'main'/],
		[
			'a tag that is no release',
			otherRun({ head_branch: 'v1.2.3-rc.1' }),
			/not run on a release tag: 'v1\.2\.3-rc\.1'/
		],
		['no ref at all', otherRun({ head_branch: null }), /not run on a release tag: ''/],
		['no commit', otherRun({ head_sha: null }), /names no commit/],
		['the tag is gone', without(tag), /Could not read the tag v1\.2\.3/],
		[
			'the tag was moved',
			{ ...PUBLISHED, [tag]: { sha: 'f'.repeat(40) } },
			/v1\.2\.3 names f{40}, run 777 built/
		],
		[
			'a commit main does not have',
			{ ...PUBLISHED, [state]: { status: 'ahead' } },
			/is not on main \(ahead\)/
		],
		[
			'a commit beside main',
			{ ...PUBLISHED, [state]: { status: 'diverged' } },
			/is not on main \(diverged\)/
		],
		['the run kept no CID', without('the file published/cid'), /kept no CID/],
		...NOT_A_CID.map(
			(cid) =>
				/** @type {[string, Record<string, unknown>, RegExp]} */ ([
					`the run kept ${JSON.stringify(cid)}`,
					{ ...PUBLISHED, 'the file published/cid': `${cid}\n` },
					/Not a CID/
				])
		)
	];
	for (const [what, answers, why, number] of cases) {
		const signed = whatIsSigned(answers, number);
		assert.equal(signed.status, 1, `${what}: ${signed.said}`);
		// For this reason, and not because a question went wrong on the way.
		assert.match(signed.said, why, what);
		assert.match(signed.said, /Not signing\./, what);
		assert.deepEqual([signed.subject, signed.statement, signed.output], [null, null, ''], what);
	}
});

test('the guide checks a signature with the signer and the statement sign.yml signs with', () => {
	const { SIGNER, STATEMENT } = settingsOf(bare(sign).split('\n'), 0);
	assert.ok(SIGNER && STATEMENT, 'sign.yml names who signs and what');
	for (const guide of GUIDES) {
		const text = readFileSync(join(ROOT, guide), 'utf8');
		const from = text.indexOf('gh attestation verify ');
		assert.notEqual(from, -1, `${guide} has the command`);
		// The command, its continued lines joined.
		const command = text.slice(from, text.indexOf('\n```', from)).replace(/\s*\\\n\s*/g, ' ');
		assert.equal(
			command,
			`gh attestation verify cid.txt --repo ${REPO} --cert-identity ${SIGNER} --predicate-type ${STATEMENT} --format json --jq '.[].verificationResult.statement.predicate'`,
			guide
		);
		// … on the file sign.yml signs: the CID as `echo` writes it.
		assert.match(text, /\necho "bafy…" > cid\.txt\n/, guide);
	}
});
