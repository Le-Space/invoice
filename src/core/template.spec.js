import { describe, expect, it } from 'vitest';
import de from '../i18n/de.json';
import { documentModel } from './document.js';
import { labelsFrom } from './labels.spec-helpers.js';
import { draftProblems, emptyDraft, emptyLine, issue, setCurrency } from './records.js';
import {
	TEMPLATE_BLOCKS,
	fillPlaceholders,
	parseTemplate,
	renderBlock,
	TEMPLATE_PLACEHOLDERS,
	templateContext,
	unknownPlaceholders,
	withNetworkNotice
} from './template.js';

describe('parseTemplate', () => {
	it('splits a document into the blocks the invoice knows', () => {
		const { blocks } = parseTemplate(
			'## Anschreiben\nSehr geehrte Damen und Herren,\n\n## Zahlung\nBitte bis {{faellig}}.\n\n## Schluss\nMit freundlichen Grüßen'
		);
		expect(Object.keys(blocks).sort()).toEqual(TEMPLATE_BLOCKS.slice().sort());
		expect(blocks.intro).toBe('Sehr geehrte Damen und Herren,');
		expect(blocks.payment).toBe('Bitte bis {{faellig}}.');
		expect(blocks.closing).toBe('Mit freundlichen Grüßen');
	});

	it('takes the English headings too, and ignores case and punctuation', () => {
		const { blocks } = parseTemplate('# Letter:\nDear Sir or Madam\n### SIGN-OFF\nKind regards');
		expect(blocks.intro).toBe('Dear Sir or Madam');
		expect(blocks.closing).toBe('Kind regards');
	});

	it('treats a document without headings as the letter', () => {
		// Somebody deletes the headings and writes. That is a letter, not nothing.
		const { blocks } = parseTemplate('Guten Tag,\n\nanbei die Rechnung.');
		expect(blocks.intro).toBe('Guten Tag,\n\nanbei die Rechnung.');
	});

	it('names a heading it does not know rather than swallowing its text', () => {
		const { blocks, unknown } = parseTemplate('## Anschreiben\nHallo\n\n## Mahnung\nBitte zahlen');
		expect(unknown).toEqual(['Mahnung']);
		expect(blocks.intro).toBe('Hallo');
		expect(Object.values(blocks)).not.toContain('Bitte zahlen');
	});
});

describe('fillPlaceholders', () => {
	const context = {
		nummer: '2026-48213-001',
		kunde: { name: 'Stromwerk Test AG' },
		aussteller: { geschaeftsfuehrer: 'Erika Mustermann' }
	};

	it('fills in what it knows, in German or English spelling', () => {
		const { text } = fillPlaceholders(
			'Rechnung {{nummer}} für {{kunde.name}}, {{ aussteller.geschaeftsfuehrer }}',
			context
		);
		expect(text).toBe('Rechnung 2026-48213-001 für Stromwerk Test AG, Erika Mustermann');
	});

	it('leaves a typo standing and reports it', () => {
		// A blank space in an invoice is invisible; {{kunde.nmae}} is not.
		const { text, missing } = fillPlaceholders('Guten Tag {{kunde.nmae}}', context);
		expect(text).toBe('Guten Tag {{kunde.nmae}}');
		expect(missing).toEqual(['kunde.nmae']);
	});
});

describe('templateContext', () => {
	it('offers the invoice’s own figures under both languages’ names', () => {
		const model = {
			number: '2026-48213-001',
			meta: [
				['Rechnungsdatum', '24.09.2026'],
				['Fälligkeitsdatum', '08.10.2026']
			],
			totals: [{ label: 'Zu zahlender Betrag EUR', value: '1.190,00', due: true }]
		};
		const invoice = {
			customer: {
				name: 'Stromwerk Test AG',
				address: 'Beispielweg 2\n54321 Beispielstadt',
				vatId: ''
			},
			issuer: {
				name: 'Wolkenfabrik UG',
				register: { managingDirector: 'Erika Mustermann' },
				bank: {}
			}
		};
		const context = templateContext(model, invoice);
		expect(context.nummer).toBe('2026-48213-001');
		expect(context.number).toBe('2026-48213-001');
		expect(context.betrag).toBe('1.190,00');
		expect(context.faellig).toBe('08.10.2026');
		expect(context.kunde.anschrift).toBe('Beispielweg 2, 54321 Beispielstadt');
		expect(context.aussteller.geschaeftsfuehrer).toBe('Erika Mustermann');
	});
});

