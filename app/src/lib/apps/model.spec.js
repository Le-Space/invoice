// What the app switch shows, from what the app knows (model.js). Made-up
// names and peer ids; the words are the catalogue's, so a key that is missing
// there shows here.
import { describe, expect, it } from 'vitest';
import { t } from '../i18n/index.js';
import { REQUESTED_SCOPES } from '../contacts/cards.js';
import { DEFAULT_CONTACTS_URL } from '../contacts/keys.js';
import { SCOPES } from '../ucep/scopes.js';
import { BELEGE, BELEGE_URL, LOOKS, switchState } from './model.js';

const BOOK = '12D3KooWBookBookBookBookBookBookBookBookBookBookBook';
const APP_A = '12D3KooWAppAAppAAppAAppAAppAAppAAppAAppAAppAAppAAppA';
const APP_B = '12D3KooWAppBAppBAppBAppBAppBAppBAppBAppBAppBAppBAppB';
const ASKING = '12D3KooWAskAskAskAskAskAskAskAskAskAskAskAskAskAskAsk';

/** @param {Partial<Parameters<typeof switchState>[0]['ucep']>} [ucep] */
const ucepOf = (ucep = {}) => ({
	status: /** @type {const} */ ('running'),
	peers: [],
	grants: [],
	pending: [],
	...ucep
});

/** @param {Record<string, unknown>} [more] */
const book = (more = {}) =>
	/** @type {any} */ ({
		peerId: BOOK,
		addrs: [],
		scopes: [...REQUESTED_SCOPES],
		pairedAt: '2026-12-27T10:00:00.000Z',
		...more
	});

/** @param {string} label @param {string} grantId @param {string} peer */
const grant = (label, grantId, peer) => ({
	grantId,
	consumerPeerId: peer,
	label,
	scopes: [SCOPES.issuedRead, SCOPES.paymentRecord],
	createdAt: Date.parse('2026-12-03T09:00:00.000Z')
});

/**
 * @param {Partial<Parameters<typeof switchState>[0]>} [known]
 */
const shown = (known = {}) =>
	switchState(
		{
			ucep: ucepOf(),
			contacts: { book: null, reach: 'unknown' },
			found: {},
			answers: {},
			...known
		},
		t
	);

/** @param {ReturnType<typeof shown>} state @param {string} id */
const appOf = (state, id) => {
	const app = state.apps.find((a) => a.id === id);
	if (!app) throw new Error(`no app ${id}`);
	return app;
};

describe('nothing is paired', () => {
	it('shows the two apps that fit as possible, and the network as off', () => {
		const state = shown({ ucep: ucepOf({ status: 'off' }) });
		expect(state.network).toBe('off');
		expect(state.apps.map(({ id, state, name }) => ({ id, state, name }))).toEqual([
			{ id: 'contacts', state: 'possible', name: 'Kontakte' },
			{ id: 'belege', state: 'possible', name: 'Belege' }
		]);
		expect(state.peers).toEqual({});
		expect(state.grants).toEqual({});
		expect(state.asks).toEqual({});
	});

	it('says what each could do, where to open it, and never that it is there', () => {
		const [contacts, belege] = shown().apps;
		expect(contacts).toMatchObject({ ...LOOKS.contacts, url: DEFAULT_CONTACTS_URL });
		expect(contacts.can).toEqual([
			'Karten suchen',
			'Ausgewählte Karte lesen',
			'Neue Karten anlegen',
			'Formular-Links erstellen'
		]);
		expect(belege).toMatchObject({ ...LOOKS.belege, url: BELEGE_URL });
		expect(belege.can).toHaveLength(5);
		for (const app of [contacts, belege]) {
			expect(app.presence).toBeUndefined();
			expect(app.short).toBeUndefined();
		}
	});

	it('names the network as the switch does', () => {
		const network = (/** @type {any} */ status) => shown({ ucep: ucepOf({ status }) }).network;
		expect(['off', 'starting', 'running', 'failed'].map(network)).toEqual([
			'off',
			'starting',
			'on',
			'failed'
		]);
	});
});

