/**
 * A line's explanation as somebody types it, and as the invoice keeps it.
 *
 * A line has a description, a subtitle under it and bullets that say what was
 * done (`InvoiceLine` in records.js). They are typed as one text, the way they
 * are read on the invoice:
 *
 *   Wartung der Server          the description: the first line
 *   Rechenzentrum Musterstadt   the subtitle: what follows, up to a bullet
 *   – Updates eingespielt       a bullet: a line that starts with -, –, • or *
 *   – Sicherung geprüft
 *
 * A line under a bullet that starts with none continues it.
 */

const BULLET = /^[-–—•*]\s+(.*)$/;

/**
 * @param {unknown} text
 * @returns {{ description: string, subtitle: string, details: string[] }}
 */
export function parseLineText(text) {
	const [description = '', ...rest] = String(text ?? '')
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	/** @type {string[]} */
	const subtitle = [];
	/** @type {string[]} */
	const details = [];
	for (const line of rest) {
		const bullet = BULLET.exec(line);
		if (bullet) details.push(bullet[1].trim());
		else if (details.length > 0) details[details.length - 1] += ` ${line}`;
		else subtitle.push(line);
	}
	return { description, subtitle: subtitle.join('\n'), details };
}

/**
 * The text of a line, as `parseLineText` reads it back.
 *
 * @param {{ description?: string, subtitle?: string, details?: string[] } | null | undefined} line
 * @returns {string}
 */
export function lineText(line) {
	return [
		String(line?.description ?? ''),
		String(line?.subtitle ?? ''),
		...(line?.details ?? []).map((detail) => `– ${detail}`)
	]
		.filter((part) => part.trim() !== '')
		.join('\n');
}

/**
 * Whether a text says what this line already keeps, however it is typed.
 *
 * @param {unknown} text
 * @param {{ description?: string, subtitle?: string, details?: string[] }} line
 */
export function saysLine(text, line) {
	return lineText(parseLineText(text)) === lineText(parseLineText(lineText(line)));
}
