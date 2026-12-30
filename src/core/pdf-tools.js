/**
 * What both PDF drawings share (`pdf.js`, `pdf-classic.js`): the characters a
 * font has, lines broken at a width, the logo, a link and a QR code.
 */

/**
 * What the chosen font can put on the page.
 *
 * pdf-lib throws on a character the standard fonts cannot encode, which would
 * turn a pasted em dash or a Polish name into a failed export. Everything
 * outside WinAnsi is folded to something close rather than dropped silently.
 *
 * @param {unknown} value
 */
export function encodable(value, embedded = false) {
	const text = String(value ?? '');
	// The embedded subset carries Latin-1, Latin Extended-A, the Romanian
	// letters and the punctuation people paste. Everything else would come out
	// as an empty box, so it is still folded to something close.
	if (embedded) {
		return text.replace(
			/[^\u0020-\u007E\u00A0-\u00FF\u0100-\u017F\u0218-\u021B\u20AC\u2010-\u2015\u2018-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u2122\u2212]/g,
			'?'
		);
	}
	return text
		.replace(/[\u2018\u2019\u201A\u2039\u203A]/g, "'")
		.replace(/[\u201C\u201D\u201E]/g, '"')
		.replace(/[\u2013\u2014]/g, '-')
		.replace(/\u2026/g, '...')
		.replace(/\u00A0/g, ' ')
		.replace(/[^\u0020-\u007E\u00A0-\u00FF\u20AC]/g, '?');
}

/**
 * The logo, if it is an image pdf-lib can embed.
 *
 * Uploads are stored as PNG (the settings form draws whatever was picked onto a
 * canvas first), so this is the common case; a JPEG that arrived some other way
 * still works, and anything else is left out rather than failing the export.
 *
 * @param {any} pdf
 * @param {string} dataUrl
 */
export async function embedLogo(pdf, dataUrl) {
	try {
		if (/^data:image\/png/i.test(dataUrl)) return await pdf.embedPng(dataUrl);
		if (/^data:image\/jpe?g/i.test(dataUrl)) return await pdf.embedJpg(dataUrl);
	} catch {
		// A logo that cannot be read is not a reason to withhold the invoice.
	}
	return null;
}

/**
 * Make a rectangle of the page a link to `url`: a Link annotation with a URI
 * action, printable (`F` 4) and without a border, as PDF/A allows it — a
 * ZUGFeRD PDF stays one.
 *
 * @param {any} pdf
 * @param {any} lib pdf-lib
 * @param {any} page
 * @param {string} url
 * @param {[number, number, number, number]} rect x1, y1, x2, y2
 */
export function linkTo(pdf, lib, page, url, rect) {
	const annotation = pdf.context.obj({
		Type: 'Annot',
		Subtype: 'Link',
		Rect: rect,
		Border: [0, 0, 0],
		F: 4,
		A: { Type: 'Action', S: 'URI', URI: lib.PDFString.of(url) }
	});
	page.node.addAnnot(pdf.context.register(annotation));
}

/**
 * Draw a QR code as filled squares.
 *
 * @param {any} page
 * @param {string} payload
 * @param {{ x: number, top: number, size: number, ink: any }} options
 */
export async function drawQrCode(page, payload, { x, top, size, ink }) {
	const { encode } = await import('uqr');
	const code = encode(payload, { ecc: 'M' });
	const module = size / code.size;
	for (let row = 0; row < code.size; row += 1) {
		for (let column = 0; column < code.size; column += 1) {
			if (!code.data[row][column]) continue;
			page.drawRectangle({
				x: x + column * module,
				y: top - (row + 1) * module,
				width: module,
				height: module,
				color: ink
			});
		}
	}
}

/**
 * Which run a character index falls in, with the index that run starts at.
 *
 * @param {{ text: string, bold: boolean }[]} runs
 * @param {number} index
 */
export function runAt(runs, index) {
	let start = 0;
	for (const run of runs) {
		if (index < start + run.text.length) return { ...run, start };
		start += run.text.length;
	}
	return null;
}

/**
 * Break a paragraph at the page width.
 *
 * @param {string} text
 * @param {any} font
 * @param {number} size
 * @param {number} width
 */
export function wrap(text, font, size, width, { urls = false } = {}) {
	/** @type {string[]} */
	const lines = [];
	for (const paragraph of String(text).split('\n')) {
		let line = '';
		for (const word of paragraph
			.split(/\s+/)
			.flatMap((w) => breakLong(w, font, size, width, urls))) {
			const candidate = line ? `${line} ${word}` : word;
			if (line && font.widthOfTextAtSize(encodable(candidate), size) > width) {
				lines.push(line);
				line = word;
			} else {
				line = candidate;
			}
		}
		lines.push(line);
	}
	return lines;
}

/**
 * A word wider than the line, cut into pieces that fit: a transaction hash
 * or a wallet address has no space to break at, and would otherwise run on
 * into the columns beside it.
 *
 * @param {string} word
 * @param {any} font
 * @param {number} size
 * @param {number} width
 * @returns {string[]}
 */
function breakLong(word, font, size, width, urls = false) {
	if (font.widthOfTextAtSize(encodable(word), size) <= width) return [word];
	/** @type {string[]} */
	const pieces = [];
	let piece = '';
	for (const char of word) {
		if (piece && font.widthOfTextAtSize(encodable(piece + char), size) > width) {
			// A URL breaks after a slash, a dot, a hyphen, `?`, `&` or `=` where
			// one is near enough: "…/zugang?" "ref=…", not "…ref=rech" "nung…".
			const at = urls ? Math.max(...[...'/.-?&=_#'].map((c) => piece.lastIndexOf(c))) : -1;
			if (at > piece.length / 2) {
				pieces.push(piece.slice(0, at + 1));
				piece = piece.slice(at + 1) + char;
			} else {
				pieces.push(piece);
				piece = char;
			}
		} else {
			piece += char;
		}
	}
	if (piece) pieces.push(piece);
	return pieces;
}
