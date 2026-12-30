/**
 * The text blocks of an invoice, as Markdown the reader owns.
 *
 * The layout is drawn by `pdf.js` and stays where it is; what belongs to
 * whoever sends the invoice is the wording — the letter above the lines and the
 * closing under them. Those live in one small Markdown document that can be
 * edited in the app, downloaded, changed in any editor and uploaded again.
 *
 * Deliberately a subset: `## heading` opens a block, a blank line separates
 * paragraphs, `- ` makes a bullet, `**bold**` is bold. Anything else is left as
 * written rather than quietly reinterpreted — an invoice is not the place to
 * discover that a renderer has opinions.
 */

/** The blocks the invoice knows where to put. */
export const TEMPLATE_BLOCKS = ['intro', 'payment', 'closing'];

/**
 * What a heading may be called. The keys are what the document uses; the names
 * are what somebody writing German or English would actually type.
 */
/** @type {Record<string, string[]>} */
const HEADINGS = {
	intro: ['intro', 'anschreiben', 'einleitung', 'letter', 'opening'],
	// How to pay, in the classic layout (`presentation.js`); the letter layout
	// has a sentence of its own there, because its account follows it.
	payment: ['payment', 'zahlung', 'zahlungshinweis', 'zahlungsbedingungen', 'payment terms'],
	closing: ['closing', 'schluss', 'schlusstext', 'gruss', 'grussformel', 'sign-off']
};

/**
 * Split a template into its blocks.
 *
 * Text before the first heading belongs to `intro`, because that is what
 * somebody who deletes the headings and just writes a letter means.
 *
 * @param {string} markdown
 * @returns {{ blocks: Record<string, string>, unknown: string[] }}
 */
export function parseTemplate(markdown) {
	/** @type {Record<string, string>} */
	const blocks = {};
	/** @type {string[]} */
	const unknown = [];
	let current = 'intro';
	/** @type {string[]} */
	let buffer = [];

	const flush = () => {
		const text = buffer.join('\n').trim();
		// Text under a heading nobody knows is not printed: the editor says so
		// instead, which is the only way somebody finds out.
		if (text && !current.startsWith('unknown:')) {
			blocks[current] = blocks[current] ? `${blocks[current]}\n\n${text}` : text;
		}
		buffer = [];
	};

	for (const line of String(markdown ?? '').split(/\r?\n/)) {
		const heading = /^\s*#{1,6}\s+(.*?)\s*$/.exec(line);
		if (!heading) {
			buffer.push(line);
			continue;
		}
		flush();
		const name = heading[1].toLowerCase().replace(/[:.]+$/, '');
		const match = TEMPLATE_BLOCKS.find((block) => HEADINGS[block].includes(name));
		if (match) {
			current = match;
		} else {
			// A heading nobody knows is not silently dropped: it keeps its text
			// out of the invoice and is named, so the editor can say so.
			current = `unknown:${name}`;
			unknown.push(heading[1]);
		}
	}
	flush();

	return { blocks, unknown };
}

/**
 * The sentence an invoice paid on a chain adds to the letter, because a
 * payment on another network does not arrive. Placeholders, so it reads in the
 * invoice's own currency and network.
 */
const NETWORK_NOTICE = {
	de: 'Zahlbar in **{{waehrung}}** im Netzwerk **{{netzwerk}}** – eine Zahlung in einem anderen Netzwerk kommt bei uns nicht an.',
	en: 'Payable in **{{currency}}** on the **{{network}}** network – a payment on any other network does not reach us.'
};

/**
 * The letter an invoice gets when nobody wrote one: a greeting, one sentence
 * that says what follows, and a closing with the contact person or the
 * company. A Storno says what it takes back instead.
 */
