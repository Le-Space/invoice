// <app-constellation>: a switch for the header that shows which other apps
// this one is connected to, and the panel behind it. Dotted is possible, a
// drawn line is connected.
//
// A plain custom element, so the other apps can use the same one whatever
// they are built with. It knows nothing of UCEP, of Svelte or of this app: it
// is given a list and says what the person did.
//
//   in    network   'off' | 'starting' | 'on' | 'failed'
//         self      { name, glyph, color }
//         apps      App[]
//         texts     Texts, every word it shows
//
//   out   opened, closed
//         connect, disconnect, decline   detail { id }
//         approve                        detail { id, code }
//         retry                          the network failed to start
//
//   close()   shut the panel, as when the page leads on elsewhere
//
// Rules it keeps:
// - Text is only ever set as text, never as markup: a name comes from the
//   other app.
// - Its styles are a constructed stylesheet. A style element, also one in a
//   shadow root, is refused by `style-src 'self'` (csp.js).
// - Nothing moves unless something changed, and nothing at all under
//   `prefers-reduced-motion`.
//
// Colours, font and corners come from the page as custom properties
// (`--constellation-*`).

/**
 * What an app is to this one:
 * - `possible`: known to fit, not connected;
 * - `asks`: wants to be connected and waits for the person;
 * - `paired`: connected once, see `presence`;
 * - `ended`: the other side disconnected.
 *
 * @typedef {'possible' | 'asks' | 'paired' | 'ended'} AppState
 *
 * Whether a paired app is there: `unknown` until somebody looked.
 * @typedef {'here' | 'away' | 'looking' | 'unknown'} Presence
 *
 * @typedef {object} App
 * @property {string} id stays the same while the app is shown
 * @property {string} name
 * @property {AppState} state
 * @property {Presence} [presence]
 * @property {string} [glyph] SVG path data on a 24 × 24 grid; without it the name's first letter
 * @property {string} [color] any CSS colour
 * @property {string} [who] one line: how the person knows it
 * @property {string} [canTitle]
 * @property {string[]} [can] what it may do
 * @property {string} [note] something to say about it
 * @property {string} [action] a button beside "disconnect" that connects again
 * @property {string} [url] where to open it, https only
 * @property {string} [short] its short peer id
 * @property {string} [error] why the last code was refused
 * @property {boolean} [approved] the code was right, the other app has yet to fetch its grant
 * @property {boolean} [fixed] it cannot be disconnected now
 *
 * @typedef {{ button: string, heading: string, close: string, back: string,
 *   asking: string, asks: string, paired: string, possible: string,
 *   off: string, starting: string, failed: string, retry: string,
 *   words: Record<'here' | 'away' | 'looking' | 'unknown' | 'possible' | 'asks' | 'ended', string>,
 *   asksIntro: string, code: string, approve: string, decline: string, approved: string,
 *   connect: string, disconnect: string, open: string,
 *   saidAsks: string, saidHere: string }} Texts `{name}` in the last two and in `open`,
 *   `asksIntro`; `{count}` in `asking`, the switch's name while apps ask
 */

export const TAG = 'app-constellation';

/** How many apps the header holds; the list in the panel holds all. */
const DOCKED = 3;
/**
 * Where the pictured apps sit, from this app in the middle and in hundredths
 * of the picture's width: nearer once connected. Left and right first; from
 * the third on the picture grows downwards. Placed so that no app covers
 * another's name, whichever of them are near.
 *
 * @type {{ near: [number, number], far: [number, number] }[]}
 */
const SLOTS = [
	{ near: [-22, 0], far: [-35, 0] },
	{ near: [22, 0], far: [35, 0] },
	{ near: [0, 19], far: [0, 25] },
	{ near: [-24, 23], far: [-31, 26] },
	{ near: [24, 23], far: [31, 26] }
];
/** How many apps the picture holds. */
const PICTURED = SLOTS.length;

