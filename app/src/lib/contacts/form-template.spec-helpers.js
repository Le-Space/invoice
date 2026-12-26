// Ported from NiKrause/deContact (src/lib/forms/form-template.js) at 597e89a
// and published here under AGPL-3.0-or-later by its author. Changed: only the
// checks of a template, its file and its CID; no form values, no intro, no
// languages, and no country list.
//
// A form template's rules (Le-Space/ucep-spec, extensions/contacts.md, "Form
// templates"), as an address book checks them before it adds a template: the
// specs check this app's billing template with them, and the fake address book
// refuses a file that breaks them, as deContact does. form-template.spec.js
// runs them against the spec's test vectors (form-templates-v1.json).

import { CID } from 'multiformats/cid';
import { base32 } from 'multiformats/bases/base32';
import { sha256 } from 'multiformats/hashes/sha2';

/** the largest template file */
export const MAX_TEMPLATE_BYTES = 32 * 1024;

/** the multicodecs a template's CID may name: json and raw */
const CODECS = Object.freeze({ json: 0x0200, raw: 0x55 });
const SHA2_256 = 0x12;

/** the card's fields a form may ask for */
export const FORM_FIELDS = Object.freeze([
	'name',
	'organization',
	'title',
	'street',
	'postalCode',
	'city',
	'region',
	'country',
	'email',
	'phone'
]);

const MAX_EXTRAS = 10;
const FONTS = Object.freeze(['sans-serif', 'serif', 'rounded', 'monospace']);
const LANG = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$/;
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const KEY = /^[a-z][a-z0-9-]{0,39}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;

/** A template, a file or a CID that breaks a rule: which one, and where. */
export class TemplateRefused extends Error {
	/** @param {string} rule @param {string} at a JSON Pointer, '' for the whole */
	constructor(rule, at) {
		super(`${rule}${at ? ` at ${at}` : ''}`);
		this.name = 'TemplateRefused';
		this.rule = rule;
		this.at = at;
	}
}

/** @param {string} rule @param {string} at @returns {never} */
const fail = (rule, at) => {
	throw new TemplateRefused(rule, at);
};

/** @param {unknown} value @returns {value is Record<string, any>} */
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @param {object} obj @param {string} key */
const has = (obj, key) => Object.hasOwn(obj, key);
/** characters as the spec counts them: code points @param {string} text */
const chars = (text) => [...text].length;
/** @param {string} text */
const wellFormed = (text) => !/\p{Cs}/u.test(text);

/**
 * The bytes of a template's block: at most 32 KiB of UTF-8 without a byte
 * order mark, holding JSON.
 *
 * @param {Uint8Array} bytes
 * @returns {unknown}
 */
export function readTemplateFile(bytes) {
	if (bytes.length > MAX_TEMPLATE_BYTES) fail('file-too-large', '');
	let text = '';
	try {
		text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
	} catch {
		fail('file-not-utf8', '');
	}
	if (text.startsWith('\uFEFF')) fail('file-byte-order-mark', '');
	try {
		return JSON.parse(text);
	} catch {
		return fail('file-not-json', '');
	}
}

/**
 * A template's CID as an app gives it: CIDv1 in lower-case base32, the json
 * or raw codec, SHA-256.
 *
 * @param {unknown} text
 * @returns {CID}
 */
export function parseTemplateCid(text) {
	if (typeof text !== 'string' || !/^b[a-z2-7]+$/.test(text)) fail('cid-not-base32', '');
	let cid;
	try {
		cid = CID.parse(text, base32);
	} catch {
		return fail('cid-not-base32', '');
	}
	if (cid.version !== 1) fail('cid-version', '');
	if (cid.code !== CODECS.json && cid.code !== CODECS.raw) fail('cid-codec', '');
	if (cid.multihash.code !== SHA2_256 || cid.multihash.size !== 32) fail('cid-hash', '');
	return cid;
}

/**
 * The block is the one its CID names, as a whole.
 *
 * @param {string} text the CID
 * @param {Uint8Array} bytes the block
 */