const DEFAULT_LETTER = {
	de: {
		intro:
			'Sehr geehrte Damen und Herren,\n\nvielen Dank für Ihren Auftrag. Wir berechnen Ihnen die folgenden Leistungen:',
		cancellation:
			'Sehr geehrte Damen und Herren,\n\nhiermit stornieren wir die Rechnung {{storniert}} in voller Höhe.',
		closing:
			'Bei Fragen zu dieser Rechnung sind wir gern für Sie da.\n\nMit freundlichen Grüßen\n{{absender}}'
	},
	en: {
		intro:
			'Dear Sir or Madam,\n\nThank you for your order. We are pleased to invoice you for the following:',
		cancellation: 'Dear Sir or Madam,\n\nWe hereby cancel invoice {{cancels}} in full.',
		closing:
			'If you have any questions about this invoice, please do not hesitate to contact us.\n\nKind regards\n{{sender}}'
	}
};

/**
 * The letter of an invoice nobody wrote one for, in its language.
 *
 * @param {'de' | 'en'} language
 * @param {{ cancels?: string | null, issuer?: any }} invoice
 * @returns {string} a template, as `parseTemplate` reads it
 */
export function defaultTemplate(language, invoice) {
	const letter = DEFAULT_LETTER[language] ?? DEFAULT_LETTER.de;
	const headings = BLOCK_HEADINGS[language] ?? BLOCK_HEADINGS.de;
	const sender =
		String(invoice?.issuer?.contactName ?? '').trim() || String(invoice?.issuer?.name ?? '').trim();
	const fill = (/** @type {string} */ text) =>
		text
			.replace(/\{\{(storniert|cancels)\}\}/g, String(invoice?.cancels ?? ''))
			.replace(/\{\{(absender|sender)\}\}/g, sender);
	return [
		`## ${headings.intro}`,
		'',
		fill(invoice?.cancels ? letter.cancellation : letter.intro),
		'',
		`## ${headings.closing}`,
		'',
		fill(letter.closing).trimEnd(),
		''
	].join('\n');
}

/** The headings a template is written back with. */
const BLOCK_HEADINGS = {
	de: { intro: 'Anschreiben', payment: 'Zahlung', closing: 'Schluss' },
	en: { intro: 'Letter', payment: 'Payment', closing: 'Closing' }
};

/**
 * The wording an invoice is issued with: the reader's own template, and, for
 * an invoice paid on a chain, one sentence more at the end of its letter that
 * says in which currency and on which network to pay. Without a letter of its
 * own, that sentence is the letter.
 *
 * A template that already names the network keeps its own wording, and a
 * Storno, which nobody pays, gets no such sentence. Only the blocks the
 * invoice prints are written back; text under a heading nobody knows was
 * never printed and stays out.
 *
 * @param {string} markdown the reader's template
 * @param {{ network?: string | null, cancels?: string | null }} invoice
 * @param {{ language?: 'de' | 'en' }} [options]
 * @returns {string}
 */
export function withNetworkNotice(markdown, invoice, { language = 'de' } = {}) {
	const own = String(markdown ?? '');
	if (!invoice?.network || invoice.cancels || /\{\{\s*(netzwerk|network)\s*\}\}/.test(own)) {
		return own;
	}
	const { blocks } = parseTemplate(own);
	const headings = BLOCK_HEADINGS[language] ?? BLOCK_HEADINGS.de;
	const notice = NETWORK_NOTICE[language] ?? NETWORK_NOTICE.de;
	const lines = [
		`## ${headings.intro}`,
		'',
		blocks.intro ? `${blocks.intro}\n\n${notice}` : notice
	];
	if (blocks.payment) lines.push('', `## ${headings.payment}`, '', blocks.payment);
	if (blocks.closing) lines.push('', `## ${headings.closing}`, '', blocks.closing);
	return `${lines.join('\n')}\n`;
}

/**
 * The placeholders an editor offers, in the names somebody writing that
 * language reaches for. Every one of them is filled in from the invoice
 * (`templateContext`); the umlaut spellings (`fällig`, `währung`,
 * `geschäftsführer`) work too and are left out here only to keep the list short.
 */