const STYLE = `
:host {
	--_ink: var(--constellation-ink, CanvasText);
	--_text: var(--constellation-text, CanvasText);
	--_surface: var(--constellation-surface, Canvas);
	--_raised: var(--constellation-raised, color-mix(in srgb, var(--_ink) 7%, var(--_surface)));
	--_line: var(--constellation-line, color-mix(in srgb, var(--_ink) 18%, var(--_surface)));
	--_link: var(--constellation-link, LinkText);
	--_thread: var(--constellation-thread, var(--_link));
	--_action: var(--constellation-action, var(--_link));
	--_on-action: var(--constellation-on-action, #fff);
	--_danger: var(--constellation-danger, #b91c1c);
	--_field: var(--constellation-field, var(--_surface));
	--_mono: var(--constellation-mono, ui-monospace, monospace);
	--_corner: var(--constellation-corner, 8px);
	position: relative;
	display: inline-flex;
	color: var(--_text);
	font-size: 15px;
	line-height: 1.45;
}
:host([hidden]), [hidden] { display: none !important; }
* { box-sizing: border-box; }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; }
button:disabled { cursor: default; opacity: .5; }
:focus-visible { outline: 2px solid var(--_link); outline-offset: 2px; }
.said { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

.bar { display: flex; align-items: center; gap: 2px; }
.bar button {
	position: relative; display: grid; place-items: center; width: 40px; height: 40px;
	padding: 0; border: 0; border-radius: var(--_corner); background: none; color: var(--_ink);
}
.bar button:hover, .bar button[aria-expanded='true'] { background: var(--_raised); }
.switch svg { width: 26px; height: 26px; }
.switch.off svg { opacity: .55; }
.count {
	position: absolute; right: 1px; top: 1px; min-width: 18px; height: 18px; padding: 0 4px;
	border-radius: 9px; background: var(--_action); color: var(--_on-action);
	font-size: 13px; font-weight: 600; line-height: 18px; text-align: center;
}
.ring {
	position: absolute; inset: 3px; border: 2px solid var(--_link); border-radius: 50%;
	opacity: 0; pointer-events: none;
}

.tile {
	--c: var(--_text);
	display: grid; place-items: center; flex: none; width: var(--s, 38px); height: var(--s, 38px);
	border: 2px dotted var(--c); border-radius: 28%; background: var(--_surface); color: var(--c);
	font-weight: 600; transition: background-color .5s, color .5s, opacity .5s;
}
.tile svg { width: 64%; height: 64%; }
.tile.paired { border-style: solid; background: var(--c); color: #fff; }
.tile.dim { opacity: .45; }
.glyph { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }

.panel {
	position: absolute; z-index: 30; top: calc(100% + 8px); right: 0; width: 376px;
	max-width: calc(100vw - 16px); max-height: min(600px, calc(100vh - 96px)); overflow: auto;
	border: 1px solid var(--_line); border-radius: calc(var(--_corner) * 1.5);
	background: var(--_surface); box-shadow: 0 14px 40px #0004; text-align: left;
}
.head { display: flex; align-items: center; gap: 4px; padding: 6px 6px 0 16px; }
.head h2 { flex: 1; margin: 0; color: var(--_ink); font-size: 17px; font-weight: 600; }
.head button {
	display: grid; place-items: center; width: 44px; height: 44px; padding: 0; border: 0;
	border-radius: var(--_corner); background: none; color: var(--_ink);
}
.head button:hover { background: var(--_raised); }
.head .back { margin-left: -12px; }
.head svg { width: 20px; height: 20px; }

/* Everything in the picture is measured in hundredths of its width (cqi), so
   that it keeps its proportions in a narrow window. */
.map { container-type: inline-size; overflow: hidden; }
.sky { position: relative; height: 30cqi; transition: height .5s; }
.sky.deep { height: 53cqi; }
.sky > * { position: absolute; left: 50%; top: 13cqi; }
.self { --s: 14.5cqi; margin: -7.25cqi; }
.thread {
	--c: var(--_thread);
	width: var(--l); height: 4px; margin-top: -2px; transform: rotate(var(--a)); transform-origin: 0 50%;
	background: radial-gradient(circle at 2px 2px, var(--c) 1.9px, transparent 2.2px) 0 0 / 9px 4px repeat-x;
	transition: width .7s cubic-bezier(.2, .8, .2, 1), transform .7s cubic-bezier(.2, .8, .2, 1), opacity .5s;
}
.thread::after {
	content: ''; position: absolute; inset: 0; border-radius: 2px; background: var(--c);
	transform: scaleX(0); transform-origin: 0 50%; transition: transform .7s cubic-bezier(.2, .8, .2, 1);
}
.thread.paired::after { transform: none; }
.thread.dim { opacity: .4; }
.star {
	display: grid; justify-items: center; width: 26cqi; margin: -5.75cqi -13cqi; cursor: pointer;
	transform: translate(var(--x), var(--y)); transition: transform .7s cubic-bezier(.2, .8, .2, 1), opacity .5s;
}
.star .tile { --s: 11.5cqi; }
/* On the panel's ground: a thread that passes behind a name does not cross it out. */
.star .name {
	max-width: 100%; margin-top: .6cqi; padding: 0 3px; overflow: hidden; border-radius: 4px;
	background: var(--_surface); color: var(--_ink); font-size: 13px; line-height: 1.3;
	text-overflow: ellipsis; white-space: nowrap;
}
.star.new, .thread.new { opacity: 0; }

h3 { margin: 0; padding: 10px 16px 2px; color: var(--_text); font-size: 14px; font-weight: 500; }
ul { margin: 6px 0 0; padding-left: 20px; }
li { padding: 2px 0; }
p { margin: 0; }
.net { display: grid; gap: 10px; justify-items: start; padding: 0 16px 10px; }
.row {
	display: flex; align-items: center; gap: 12px; width: 100%; min-height: 58px; padding: 8px 16px;
	border: 0; background: none; text-align: left;
}
.row:hover { background: var(--_raised); }
.row > span:not(.tile) { flex: 1; min-width: 0; font-size: 14px; line-height: 1.35; }
.row b { display: block; overflow: hidden; color: var(--_ink); font-size: 15px; text-overflow: ellipsis; }
.row em { flex: none; color: var(--_link); font-size: 14px; font-style: normal; }
.list { padding-bottom: 10px; }

.detail { display: grid; gap: 16px; padding: 6px 16px 18px; }
.who { display: flex; align-items: center; gap: 14px; }
.who .tile { --s: 52px; }
.who b { display: block; overflow-wrap: anywhere; color: var(--_ink); font-size: 18px; line-height: 1.3; }
.strong { color: var(--_ink); font-weight: 600; }
.acts { display: flex; flex-wrap: wrap; gap: 8px; }
.btn {
	display: inline-flex; align-items: center; min-height: 44px; padding: 0 16px; border: 1px solid transparent;
	border-radius: var(--_corner); background: var(--_action); color: var(--_on-action); font-weight: 600;
	text-decoration: none;
}
.btn.quiet { border-color: var(--_line); background: none; color: var(--_ink); }
.btn.quiet:hover { background: var(--_raised); }
.code { display: grid; gap: 6px; }
.code input {
	width: 150px; height: 48px; padding: 0 12px; border: 1px solid var(--_line); border-radius: var(--_corner);
	background: var(--_field); color: var(--_ink); font: 500 22px var(--_mono); letter-spacing: .08em;
}
.error { color: var(--_danger); }
.peer { font: 13px var(--_mono); }

@media (prefers-reduced-motion: reduce) {
	*, *::after { transition: none !important; }
}
`;