describe('the address book is paired', () => {
	it('takes the place of the possible one, with what this app may do there', () => {
		const state = shown({ contacts: { book: book(), reach: 'unknown' } });
		expect(state.apps.filter((a) => a.id === 'contacts')).toHaveLength(1);
		const contacts = appOf(state, 'contacts');
		expect(contacts).toMatchObject({
			state: 'paired',
			name: 'Kontakte',
			who: 'Von dir gekoppelt am 27.12.2026',
			canTitle: 'Rechnungen darf dort',
			url: DEFAULT_CONTACTS_URL,
			short: '12D3Koo…Book'
		});
		expect(contacts.can).toHaveLength(4);
		expect(contacts.note).toBeUndefined();
		expect(contacts.action).toBeUndefined();
		expect(state.peers).toEqual({ contacts: BOOK });
	});

	it('takes its name and its address from what it says of itself', () => {
		const contacts = appOf(
			shown({
				contacts: {
					book: book({ name: 'Adressbuch Muster', publicUrl: 'https://kontakte.example.com/' }),
					reach: 'unknown'
				}
			}),
			'contacts'
		);
		expect(contacts).toMatchObject({
			name: 'Adressbuch Muster',
			url: 'https://kontakte.example.com/'
		});
	});

	it('is here while connected, else what looking for it gave, else unknown', () => {
		const presence = (/** @type {Partial<Parameters<typeof switchState>[0]>} */ known) =>
			appOf(shown({ contacts: { book: book(), reach: 'unknown' }, ...known }), 'contacts').presence;
		expect(presence({ ucep: ucepOf({ peers: [{ id: BOOK }] }) })).toBe('here');
		// connected counts, whatever looking said before
		expect(presence({ ucep: ucepOf({ peers: [{ id: BOOK }] }), found: { [BOOK]: 'away' } })).toBe(
			'here'
		);
		expect(presence({ found: { [BOOK]: 'looking' } })).toBe('looking');
		expect(presence({ found: { [BOOK]: 'away' } })).toBe('away');
		expect(presence({ found: { [APP_A]: 'away' } })).toBe('unknown');
		expect(presence({})).toBe('unknown');
	});

	it('is not said to be away while the network does not run', () => {
		for (const status of /** @type {const} */ (['off', 'starting', 'failed'])) {
			const contacts = appOf(
				shown({
					ucep: ucepOf({ status }),
					contacts: { book: book(), reach: 'unknown' },
					found: { [BOOK]: 'away' }
				}),
				'contacts'
			);
			expect(contacts.presence).toBe('unknown');
		}
	});

	it('has ended when the address book disconnected, and offers to connect again', () => {
		const contacts = appOf(
			shown({
				ucep: ucepOf({ peers: [{ id: BOOK }] }),
				contacts: { book: book(), reach: 'revoked' }
			}),
			'contacts'
		);
		expect(contacts).toMatchObject({
			state: 'ended',
			who: 'Hat die Verbindung getrennt',
			action: 'Neu verbinden'
		});
		expect(contacts.presence).toBeUndefined();
	});

	it('says so when the pairing allows less than the app offers', () => {
		const contacts = appOf(
			shown({
				contacts: { book: book({ scopes: REQUESTED_SCOPES.slice(0, 2) }), reach: 'online' }
			}),
			'contacts'
		);
		expect(contacts.can).toEqual(['Karten suchen', 'Ausgewählte Karte lesen']);
		expect(contacts.note).toContain('Neu verbinden');
		expect(contacts.action).toBe('Neu verbinden');
	});
});

describe('apps are paired with this one', () => {
	it('gives the one paired as Belege the place of Belege', () => {
		const state = shown({ ucep: ucepOf({ grants: [grant(BELEGE, 'g1', APP_A)] }) });
		expect(state.apps.filter((a) => a.name === BELEGE)).toHaveLength(1);
		expect(appOf(state, 'belege')).toMatchObject({
			...LOOKS.belege,
			state: 'paired',
			presence: 'unknown',
			who: 'Von dir gekoppelt am 03.12.2026',
			canTitle: 'Belege darf',
			can: ['ausgestellte Rechnungen lesen', 'melden, was bezahlt ist'],
			url: BELEGE_URL,
			short: '12D3Koo…AppA'
		});
		expect(state.peers).toEqual({ belege: APP_A });
		expect(state.grants).toEqual({ belege: 'g1' });
	});

	it('keeps a second Belege and any other app apart, without a known sign', () => {
		const state = shown({
			ucep: ucepOf({
				grants: [
					grant(BELEGE, 'g1', APP_A),
					grant(BELEGE, 'g2', APP_B),
					grant('Buchhaltung Muster', 'g3', ASKING)
				]
			})
		});
		// the address book is not paired, so it stays possible, after the paired ones
		expect(state.apps.map((a) => a.id)).toEqual(['belege', 'grant:g2', 'grant:g3', 'contacts']);
		expect(appOf(state, 'grant:g2')).toMatchObject({ ...LOOKS.belege, name: BELEGE });
		const other = appOf(state, 'grant:g3');
		expect(other.name).toBe('Buchhaltung Muster');
		expect(other.glyph).toBeUndefined();
		expect(other.color).toBeUndefined();
		expect(other.url).toBeUndefined();
		expect(state.grants).toEqual({ belege: 'g1', 'grant:g2': 'g2', 'grant:g3': 'g3' });
	});

	it('leaves Belege possible while only another app is paired', () => {
		const state = shown({ ucep: ucepOf({ grants: [grant('', 'g3', APP_A)] }) });
		expect(state.apps.map(({ id, state }) => [id, state])).toEqual([
			['grant:g3', 'paired'],
			['contacts', 'possible'],
			['belege', 'possible']
		]);
		expect(appOf(state, 'grant:g3').name).toBe('Ohne Namen');
	});

	it('is here while connected, away when looking found nothing', () => {
		const grants = [grant(BELEGE, 'g1', APP_A)];
		expect(
			appOf(shown({ ucep: ucepOf({ grants, peers: [{ id: APP_A }] }) }), 'belege').presence
		).toBe('here');
		expect(
			appOf(shown({ ucep: ucepOf({ grants }), found: { [APP_A]: 'away' } }), 'belege').presence
		).toBe('away');
	});

	it('cannot be disconnected while the network does not run', () => {
		const grants = [grant(BELEGE, 'g1', APP_A)];
		expect(appOf(shown({ ucep: ucepOf({ grants }) }), 'belege').fixed).toBeUndefined();
		expect(appOf(shown({ ucep: ucepOf({ grants, status: 'failed' }) }), 'belege')).toMatchObject({
			fixed: true,
			presence: 'unknown'
		});
	});

	it('shows a scope it does not know as it is', () => {
		const grants = [{ ...grant(BELEGE, 'g1', APP_A), scopes: ['invoice:something:new'] }];
		expect(appOf(shown({ ucep: ucepOf({ grants }) }), 'belege').can).toEqual([
			'invoice:something:new'
		]);
	});
});

