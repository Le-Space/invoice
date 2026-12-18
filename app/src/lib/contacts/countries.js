// The countries a card may name (extensions/contacts.md, "The card"): ISO
// 3166-1 alpha-2, the officially assigned codes of tzdata's iso3166.tab
// (public domain, as of ISO/TC 46 N1127, 2024-02-29), and XK, which the
// spec accepts too. The same list as the spec's test vectors
// (form-templates-v1.json, `countries`); added-card.spec.js compares them.

/** @type {readonly string[]} */
export const COUNTRY_CODES = Object.freeze(
	(
		'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO ' +
		'BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ ' +
		'DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP ' +
		'GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG ' +
		'KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML ' +
		'MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE ' +
		'PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL ' +
		'SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM ' +
		'US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW XK'
	).split(' ')
);

const CODES = new Set(COUNTRY_CODES);

/** Whether `value` is a country code a card may name. @param {unknown} value */
export const isCountryCode = (value) => typeof value === 'string' && CODES.has(value);

/**
 * The countries for a choice: code and name in `locale`, sorted by name, the
 * home country first.
 *
 * @param {string} locale
 * @param {string} [home]
 * @returns {{ code: string, name: string }[]}
 */
export function countryChoices(locale, home = '') {
	let names = null;
	try {
		names = new Intl.DisplayNames([locale], { type: 'region' });
	} catch {
		// a browser without the names shows the codes
	}
	const all = COUNTRY_CODES.map((code) => ({ code, name: names?.of(code) ?? code }));
	all.sort((a, b) => a.name.localeCompare(b.name, locale));
	const first = all.find((it) => it.code === home);
	return first ? [first, ...all.filter((it) => it !== first)] : all;
}