export async function checkTemplateCid(text, bytes) {
	const cid = parseTemplateCid(text);
	const digest = await sha256.digest(bytes);
	const expected = cid.multihash.digest;
	if (digest.digest.length !== expected.length || digest.digest.some((b, i) => b !== expected[i])) {
		fail('cid-mismatch', '');
	}
}

/**
 * The CID of a template file as an address book makes it when its person adds
 * the file (deContact: `templateCidOf`), and as an app asks with: json codec.
 *
 * @param {Uint8Array} bytes
 * @returns {Promise<string>}
 */
export async function templateCidOf(bytes) {
	return CID.createV1(CODECS.json, await sha256.digest(bytes)).toString(base32);
}

/** @param {any} obj @param {string} at @param {string[]} required @param {string[]} [optional] */
function members(obj, at, required, optional = []) {
	if (!isObject(obj)) fail('wrong-type', at);
	for (const key of Object.keys(obj)) {
		if (!required.includes(key) && !optional.includes(key)) fail('unknown-member', `${at}/${key}`);
	}
	for (const key of required) if (!has(obj, key)) fail('missing-member', `${at}/${key}`);
}

/** @param {unknown} value @param {string} at @param {number} max */
function string(value, at, max) {
	if (typeof value !== 'string') fail('wrong-type', at);
	if (!wellFormed(value)) fail('string-lone-surrogate', at);
	if (CONTROL.test(value)) fail('string-control-character', at);
	const trimmed = value.trim();
	if (trimmed === '') fail('string-empty', at);
	if (chars(trimmed) > max) fail('string-too-long', at);
}

/** @param {unknown} value @param {string} at @param {number} max @param {string} lang */
function text(value, at, max, lang) {
	if (!isObject(value)) fail('wrong-type', at);
	const tags = Object.keys(value);
	if (tags.length > 10) fail('text-too-many-languages', at);
	for (const tag of tags) {
		if (!LANG.test(tag)) fail('language-tag-malformed', `${at}/${tag}`);
		string(value[tag], `${at}/${tag}`, max);
	}
	if (!has(value, lang)) fail('text-missing-default-language', at);
}

/**
 * A pattern as HTML's pattern attribute takes it: it compiles on its own and
 * anchored, with the `v` flag.
 *
 * @param {string} pattern
 */
export function patternCompiles(pattern) {
	try {
		new RegExp(pattern, 'v');
		new RegExp(`^(?:${pattern})$`, 'v');
		return true;
	} catch {
		return false;
	}
}

/** @param {unknown} value @param {string} at */
function httpsUrl(value, at) {
	string(value, at, 200);
	let parsed;
	try {
		parsed = new URL(/** @type {string} */ (value));
	} catch {
		return fail('url-malformed', at);
	}
	if (parsed.protocol !== 'https:') fail('url-not-https', at);
	if (parsed.hostname === '') fail('url-malformed', at);
	if (parsed.username !== '' || parsed.password !== '') fail('url-credentials', at);
}