describe('renderBlock', () => {
	it('makes paragraphs and bullets, and marks what is bold', () => {
		expect(renderBlock('Ein **wichtiger** Satz.\n\n- erster Punkt\n- zweiter')).toEqual([
			{
				kind: 'paragraph',
				runs: [
					{ text: 'Ein ', bold: false },
					{ text: 'wichtiger', bold: true },
					{ text: ' Satz.', bold: false }
				]
			},
			// After the blank line: set apart where the layout keeps it (layout 2).
			{ kind: 'bullet', runs: [{ text: 'erster Punkt', bold: false }], gap: true },
			{ kind: 'bullet', runs: [{ text: 'zweiter', bold: false }] }
		]);
	});

	it('marks the paragraph after a blank line, and only that one', () => {
		const items = renderBlock(
			'\nSehr geehrte Damen und Herren,\n\nvielen Dank.\nZweite Zeile.\n\n\nGruß'
		);
		expect(items.map((item) => [item.runs[0].text, item.gap ?? false])).toEqual([
			['Sehr geehrte Damen und Herren,', false],
			['vielen Dank.', true],
			['Zweite Zeile.', false],
			['Gruß', true]
		]);
	});

	it('keeps a line break somebody typed', () => {
		// Strict Markdown would join these two, which turns "Mit freundlichen
		// Grüßen / Erika Mustermann" into one line. Nobody writing a letter means that.
		const lines = renderBlock('Mit freundlichen Grüßen\nErika Mustermann');
		expect(lines.map((item) => item.runs[0].text)).toEqual([
			'Mit freundlichen Grüßen',
			'Erika Mustermann'
		]);
	});

	it('is empty for an empty block', () => {
		expect(renderBlock('')).toEqual([]);
		expect(renderBlock('   \n\n  ')).toEqual([]);
	});
});

describe('withNetworkNotice', () => {
	const LETTER =
		'## Anschreiben\n\nSehr geehrte Damen und Herren,\n\nanbei unsere Rechnung.\n\n## Schluss\n\nMit freundlichen Grüßen';
	const NOTICE =
		'Zahlbar in **{{waehrung}}** im Netzwerk **{{netzwerk}}** – eine Zahlung in einem anderen Netzwerk kommt bei uns nicht an.';

	it('adds the currency and the network at the end of the letter, and keeps the closing', () => {
		const { blocks, unknown } = parseTemplate(withNetworkNotice(LETTER, { network: 'base' }));
		expect(unknown).toEqual([]);
		expect(blocks.intro).toBe(
			`Sehr geehrte Damen und Herren,\n\nanbei unsere Rechnung.\n\n${NOTICE}`
		);
		expect(blocks.closing).toBe('Mit freundlichen Grüßen');
	});

	it('makes the sentence the letter when there is none', () => {
		const { blocks } = parseTemplate(withNetworkNotice('', { network: 'bitcoin' }));
		expect(blocks).toEqual({ intro: NOTICE });
	});

	it('writes English with English headings', () => {
		const { blocks } = parseTemplate(
			withNetworkNotice('Dear Sir or Madam,', { network: 'ethereum' }, { language: 'en' })
		);
		expect(blocks.intro).toBe(
			'Dear Sir or Madam,\n\nPayable in **{{currency}}** on the **{{network}}** network – a payment on any other network does not reach us.'
		);
	});

	it('leaves the template as it is for euros, for a Storno, and where it names the network itself', () => {
		expect(withNetworkNotice(LETTER, { network: null })).toBe(LETTER);
		expect(withNetworkNotice(LETTER, {})).toBe(LETTER);
		expect(withNetworkNotice(LETTER, { network: 'base', cancels: '2026-00000-001' })).toBe(LETTER);
		const own = 'Bitte zahlen Sie im Netzwerk {{ netzwerk }}.';
		expect(withNetworkNotice(own, { network: 'base' })).toBe(own);
		expect(withNetworkNotice('Pay on {{network}}.', { network: 'base' })).toBe(
			'Pay on {{network}}.'
		);
	});
});