const SVG = 'http://www.w3.org/2000/svg';

/**
 * An element, its attributes and children. Strings become text.
 *
 * @param {string} tag
 * @param {Record<string, any>} [props] attributes; `on…` listeners
 * @param {...(Node | string | null | undefined | false)} children
 */
function h(tag, props = {}, ...children) {
	const node = document.createElement(tag);
	for (const [name, value] of Object.entries(props)) {
		if (value === undefined || value === null || value === false) continue;
		if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
		else node.setAttribute(name, value === true ? '' : String(value));
	}
	for (const child of children) if (child) node.append(child);
	return node;
}

/** @param {string} d @param {string} [box] */
function glyph(d, box = '0 0 24 24') {
	const svg = document.createElementNS(SVG, 'svg');
	svg.setAttribute('viewBox', box);
	svg.setAttribute('aria-hidden', 'true');
	svg.setAttribute('class', 'glyph');
	const path = document.createElementNS(SVG, 'path');
	path.setAttribute('d', d);
	svg.append(path);
	return svg;
}

const CROSS = 'M6 6l12 12M18 6 6 18';
const ARROW = 'M14 5l-7 7 7 7';

/** Three points, one line drawn and one dotted. */
function switchGlyph() {
	const svg = glyph('M8.5 16.5 16 8.6', '0 0 26 26');
	/** @param {string} name @param {Record<string, string | number>} attributes */
	const add = (name, attributes) => {
		const node = document.createElementNS(SVG, name);
		for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
		svg.append(node);
	};
	add('path', { d: 'M10 19.3l7.5.6', 'stroke-dasharray': '.1 3.6' });
	add('circle', { cx: 6.5, cy: 18.8, r: 3, fill: 'currentColor' });
	add('circle', { cx: 18, cy: 6.8, r: 2.6 });
	add('circle', { cx: 20.4, cy: 20, r: 2.4 });
	return svg;
}