/** relative luminance, WCAG 2.2 @param {string} hex */
function luminance(hex) {
	const n = parseInt(hex.slice(1), 16);
	const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((c) => {
		const s = c / 255;
		return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** the contrast ratio of two colours, unrounded @param {string} a @param {string} b */
function contrast(a, b) {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

/**
 * A parsed template, against every rule of the format.
 *
 * @param {unknown} template
 * @returns {{ template: any, font: string | null }} font: the type face the
 *   form uses, null for the address book's own look
 */
export function checkTemplate(template) {
	const t = /** @type {any} */ (template);
	members(t, '', ['v', 'kind', 'lang', 'name', 'fields', 'texts'], ['extras', 'look']);
	if (t.v !== 1) fail('v-unknown', '/v');
	if (t.kind !== 'form-template') fail('kind-unknown', '/kind');
	if (typeof t.lang !== 'string' || !LANG.test(t.lang)) fail('language-tag-malformed', '/lang');
	const lang = t.lang;
	text(t.name, '/name', 60, lang);

	if (!Array.isArray(t.fields)) fail('wrong-type', '/fields');
	const seen = new Set();
	t.fields.forEach((/** @type {any} */ f, /** @type {number} */ i) => {
		const at = `/fields/${i}`;
		members(f, at, ['field', 'required']);
		if (!FORM_FIELDS.includes(f.field)) fail('field-unknown', `${at}/field`);
		if (seen.has(f.field)) fail('field-twice', `${at}/field`);
		seen.add(f.field);
		if (typeof f.required !== 'boolean') fail('wrong-type', `${at}/required`);
	});
	if (
		!t.fields.some(
			(/** @type {any} */ f) => (f.field === 'name' || f.field === 'organization') && f.required
		)
	) {
		fail('no-required-name-or-organization', '/fields');
	}

	if (has(t, 'extras')) {
		if (!Array.isArray(t.extras)) fail('wrong-type', '/extras');
		if (t.extras.length > MAX_EXTRAS) fail('extras-too-many', '/extras');
		const keys = new Set();
		t.extras.forEach((/** @type {any} */ x, /** @type {number} */ i) => {
			const at = `/extras/${i}`;
			members(x, at, ['key', 'kind', 'required', 'label'], ['pattern', 'hint']);
			if (typeof x.key !== 'string' || !KEY.test(x.key)) fail('extra-key-malformed', `${at}/key`);
			if (FORM_FIELDS.includes(x.key)) fail('extra-key-is-a-field', `${at}/key`);
			if (keys.has(x.key)) fail('extra-key-twice', `${at}/key`);
			keys.add(x.key);
			if (x.kind !== 'text' && x.kind !== 'email') fail('extra-kind-unknown', `${at}/kind`);
			if (typeof x.required !== 'boolean') fail('wrong-type', `${at}/required`);
			text(x.label, `${at}/label`, 60, lang);
			if (has(x, 'pattern')) {
				if (x.kind !== 'text') fail('pattern-not-for-email', `${at}/pattern`);
				string(x.pattern, `${at}/pattern`, 100);
				if (!patternCompiles(x.pattern)) fail('pattern-does-not-compile', `${at}/pattern`);
			}
			if (has(x, 'hint')) text(x.hint, `${at}/hint`, 100, lang);
		});
	}

	members(t.texts, '/texts', ['title', 'intro', 'button']);
	text(t.texts.title, '/texts/title', 80, lang);
	text(t.texts.intro, '/texts/intro', 300, lang);
	text(t.texts.button, '/texts/button', 30, lang);

	let font = null;
	if (has(t, 'look')) {
		members(t.look, '/look', [], ['colors', 'font', 'footer']);
		if (has(t.look, 'colors')) {
			const c = t.look.colors;
			members(c, '/look/colors', ['background', 'text', 'accent']);
			for (const key of ['background', 'text', 'accent']) {
				if (typeof c[key] !== 'string' || !HEX.test(c[key])) {
					fail('color-malformed', `/look/colors/${key}`);
				}
			}
			if (contrast(c.text, c.background) < 4.5) fail('contrast-too-low', '/look/colors/text');
			if (contrast(c.accent, c.background) < 4.5) fail('contrast-too-low', '/look/colors/accent');
		}
		if (has(t.look, 'font')) {
			if (typeof t.look.font !== 'string') fail('wrong-type', '/look/font');
			font = FONTS.includes(t.look.font) ? t.look.font : 'sans-serif';
		}
		if (has(t.look, 'footer')) {
			const f = t.look.footer;
			members(f, '/look/footer', [], ['text', 'link']);
			if (!has(f, 'text') && !has(f, 'link')) fail('footer-empty', '/look/footer');
			if (has(f, 'text')) text(f.text, '/look/footer/text', 120, lang);
			if (has(f, 'link')) {
				members(f.link, '/look/footer/link', ['label', 'url']);
				text(f.link.label, '/look/footer/link/label', 40, lang);
				httpsUrl(f.link.url, '/look/footer/link/url');
			}
		}
	}
	return { template: t, font };
}

/**
 * A template file for its CID: the CID, the bytes, the format.
 *
 * @param {string} cid
 * @param {Uint8Array} bytes
 */
export async function readTemplate(cid, bytes) {
	if (bytes.length > MAX_TEMPLATE_BYTES) fail('file-too-large', '');
	await checkTemplateCid(cid, bytes);
	return checkTemplate(readTemplateFile(bytes));
}