export const TEMPLATE_PLACEHOLDERS = Object.freeze({
	de: Object.freeze([
		'nummer',
		'datum',
		'faellig',
		'betrag',
		'waehrung',
		'netzwerk',
		'adresse',
		'kunde.name',
		'kunde.anschrift',
		'kunde.ustid',
		'aussteller.name',
		'aussteller.anschrift',
		'aussteller.geschaeftsfuehrer',
		'aussteller.email',
		'aussteller.telefon',
		'aussteller.web',
		'aussteller.bank',
		'aussteller.iban',
		'aussteller.bic'
	]),
	en: Object.freeze([
		'number',
		'date',
		'due',
		'amount',
		'currency',
		'network',
		'payTo',
		'customer.name',
		'customer.address',
		'customer.vatId',
		'issuer.name',
		'issuer.address',
		'issuer.managingDirector',
		'issuer.email',
		'issuer.phone',
		'issuer.web',
		'issuer.bank',
		'issuer.iban',
		'issuer.bic'
	])
});

/** `{{ name }}`, with dots for nesting and German letters allowed. */
const PLACEHOLDER = /\{\{\s*([\w.äöüÄÖÜß]+)\s*\}\}/g;

/**
 * The placeholders in a template that no invoice can fill, each named once.
 * They stay standing on the invoice (`fillPlaceholders`), so an editor says so
 * before anything is issued.
 *
 * @param {string} markdown
 * @returns {string[]}
 */
export function unknownPlaceholders(markdown) {
	/** @type {Set<string>} */
	const known = new Set();
	/** @param {any} node @param {string} prefix */
	const walk = (node, prefix) => {
		for (const [key, value] of Object.entries(node)) {
			const name = prefix ? `${prefix}.${key}` : key;
			if (value !== null && typeof value === 'object') walk(value, name);
			else known.add(name);
		}
	};
	walk(templateContext({ totals: [], meta: [], number: '' }, {}), '');
	const named = [...String(markdown ?? '').matchAll(PLACEHOLDER)].map((match) => match[1]);
	return [...new Set(named.filter((name) => !known.has(name)))];
}

/**
 * The values a template may refer to, under German and English names.
 *
 * @param {any} model the document model
 * @param {any} invoice the issued invoice
 */
export function templateContext(model, invoice) {
	const issuer = invoice.issuer ?? {};
	const customer = invoice.customer ?? {};
	const register = issuer.register ?? {};
	const bank = issuer.bank ?? {};
	const total = model.totals.find((/** @type {any} */ row) => row.due) ?? { value: '' };
	const meta = Object.fromEntries(model.meta);

	const values = {
		number: model.number,
		date: meta[Object.keys(meta)[0]] ?? '',
		due: model.meta.find((/** @type {any} */ pair) => /f(ä|ae)llig|due/i.test(pair[0]))?.[1] ?? '',
		amount: total.value,
		currency: invoice.currency ?? 'EUR',
		/** The chain a crypto invoice is paid on, and the address it is paid to. */
		network: model.payCode?.network ?? '',
		payTo: model.payCode?.to ?? '',
		customer: {
			name: customer.name ?? '',
			address: (customer.address ?? '').replace(/\n/g, ', '),
			vatId: customer.vatId ?? ''
		},
		issuer: {
			name: issuer.name ?? '',
			address: (issuer.address ?? '').replace(/\n/g, ', '),
			managingDirector: register.managingDirector ?? '',
			email: issuer.email ?? '',
			phone: issuer.phone ?? '',
			web: issuer.web ?? '',
			bank: bank.name ?? '',
			iban: bank.iban ?? '',
			bic: bank.bic ?? ''
		}
	};

	// The same values, under the names somebody writing German reaches for.
	return {
		...values,
		nummer: values.number,
		datum: values.date,
		faellig: values.due,
		fällig: values.due,
		betrag: values.amount,
		waehrung: values.currency,
		währung: values.currency,
		netzwerk: values.network,
		adresse: values.payTo,
		kunde: {
			name: values.customer.name,
			anschrift: values.customer.address,
			ustid: values.customer.vatId
		},
		aussteller: {
			name: values.issuer.name,
			anschrift: values.issuer.address,
			geschaeftsfuehrer: values.issuer.managingDirector,
			geschäftsführer: values.issuer.managingDirector,
			email: values.issuer.email,
			telefon: values.issuer.phone,
			web: values.issuer.web,
			bank: values.issuer.bank,
			iban: values.issuer.iban,
			bic: values.issuer.bic
		}
	};
}