describe('an app asks to be paired', () => {
	const pending = {
		id: 'p1',
		peerId: ASKING,
		label: BELEGE,
		did: '',
		scopes: [SCOPES.eigenbeleg, SCOPES.issuedRead],
		sas: '482913'
	};

	it('comes first, by the name it gives itself and without a known sign', () => {
		const state = shown({
			ucep: ucepOf({ pending: [pending], grants: [grant('Buchhaltung Muster', 'g3', APP_A)] }),
			contacts: { book: book(), reach: 'unknown' }
		});
		expect(state.apps.map((a) => a.id)).toEqual(['asks:p1', 'contacts', 'grant:g3', 'belege']);
		const asking = appOf(state, 'asks:p1');
		expect(asking).toMatchObject({
			state: 'asks',
			name: BELEGE,
			who: 'Nennt sich so, noch nicht bestätigt',
			can: ['Eigenbelege anfordern', 'ausgestellte Rechnungen lesen'],
			short: '12D3Koo…kAsk'
		});
		// Anybody can call itself Belege: its sign and colour come with the pairing.
		expect(asking.glyph).toBeUndefined();
		expect(asking.color).toBeUndefined();
		expect(state.asks).toEqual({ 'asks:p1': 'p1' });
	});

	it('never carries the six digits', () => {
		const state = shown({ ucep: ucepOf({ pending: [pending] }) });
		expect(JSON.stringify(state)).not.toContain(pending.sas);
	});

	it('says what approving gave', () => {
		const asking = (/** @type {Record<string, 'approved' | 'wrong' | 'gone'>} */ answers) =>
			appOf(shown({ ucep: ucepOf({ pending: [pending] }), answers }), 'asks:p1');
		expect(asking({}).error).toBeUndefined();
		expect(asking({}).approved).toBeUndefined();
		expect(asking({ p1: 'wrong' }).error).toBe(
			'Das sind andere Ziffern. Vergleich sie noch einmal.'
		);
		expect(asking({ p1: 'gone' }).error).toContain('gilt nicht mehr');
		expect(asking({ p1: 'approved' })).toMatchObject({ approved: true });
		expect(asking({ p1: 'approved' }).error).toBeUndefined();
		// another request's answer is not this one's
		expect(asking({ p2: 'wrong' }).error).toBeUndefined();
	});

	it('is unnamed when it gives no name', () => {
		const state = shown({ ucep: ucepOf({ pending: [{ ...pending, label: '' }] }) });
		expect(appOf(state, 'asks:p1').name).toBe('Ohne Namen');
	});
});

it('shows no catalogue key in place of a word', () => {
	const states = [
		shown({ ucep: ucepOf({ status: 'off' }) }),
		shown({
			ucep: ucepOf({
				grants: [grant(BELEGE, 'g1', APP_A), grant('', 'g2', APP_B)],
				pending: [{ id: 'p1', peerId: ASKING, label: '', did: '', scopes: Object.values(SCOPES) }]
			}),
			contacts: { book: book({ scopes: REQUESTED_SCOPES.slice(0, 1) }), reach: 'revoked' },
			answers: { p1: 'gone' }
		}),
		shown({ contacts: { book: book(), reach: 'online' }, answers: { p1: 'wrong' } })
	];
	const words = states.flatMap((state) =>
		state.apps.flatMap((app) =>
			Object.values(app).flatMap((value) => (Array.isArray(value) ? value : [value]))
		)
	);
	const keys = words.filter(
		(word) => typeof word === 'string' && /^(apps|contacts|ucep)\.[A-Za-z.]+$/.test(word)
	);
	expect(keys).toEqual([]);
});