/** @param {string} text @param {string} name */
const named = (text, name) => text.replaceAll('{name}', name);

/** @param {App} app its word in the lists: what it is, or whether it is there */
const wordOf = (app) => (app.state === 'paired' ? (app.presence ?? 'unknown') : app.state);
/** @param {App} app */
const faint = (app) => app.state === 'ended' || (app.state === 'paired' && app.presence === 'away');

/**
 * Only an https address is opened: `url` may come from the other app.
 *
 * @param {string | undefined} url
 */
function httpsOnly(url) {
	try {
		return url && new URL(url).protocol === 'https:' ? url : undefined;
	} catch {
		return undefined;
	}
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** @type {CSSStyleSheet | undefined} one for every element on the page */
let sheet;

/** Not in a browser (a build that only loads the module), nothing is ever constructed. */
const Base = /** @type {typeof HTMLElement} */ (globalThis.HTMLElement ?? class {});

export class AppConstellation extends Base {
	/** @type {'off' | 'starting' | 'on' | 'failed'} */
	#network = 'off';
	/** @type {{ name: string, glyph?: string, color?: string }} */
	#self = { name: '' };
	/** @type {App[]} */
	#apps = [];
	/** @type {Texts | null} */
	#texts = null;

	#open = false;
	/** @type {string | null} the app whose detail shows */
	#selected = null;
	/** what is typed of the six digits, kept over a redraw */
	#code = '';
	/** the person types again: the last error is about another code */
	#retyping = false;

	#drawn = '';
	#queued = false;
	/** @type {Map<string, { state: AppState, presence?: Presence }> | null} what was said last */
	#last = null;
	/** @type {Map<string, { star: HTMLElement, thread: HTMLElement, slot: number }>} */
	#stars = new Map();
	/** @type {HTMLElement | null} this app, in the middle of the picture */
	#middle = null;

	#bar = h('div', { class: 'bar' });
	#heading = h('div', { class: 'head' });
	#sky = h('div', { class: 'sky' });
	#map = h('div', { class: 'map', 'aria-hidden': 'true' }, this.#sky);
	#body = h('div');
	#panel = h(
		'div',
		{ class: 'panel', id: 'panel', role: 'group', hidden: true, 'data-testid': 'apps-panel' },
		this.#heading,
		this.#map,
		this.#body
	);
	// Not `role="status"`: the page's own status lines are found by that role.
	#said = h('div', { class: 'said', 'aria-live': 'polite' });

	constructor() {
		super();
		if (!sheet) {
			sheet = new CSSStyleSheet();
			sheet.replaceSync(STYLE);
		}
		const root = this.attachShadow({ mode: 'open' });
		root.adoptedStyleSheets = [sheet];
		root.append(this.#bar, this.#panel, this.#said);
	}

	connectedCallback() {
		this.#queue();
	}

	disconnectedCallback() {
		this.#listen(false);
	}

	get network() {
		return this.#network;
	}
	set network(value) {
		this.#network = value;
		this.#queue();
	}
	get self() {
		return this.#self;
	}
	set self(value) {
		this.#self = value;
		this.#queue();
	}
	get apps() {
		return this.#apps;
	}
	set apps(value) {
		this.#apps = value ?? [];
		this.#queue();
	}
	get texts() {
		return this.#texts;
	}
	set texts(value) {
		this.#texts = value;
		this.#queue();
	}

	/** @param {string} name @param {Record<string, unknown>} [detail] */
	#emit(name, detail) {
		this.dispatchEvent(new CustomEvent(name, { detail }));
	}

	/** Several properties set at once are one redraw. */
	#queue() {
		if (this.#queued || !this.isConnected) return;
		this.#queued = true;
		queueMicrotask(() => {
			this.#queued = false;
			if (this.isConnected) this.#draw();
		});
	}

	// ——— opening and closing ———

	/** @param {boolean} on */
	#listen(on) {
		const change = on ? 'addEventListener' : 'removeEventListener';
		document[change]('pointerdown', this.#outside);
		document[change]('keydown', this.#escape);
		window[change]('resize', this.#place);
	}

	/** @param {Event} event */
	#outside = (event) => {
		if (!event.composedPath().includes(this)) this.#show(false);
	};

	/** @param {Event} event */
	#escape = (event) => {
		if (/** @type {KeyboardEvent} */ (event).key !== 'Escape') return;
		this.#show(false);
		this.#focus('switch');
	};

	/** The panel hangs from the switch, and moves in where it would leave the window. */
	#place = () => {
		const width = document.documentElement.clientWidth;
		const left = this.getBoundingClientRect().right - this.#panel.offsetWidth;
		const right = left < 8 ? Math.max(left - 8, this.getBoundingClientRect().right - width + 8) : 0;
		this.#panel.style.setProperty('right', `${right}px`);
	};

	/** @param {boolean} open @param {string | null} [selected] */
	#show(open, selected = null) {
		const was = this.#open;
		if (selected !== this.#selected) this.#clearCode();
		this.#open = open;
		this.#selected = selected;
		this.#draw();
		if (open === was) return;
		this.#listen(open);
		if (open) this.#place();
		this.#emit(open ? 'opened' : 'closed');
	}

	/** Shut the panel; the focus stays where it is. */
	close() {
		this.#show(false);
	}

	#toggle = () => {
		// one app asks: that is what the switch was pressed for
		const asking = this.#apps.filter((app) => app.state === 'asks');
		this.#show(!this.#open, !this.#open && asking.length === 1 ? asking[0].id : null);
	};

	#clearCode() {
		this.#code = '';
		this.#retyping = false;
	}

	/** @param {string} key */
	#focus(key) {
		for (const node of this.shadowRoot?.querySelectorAll('[data-key]') ?? []) {
			if (node instanceof HTMLElement && node.dataset.key === key) {
				node.focus({ preventScroll: true });
				return;
			}
		}
	}

	// ——— drawing ———

	#draw() {
		const texts = this.#texts;
		if (!texts) return;
		if (this.#selected && !this.#apps.some((app) => app.id === this.#selected)) {
			this.#selected = null;
			this.#clearCode();
		}
		const now = JSON.stringify([
			this.#network,
			this.#self,
			this.#apps,
			texts,
			this.#open,
			this.#selected,
			this.#retyping
		]);
		if (now === this.#drawn) return;
		this.#drawn = now;

		const active = this.shadowRoot?.activeElement;
		const key = active instanceof HTMLElement ? active.dataset.key : undefined;
		const caret = active instanceof HTMLInputElement ? active.selectionStart : null;

		const news = this.#news();
		// Where a newly connected app was in the panel, to fly from there: the
		// request the person just answered, or its row in the list.
		const flies = news.paired[0];
		const from =
			this.#panel.hidden || !flies
				? undefined
				: (
						this.#body.querySelector('.who .tile') ??
						[...this.#body.querySelectorAll('.row')]
							.find((row) => /** @type {HTMLElement} */ (row).dataset.app === flies.id)
							?.querySelector('.tile')
					)?.getBoundingClientRect();

		this.#drawBar(texts);
		this.#panel.hidden = !this.#open;
		this.#panel.setAttribute('aria-label', texts.heading);
		if (this.#open) this.#drawPanel(texts);
		else this.#emptyPanel();

		if (key) this.#focus(key);
		const after = this.shadowRoot?.activeElement;
		if (caret !== null && after instanceof HTMLInputElement) after.setSelectionRange(caret, caret);

		this.#tell(texts, news, from);
	}

	/** What changed since the last drawing that is worth a word: nothing on the first. */
	#news() {
		const last = this.#last;
		this.#last = new Map(
			this.#apps.map(({ id, state, presence }) => /** @type {const} */ ([id, { state, presence }]))
		);
		if (!last) return { asks: [], here: [], paired: [] };
		return {
			asks: this.#apps.filter((app) => app.state === 'asks' && !last.has(app.id)),
			here: this.#apps.filter(
				(app) => app.presence === 'here' && last.get(app.id)?.presence === 'away'
			),
			paired: this.#apps.filter(
				(app) => app.state === 'paired' && last.has(app.id) && last.get(app.id)?.state !== 'paired'
			)
		};
	}

	/**
	 * One ring at the switch and one sentence for a screen reader; an app just
	 * connected flies into the header.
	 *
	 * @param {Texts} texts
	 * @param {{ asks: App[], here: App[], paired: App[] }} news
	 * @param {DOMRect} [from]
	 */
	#tell(texts, { asks, here, paired }, from) {
		const said = [
			...asks.map((app) => named(texts.saidAsks, app.name)),
			...here.map((app) => named(texts.saidHere, app.name))
		];
		if (said.length) this.#said.textContent = said.join(' ');
		if (still()) return;
		if (said.length) {
			this.#bar.querySelector('.ring')?.animate(
				[
					{ opacity: 0.9, transform: 'scale(.6)' },
					{ opacity: 0, transform: 'scale(1.5)' }
				],
				{ duration: 900, easing: 'ease-out' }
			);
		}
		const docked = paired[0] && this.#docked(paired[0].id);
		if (!docked || !from) return;
		const to = docked.getBoundingClientRect();
		docked.animate(
			[
				{
					transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})`,
					transformOrigin: '0 0',
					zIndex: 40
				},
				{ transform: 'none', transformOrigin: '0 0', zIndex: 40 }
			],
			{ duration: 620, easing: 'cubic-bezier(.2,.8,.2,1)' }
		);
	}

	/** @param {string} id */
	#docked(id) {
		return [...this.#bar.querySelectorAll('button')]
			.find((button) => button.dataset.key === `dock:${id}`)
			?.querySelector('.tile');
	}

	/** @param {{ name: string, glyph?: string, color?: string }} app @param {string} [more] */
	#tile(app, more = '') {
		const tile = h(
			'span',
			{ class: `tile ${more}`.trim(), 'aria-hidden': 'true' },
			app.glyph ? glyph(app.glyph) : [...app.name.trim()][0]?.toUpperCase() || '?'
		);
		if (app.color) tile.style.setProperty('--c', app.color);
		return tile;
	}

	/** @param {App} app */
	#tileOf(app) {
		const look = app.state === 'paired' || app.state === 'ended' ? 'paired' : '';
		return this.#tile(app, `${look}${faint(app) ? ' dim' : ''}`);
	}

	/** @param {Texts} texts */
	#drawBar(texts) {
		const asking = this.#apps.filter((app) => app.state === 'asks').length;
		const label = [texts.button, asking && texts.asking.replaceAll('{count}', String(asking))]
			.filter(Boolean)
			.join(', ');
		this.#bar.replaceChildren(
			...this.#apps
				.filter((app) => app.state === 'paired')
				.slice(0, DOCKED)
				.map((app) => {
					const tile = this.#tileOf(app);
					tile.style.setProperty('--s', '28px');
					const title = `${app.name}, ${texts.words[wordOf(app)]}`;
					return h(
						'button',
						{
							type: 'button',
							title,
							'aria-label': title,
							'data-key': `dock:${app.id}`,
							'data-testid': 'apps-docked',
							'data-app': app.id,
							'data-presence': app.presence,
							onclick: () => this.#show(true, app.id)
						},
						tile
					);
				}),
			h(
				'button',
				{
					type: 'button',
					class: `switch${this.#network === 'on' ? '' : ' off'}`,
					title: texts.button,
					'aria-label': label,
					'aria-expanded': String(this.#open),
					'aria-controls': 'panel',
					'data-key': 'switch',
					'data-testid': 'apps-switch',
					'data-network': this.#network,
					onclick: this.#toggle
				},
				switchGlyph(),
				h('span', { class: 'ring' }),
				asking ? h('span', { class: 'count', 'data-testid': 'apps-count' }, String(asking)) : null
			)
		);
	}

	/** @param {Texts} texts */
	#drawPanel(texts) {
		const app = this.#apps.find(({ id }) => id === this.#selected);
		this.#heading.replaceChildren(
			...(app
				? [
						h(
							'button',
							{
								type: 'button',
								class: 'back',
								title: texts.back,
								'aria-label': texts.back,
								'data-key': 'back',
								'data-testid': 'apps-back',
								onclick: () => {
									this.#show(true);
									this.#focus(`row:${app.id}`);
								}
							},
							glyph(ARROW)
						)
					]
				: []),
			h('h2', {}, texts.heading),
			h(
				'button',
				{
					type: 'button',
					title: texts.close,
					'aria-label': texts.close,
					'data-key': 'close',
					'data-testid': 'apps-close',
					onclick: () => {
						this.#show(false);
						this.#focus('switch');
					}
				},
				glyph(CROSS)
			)
		);
		this.#body.replaceChildren(...(app ? [this.#detail(app, texts)] : this.#list(texts)));
		this.#map.hidden = Boolean(app);
		if (!app) this.#drawMap();
	}

	/** Closed, the panel holds nothing: no name of an app stays in the page unseen. */
	#emptyPanel() {
		this.#heading.replaceChildren();
		this.#body.replaceChildren();
		this.#sky.replaceChildren();
		this.#sky.classList.remove('deep');
		this.#stars.clear();
		this.#middle = null;
	}

	/**
	 * The picture: this app in the middle, a thread to each other. The apps
	 * stay where they are between two drawings, so that what changed moves:
	 * the thread closes and the app comes nearer. An app that only asks takes
	 * a place after those that stay: left and right belong to them.
	 */
	#drawMap() {
		const map = this.#sky;
		const self = this.#tile(this.#self, 'paired self');
		if (this.#middle) this.#middle.replaceWith(self);
		else map.append(self);
		this.#middle = self;

		const shown = this.#apps.slice(0, PICTURED);
		for (const [id, { star, thread }] of this.#stars) {
			if (shown.some((app) => app.id === id)) continue;
			star.remove();
			thread.remove();
			this.#stars.delete(id);
		}
		/** @type {HTMLElement[]} */
		const fresh = [];
		const asking = (/** @type {App} */ app) => app.state === 'asks';
		for (const app of [...shown.filter((app) => !asking(app)), ...shown.filter(asking)]) {
			if (this.#stars.has(app.id)) continue;
			const taken = [...this.#stars.values()].map(({ slot }) => slot);
			const slot = SLOTS.findIndex((_, i) => !taken.includes(i));
			const star = h('div', {
				class: 'star new',
				onclick: () => this.#show(true, app.id)
			});
			const thread = h('div', { class: 'thread new' });
			this.#stars.set(app.id, { star, thread, slot });
			this.#put(app, star, thread, slot);
			fresh.push(star, thread);
			self.before(thread);
			map.append(star);
		}
		// The browser has to see the old picture first, or nothing moves: the
		// map may have been hidden behind a detail until now.
		void map.offsetWidth;
		map.classList.toggle(
			'deep',
			[...this.#stars.values()].some(({ slot }) => SLOTS[slot].near[1] > 0)
		);
		for (const node of fresh) node.classList.remove('new');
		for (const app of shown) {
			const { star, thread, slot } = /** @type {any} */ (this.#stars.get(app.id));
			this.#put(app, star, thread, slot);
		}
	}

	/**
	 * @param {App} app
	 * @param {HTMLElement} star
	 * @param {HTMLElement} thread
	 * @param {number} slot
	 */
	#put(app, star, thread, slot) {
		const near = app.state === 'paired' || app.state === 'ended';
		const [x, y] = SLOTS[slot][near ? 'near' : 'far'];
		star.style.setProperty('--x', `${x}cqi`);
		star.style.setProperty('--y', `${y}cqi`);
		// The thread ends under the app's edge: an app that is away is drawn
		// faintly, and nothing shows through it.
		thread.style.setProperty('--l', `${(Math.hypot(x, y) - 5).toFixed(2)}cqi`);
		thread.style.setProperty('--a', `${((Math.atan2(y, x) * 180) / Math.PI).toFixed(2)}deg`);
		thread.classList.toggle('paired', app.state === 'paired');
		thread.classList.toggle('dim', faint(app));
		star.replaceChildren(this.#tileOf(app), h('span', { class: 'name' }, app.name));
	}

	/** @param {Texts} texts @returns {HTMLElement[]} */
	#list(texts) {
		const network = this.#network === 'on' ? null : texts[this.#network];
		/** @type {[string, (app: App) => boolean][]} */
		const sections = [
			[texts.asks, (app) => app.state === 'asks'],
			[texts.paired, (app) => app.state === 'paired' || app.state === 'ended'],
			[texts.possible, (app) => app.state === 'possible']
		];
		return [
			h(
				'div',
				{ class: 'list' },
				network &&
					h(
						'div',
						{ class: 'net', 'data-testid': 'apps-network' },
						h('p', {}, network),
						this.#network === 'failed' &&
							h(
								'button',
								{
									type: 'button',
									class: 'btn quiet',
									'data-key': 'retry',
									onclick: () => this.#emit('retry')
								},
								texts.retry
							)
					),
				...sections.flatMap(([title, fits]) => {
					const apps = this.#apps.filter(fits);
					return apps.length
						? [h('h3', {}, title), ...apps.map((app) => this.#row(app, texts))]
						: [];
				})
			)
		];
	}

	/** @param {App} app @param {Texts} texts */
	#row(app, texts) {
		return h(
			'button',
			{
				type: 'button',
				class: 'row',
				'data-key': `row:${app.id}`,
				'data-testid': 'apps-row',
				'data-app': app.id,
				'data-state': app.state,
				'data-presence': app.presence,
				onclick: () => {
					this.#show(true, app.id);
					this.#focus(app.state === 'asks' ? 'code' : 'back');
				}
			},
			this.#tileOf(app),
			h('span', {}, h('b', {}, app.name), app.who),
			h('em', {}, texts.words[wordOf(app)])
		);
	}

	/** @param {App} app @param {Texts} texts */
	#detail(app, texts) {
		const url = httpsOnly(app.url);
		/** @param {string} text @param {string} name @param {boolean} [quiet] @param {boolean} [disabled] */
		const button = (text, name, quiet = false, disabled = false) =>
			h(
				'button',
				{
					type: 'button',
					class: `btn${quiet ? ' quiet' : ''}`,
					disabled,
					'data-key': name,
					'data-testid': `apps-${name}`,
					onclick: () => this.#emit(name, { id: app.id })
				},
				text
			);
		const can =
			app.can?.length &&
			h(
				'div',
				{ 'data-testid': 'apps-can' },
				h(
					'p',
					{ class: 'strong' },
					app.state === 'asks' ? named(texts.asksIntro, app.name) : app.canTitle
				),
				h('ul', {}, ...app.can.map((what) => h('li', {}, what)))
			);
		/** @type {(Node | string | undefined | null | false | 0)[]} */
		const parts =
			app.state === 'asks'
				? [
						can,
						...(app.approved
							? [h('p', { role: 'status' }, texts.approved)]
							: this.#asking(app, texts, button))
					]
				: [
						can,
						app.note && h('p', {}, app.note),
						h(
							'div',
							{ class: 'acts' },
							app.state === 'possible' && button(texts.connect, 'connect'),
							app.state !== 'possible' && app.action && button(app.action, 'connect'),
							url &&
								h(
									'a',
									{
										class: 'btn quiet',
										href: url,
										target: '_blank',
										rel: 'noopener noreferrer',
										'data-key': 'open',
										'data-testid': 'apps-open'
									},
									named(texts.open, app.name)
								),
							app.state !== 'possible' && button(texts.disconnect, 'disconnect', true, app.fixed)
						)
					];
		return h(
			'div',
			{
				class: 'detail',
				'data-testid': 'apps-detail',
				'data-app': app.id,
				'data-state': app.state
			},
			h(
				'div',
				{ class: 'who' },
				this.#tileOf(app),
				h('div', {}, h('b', {}, app.name), h('span', {}, app.who ?? ''))
			),
			...parts.map((part) => part || null),
			app.short ? h('p', { class: 'peer' }, app.short) : null
		);
	}

	/**
	 * The six digits the other app shows, typed here: "they match" is clicked
	 * too easily (ucep-auth.md §5.2).
	 *
	 * @param {App} app
	 * @param {Texts} texts
	 * @param {(text: string, name: string, quiet?: boolean) => HTMLElement} button
	 */
	#asking(app, texts, button) {
		const approve = () => {
			this.#retyping = false;
			this.#emit('approve', { id: app.id, code: this.#code.replace(/\D/g, '') });
			this.#draw();
		};
		const input = h('input', {
			inputmode: 'numeric',
			autocomplete: 'off',
			maxlength: 7,
			placeholder: '000 000',
			'aria-invalid': app.error && !this.#retyping ? 'true' : undefined,
			'data-key': 'code',
			'data-testid': 'apps-code',
			/** @param {Event} event */
			oninput: (event) => {
				this.#code = /** @type {HTMLInputElement} */ (event.target).value;
				if (app.error && !this.#retyping) {
					this.#retyping = true;
					this.#draw();
				}
			},
			/** @param {KeyboardEvent} event */
			onkeydown: (event) => {
				if (event.key === 'Enter') approve();
			}
		});
		/** @type {HTMLInputElement} */ (input).value = this.#code;
		return [
			h(
				'div',
				{ class: 'code' },
				h('label', { class: 'code' }, named(texts.code, app.name), input),
				app.error &&
					!this.#retyping &&
					h('p', { class: 'error', role: 'alert', 'data-testid': 'apps-error' }, app.error)
			),
			h(
				'div',
				{ class: 'acts' },
				h(
					'button',
					{
						type: 'button',
						class: 'btn',
						'data-key': 'approve',
						'data-testid': 'apps-approve',
						onclick: approve
					},
					texts.approve
				),
				button(texts.decline, 'decline', true)
			)
		];
	}
}

/** Once per page; harmless where it is defined already, or where there is no browser. */
export function defineAppConstellation() {
	if (globalThis.customElements && !customElements.get(TAG)) {
		customElements.define(TAG, AppConstellation);
	}
}