/**
 * Fill `{{placeholders}}` in, and say which ones nobody could.
 *
 * An unknown placeholder is left standing rather than blanked: a gap in an
 * invoice is invisible, `{{kunde.nmae}}` is not.
 *
 * @param {string} text
 * @param {any} context
 * @returns {{ text: string, missing: string[] }}
 */
export function fillPlaceholders(text, context) {
	/** @type {string[]} */
	const missing = [];
	const filled = String(text ?? '').replace(/\{\{\s*([\w.äöüÄÖÜß]+)\s*\}\}/g, (whole, path) => {
		const value = String(path)
			.split('.')
			.reduce((node, part) => (node == null ? undefined : node[part]), context);
		if (value === undefined || value === null || value === '') {
			missing.push(path);
			return whole;
		}
		return String(value);
	});
	return { text: filled, missing };
}

/**
 * A block as lines a renderer can draw: paragraphs and bullets, each with the
 * bold runs already marked.
 *
 * @param {string} markdown
 * @returns {{ kind: 'paragraph' | 'bullet', runs: { text: string, bold: boolean }[] }[]}
 */
export function renderBlock(markdown) {
	/** @type {{ kind: 'paragraph' | 'bullet', runs: { text: string, bold: boolean }[], gap?: true }[]} */
	const out = [];
	/** @type {string[]} */
	let paragraph = [];
	// A blank line before the next item: it starts a new paragraph, and a
	// renderer that keeps the space (layout 2) sets it apart.
	let blank = false;
	/** @param {{ kind: 'paragraph' | 'bullet', runs: { text: string, bold: boolean }[] }} item */
	const push = (item) => {
		out.push(blank && out.length > 0 ? { ...item, gap: true } : item);
		blank = false;
	};

	const flush = () => {
		const text = paragraph.join(' ').trim();
		if (text) push({ kind: 'paragraph', runs: inlineRuns(text) });
		paragraph = [];
	};

	for (const line of String(markdown ?? '').split(/\r?\n/)) {
		const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
		if (bullet) {
			flush();
			push({ kind: 'bullet', runs: inlineRuns(bullet[1]) });
			continue;
		}
		if (line.trim() === '') {
			flush();
			blank = true;
			continue;
		}
		// A line break somebody typed is a line break. Strict Markdown would
		// join these into one paragraph, which turns a sign-off into "Mit
		// freundlichen Grüßen Erika Mustermann" — and nobody typing a letter means
		// that. This is how the editors people actually use behave.
		paragraph.push(line.trim());
		flush();
	}
	flush();
	return out;
}

/**
 * Split a line into bold and plain runs.
 *
 * @param {string} text
 * @returns {{ text: string, bold: boolean }[]}
 */
function inlineRuns(text) {
	/** @type {{ text: string, bold: boolean }[]} */
	const runs = [];
	const pattern = /\*\*(.+?)\*\*/g;
	let last = 0;
	for (const match of text.matchAll(pattern)) {
		const index = match.index ?? 0;
		if (index > last) runs.push({ text: text.slice(last, index), bold: false });
		runs.push({ text: match[1], bold: true });
		last = index + match[0].length;
	}
	if (last < text.length) runs.push({ text: text.slice(last), bold: false });
	return runs.filter((run) => run.text !== '');
}