describe('an invoice paid on a chain', () => {
	// Test vectors of BIP-173 and EIP-55.
	const ISSUER = {
		name: 'Wolkenfabrik Hosting UG',
		address: 'Musterstraße 1\n12345 Musterstadt',
		crypto: {
			btc: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
			eth: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
		}
	};
	const CUSTOMER = {
		name: 'Stromwerk Test AG',
		address: 'Beispielweg 2\n54321 Beispielstadt',
		vatId: 'NL000000000B01'
	};
	/** @param {any} invoice */
	const letterOf = (invoice) =>
		documentModel(invoice, labelsFrom(de)).intro.map((/** @type {any} */ block) =>
			block.runs.map((/** @type {any} */ run) => run.text).join('')
		);

	it('says the currency and the network in its letter, and is paid to the address on that network', () => {
		const draft = {
			...setCurrency(emptyDraft({ issueDate: '2026-09-24' }), 'USDC'),
			network: 'base',
			customer: CUSTOMER,
			taxMode: /** @type {const} */ ('reverse-charge'),
			lines: [emptyLine({ description: 'Beratung', quantity: 2, unitPrice: '50000000' })]
		};
		expect(draftProblems(draft, { issuer: ISSUER })).toEqual([]);
		const invoice = issue(draft, {
			number: '2026-00000-001',
			issuer: ISSUER,
			issuedBy: 'did',
			template: withNetworkNotice('## Anschreiben\n\nGuten Tag,', draft)
		});
		const model = documentModel(invoice, labelsFrom(de));
		expect(model.missingPlaceholders).toEqual([]);
		expect(letterOf(invoice)).toEqual([
			'Guten Tag,',
			'Zahlbar in USDC im Netzwerk Base – eine Zahlung in einem anderen Netzwerk kommt bei uns nicht an.'
		]);
		expect(model.payCode?.payload).toMatch(
			/^ethereum:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913@8453\//
		);
	});

	it('fills every placeholder in English too', () => {
		const draft = {
			...setCurrency(emptyDraft({ issueDate: '2026-09-24' }), 'ETH'),
			customer: { ...CUSTOMER, vatId: '' },
			taxMode: /** @type {const} */ ('kleinunternehmer'),
			lines: [emptyLine({ description: 'Consulting', unitPrice: '12500000' })]
		};
		const invoice = issue(draft, {
			number: '2026-00000-002',
			issuer: ISSUER,
			issuedBy: 'did',
			template: withNetworkNotice('', draft, { language: 'en' })
		});
		expect(documentModel(invoice, labelsFrom(de)).missingPlaceholders).toEqual([]);
	});
});

describe('the placeholders an editor offers', () => {
	it('are all filled in from an invoice, in both languages', () => {
		for (const names of [TEMPLATE_PLACEHOLDERS.de, TEMPLATE_PLACEHOLDERS.en]) {
			expect(unknownPlaceholders(names.map((name) => `{{${name}}}`).join(' '))).toEqual([]);
		}
	});

	it('name a typo once, and know the umlaut spellings', () => {
		expect(
			unknownPlaceholders('{{kunde.nmae}} und {{ kunde.nmae }}, {{nummer}}, {{fällig}}')
		).toEqual(['kunde.nmae']);
		expect(unknownPlaceholders('')).toEqual([]);
		expect(unknownPlaceholders('{{kunde}}')).toEqual(['kunde']);
	});
});
