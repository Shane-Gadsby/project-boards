'use strict';
// Colour themes, from the Electron version of Frameling, and the picker for them. Loaded in <head>, before anything is
// drawn, so the page never flashes in the wrong colours. As in Frameling you pick two, one by day and one at night, and the
// mode says which is on: Light, Dark, or Auto, which follows the computer. Kept in this browser (localStorage), so a phone
// can differ from the PC. How to add these themes to another app: pb proc frameling-themes.
//
// A theme is a set of Frameling's colour tokens; boardTokens() turns them into the custom properties style.css uses. The
// board's own look is the values in style.css, so that theme sets nothing.

const THEMES = [
	{ id: 'board', name: 'Project Boards', mode: 'light', about: 'The board\'s own look: cool grey, white and indigo.' },
	{"id":"midnight-sketchbook","name":"Midnight Sketchbook","mode":"dark","about":"Deep plum and warm cream. The classic Frameling night.","tokens":{"bg":"#17151f","panel":"#211e2c","panel-2":"#2a2638","raised":"#322d43","line":"#3a3550","line-soft":"#2e2a3e","hover-bg":"#36314a","text":"#f4efe6","muted":"#b3aac4","faint":"#9d97b0","chosen-bg":"#ffc94a","chosen-fg":"#1d1b26","accent":"#9b7bff","focus":"#ffc94a","danger":"#ff7b7b","ok":"#4fd1a5","peach":"#ff9e6d","rose":"#ff6f91","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fd1a5"}},
	{"id":"moonlit-pond","name":"Moonlit Pond","mode":"dark","about":"Calm blue-grey, like water at night. Easy on the eyes.","tokens":{"bg":"#12181f","panel":"#1a222c","panel-2":"#222c38","raised":"#2a3644","line":"#394758","line-soft":"#2a3542","hover-bg":"#2f3b4a","text":"#e8eef5","muted":"#a8b6c6","faint":"#94a2b3","chosen-bg":"#8fcdf5","chosen-fg":"#0d1b28","accent":"#5f95f0","focus":"#8fcdf5","danger":"#ff8a8a","ok":"#5fd8b0","peach":"#ff9e6d","rose":"#ff6f91","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fd1a5"}},
	{"id":"hot-cocoa","name":"Hot Cocoa","mode":"dark","about":"Warm browns and marshmallow cream. Cosy by the fire.","tokens":{"bg":"#1d1510","panel":"#2a1f18","panel-2":"#352820","raised":"#403028","line":"#58443a","line-soft":"#413229","hover-bg":"#47362d","text":"#f8ecdd","muted":"#cdb29c","faint":"#ad998b","chosen-bg":"#f3d9b1","chosen-fg":"#2a1c12","accent":"#e58f55","focus":"#f3d9b1","danger":"#ff8080","ok":"#7fd8a8","peach":"#ff9e6d","rose":"#ff6f91","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fd1a5"}},
	{"id":"lantern-night","name":"Lantern Night","mode":"dark","about":"Extra contrast: bright words, strong borders. Easiest to see.","tokens":{"bg":"#07060b","panel":"#100e17","panel-2":"#1a1724","raised":"#241f33","line":"#8c86a8","line-soft":"#6a6585","hover-bg":"#433e56","text":"#ffffff","muted":"#e2ddf2","faint":"#b8b0d0","chosen-bg":"#ffd24d","chosen-fg":"#000000","accent":"#5fe3ff","focus":"#ffe066","danger":"#ff9c9c","ok":"#70f0c4","peach":"#ff9e6d","rose":"#ff6f91","grape":"#b49cff","sky":"#7ccbff","mint":"#4fd1a5"}},
	{"id":"paper-and-honey","name":"Paper & Honey","mode":"light","about":"Warm paper and golden honey. The classic Frameling daytime.","tokens":{"bg":"#f3eee6","panel":"#fffaf2","panel-2":"#f7f0e4","raised":"#ffffff","line":"#e2d8c7","line-soft":"#f1e9dd","hover-bg":"#f0e7d8","text":"#2a2533","muted":"#665e73","faint":"#71697c","chosen-bg":"#ffc94a","chosen-fg":"#1d1b26","accent":"#b04f22","focus":"#a86200","danger":"#c93d3d","ok":"#2f9e79","peach":"#ff9e6d","rose":"#ff6f91","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fd1a5"}},
	{"id":"studio-white","name":"Studio White","mode":"light","about":"Clean, neutral and bright. Colours stand out against it.","tokens":{"bg":"#eceef1","panel":"#ffffff","panel-2":"#f4f5f7","raised":"#ffffff","line":"#d3d8de","line-soft":"#e9ecef","hover-bg":"#e4e7eb","text":"#1f2328","muted":"#56606b","faint":"#68717c","chosen-bg":"#8db4ff","chosen-fg":"#0d1a30","accent":"#2457d6","focus":"#2457d6","danger":"#c62f2f","ok":"#1f8f6a","peach":"#ff9e6d","rose":"#ff6f91","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fd1a5"}},
	{"id":"strawberry-milk","name":"Strawberry Milk","mode":"light","about":"Soft pink pastels, sweet and gentle.","tokens":{"bg":"#fbeaee","panel":"#fff7f9","panel-2":"#fadfe5","raised":"#ffffff","line":"#eec6d0","line-soft":"#f7dfe5","hover-bg":"#f4d3db","text":"#3d2630","muted":"#74505d","faint":"#7f5d69","chosen-bg":"#f59ab9","chosen-fg":"#2e1019","accent":"#c02f6c","focus":"#c02f6c","danger":"#c62f3f","ok":"#23916c","peach":"#ff9e6d","rose":"#ff6f91","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fd1a5"}},
	{"id":"sunbeam","name":"Sunbeam","mode":"light","about":"Extra contrast: near-black words on bright paper, strong borders.","tokens":{"bg":"#f1eee7","panel":"#ffffff","panel-2":"#ece8df","raised":"#ffffff","line":"#6e687c","line-soft":"#8a8497","hover-bg":"#e2ddd1","text":"#000000","muted":"#2e2a38","faint":"#554f63","chosen-bg":"#ffc21a","chosen-fg":"#000000","accent":"#0b4cc2","focus":"#b36b00","danger":"#a80f2a","ok":"#0a6a4a","peach":"#ff9e6d","rose":"#ff6f91","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fd1a5"}},
	{"id":"strawberry","name":"Strawberry","mode":"light","about":"Ripe strawberry, cream and little yellow seeds, with a leafy green playhead.","print":"seeds","tokens":{"bg":"#fde7e5","panel":"#fffaf3","panel-2":"#fcebe4","raised":"#ffffff","line":"#f0cfc6","line-soft":"#f8e5dd","hover-bg":"#f6ddd5","text":"#3a1f24","muted":"#74484f","faint":"#8a6166","chosen-bg":"#ffd23f","chosen-fg":"#2a1a10","accent":"#c92c4b","focus":"#24873f","danger":"#a81d36","ok":"#24873f","peach":"#ff9e6d","rose":"#e8456a","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fbf6a"}},
	{"id":"strawberry-night","name":"Strawberry Night","mode":"dark","about":"Strawberries after dark: deep berry, cream words, yellow seeds and a leaf.","print":"seeds","tokens":{"bg":"#1f1216","panel":"#2a181e","panel-2":"#341e25","raised":"#3e242d","line":"#573440","line-soft":"#41262f","hover-bg":"#4a2b35","text":"#fff1ec","muted":"#e0b9bf","faint":"#b18c94","chosen-bg":"#ffd23f","chosen-fg":"#2a1a10","accent":"#ff7d97","focus":"#ffd23f","danger":"#ffa08a","ok":"#8ee39c","peach":"#ff9e6d","rose":"#ff6f8e","grape":"#9b7bff","sky":"#5ab8ff","mint":"#8ee39c"}},
	{"id":"glacier-grid","name":"Glacier Grid","mode":"dark","about":"Charcoal and bright aqua, with a faint camo print around the page.","print":"camo","tokens":{"bg":"#1a1e21","panel":"#22272b","panel-2":"#2a3034","raised":"#333a3f","line":"#434c52","line-soft":"#333a3f","hover-bg":"#3a4247","text":"#edf7f7","muted":"#a8b9bc","faint":"#9aa7aa","chosen-bg":"#22c3d6","chosen-fg":"#0b1a1e","accent":"#7fe0dc","focus":"#5fdcea","danger":"#ff8a80","ok":"#7ddc9c","peach":"#ff9e6d","rose":"#ff6f91","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fd1a5"}},
	{"id":"ice-camo","name":"Ice Camo","mode":"light","about":"White, ice and aqua with charcoal words. Crisp and cool, with a faint camo print.","print":"camo","tokens":{"bg":"#e8f0f1","panel":"#ffffff","panel-2":"#f0f6f7","raised":"#ffffff","line":"#c8d5d8","line-soft":"#e4eaec","hover-bg":"#e2eef0","text":"#1f2629","muted":"#4e5a5e","faint":"#667277","chosen-bg":"#22c3d6","chosen-fg":"#0b1a1e","accent":"#0d7a8c","focus":"#0d7a8c","danger":"#c2353a","ok":"#1d8a5f","peach":"#ff9e6d","rose":"#ff6f91","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fd1a5"}},
	{"id":"lilac-static","name":"Lilac Static","mode":"dark","about":"Dusky violet with soft lavender and a little pastel glow.","tokens":{"bg":"#1a1724","panel":"#231f31","panel-2":"#2b263b","raised":"#353047","line":"#473f5d","line-soft":"#352f47","hover-bg":"#3a354e","text":"#f4f0fb","muted":"#beb3d6","faint":"#a29ab8","chosen-bg":"#c9b8e8","chosen-fg":"#1d1830","accent":"#b9a3f0","focus":"#d9ccf5","danger":"#ff8a9a","ok":"#7ee0b8","peach":"#ff9e6d","rose":"#ff6f91","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fd1a5"}},
	{"id":"lavender-hum","name":"Lavender Hum","mode":"light","about":"Soft lilac and white. Gentle and friendly, like a pastel morning.","tokens":{"bg":"#efeaf8","panel":"#fbf9ff","panel-2":"#f3eefc","raised":"#ffffff","line":"#dbd1ee","line-soft":"#ebe5f7","hover-bg":"#e7e0f5","text":"#2a2438","muted":"#5d5272","faint":"#716688","chosen-bg":"#bba6ea","chosen-fg":"#1d1830","accent":"#6a4fc4","focus":"#6a4fc4","danger":"#c23a4f","ok":"#23866a","peach":"#ff9e6d","rose":"#ff6f91","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fd1a5"}},
	{"id":"gumdrop-night","name":"Gumdrop Night","mode":"dark","about":"Monokai after dark: olive-black with lemon, candy pink, lime and sky blue. Sweet and zingy.","tokens":{"bg":"#1e1f1c","panel":"#272822","panel-2":"#2f302a","raised":"#3e3d32","line":"#56554a","line-soft":"#3f3f36","hover-bg":"#454439","text":"#f8f8f2","muted":"#cfcfc2","faint":"#b5b096","chosen-bg":"#e6db74","chosen-fg":"#272822","accent":"#66d9ef","focus":"#e6db74","danger":"#f92672","ok":"#a6e22e","peach":"#fd971f","rose":"#f92672","grape":"#ae81ff","sky":"#66d9ef","mint":"#a6e22e"}},
	{"id":"gumdrop-day","name":"Gumdrop Day","mode":"light","about":"Monokai in the sunshine: soft cream with tangerine, candy pink and grape.","tokens":{"bg":"#f2f1ea","panel":"#fdfdf8","panel-2":"#f4f3ea","raised":"#ffffff","line":"#dcdacb","line-soft":"#edece2","hover-bg":"#e8e7db","text":"#272822","muted":"#5a594d","faint":"#67655a","chosen-bg":"#fd971f","chosen-fg":"#1a1b16","accent":"#1a7f97","focus":"#c4134f","danger":"#c4134f","ok":"#5a8a00","peach":"#fd971f","rose":"#f92672","grape":"#ae81ff","sky":"#66d9ef","mint":"#a6e22e"}},
	{"id":"batwing","name":"Batwing","mode":"dark","about":"Based on Darcula: charcoal, cool grey words, pumpkin orange and a warm lamp glow.","tokens":{"bg":"#232323","panel":"#2b2b2b","panel-2":"#313335","raised":"#3c3f41","line":"#55595b","line-soft":"#404243","hover-bg":"#444749","text":"#d4dce4","muted":"#a9b7c6","faint":"#a0abb6","chosen-bg":"#ffc66d","chosen-fg":"#2b2b2b","accent":"#e0893f","focus":"#ffc66d","danger":"#ff6b68","ok":"#8fb573","peach":"#cc7832","rose":"#ff6f91","grape":"#9876aa","sky":"#6897bb","mint":"#8fb573"}},
	{"id":"bat-nap","name":"Bat Nap","mode":"light","about":"Darcula's daytime twin: crisp white and grey, inky blue, plum and a warm lamp.","tokens":{"bg":"#f2f2f2","panel":"#ffffff","panel-2":"#f7f8fa","raised":"#ffffff","line":"#d1d1d1","line-soft":"#e8e8e8","hover-bg":"#e4e5e6","text":"#1e1f22","muted":"#4d5157","faint":"#6c707e","chosen-bg":"#a9c4f7","chosen-fg":"#1e1f22","accent":"#0033b3","focus":"#3574f0","danger":"#c7222d","ok":"#067d17","peach":"#ff9e6d","rose":"#ff6f91","grape":"#9b7bff","sky":"#5ab8ff","mint":"#4fd1a5"}},
	{"id":"mocha-kitten","name":"Mocha Puppy","mode":"dark","about":"Catppuccin Mocha: soothing pastels on deep blue-grey, with a lilac chosen colour.","tokens":{"bg":"#181825","panel":"#1e1e2e","panel-2":"#252536","raised":"#313244","line":"#45475a","line-soft":"#323344","hover-bg":"#37384b","text":"#cdd6f4","muted":"#bac2de","faint":"#a6adc8","chosen-bg":"#cba6f7","chosen-fg":"#1e1e2e","accent":"#89b4fa","focus":"#f5c2e7","danger":"#f38ba8","ok":"#a6e3a1","peach":"#fab387","rose":"#f38ba8","grape":"#cba6f7","sky":"#89dceb","mint":"#94e2d5"}},
	{"id":"latte-kitten","name":"Latte Kitten","mode":"light","about":"Catppuccin Latte: milky pastels, cool grey-blue words and a lilac chosen colour.","tokens":{"bg":"#e6e9ef","panel":"#eff1f5","panel-2":"#e6e9ef","raised":"#f7f8fb","line":"#ccd0da","line-soft":"#dee1e8","hover-bg":"#d9dde5","text":"#41445c","muted":"#5c5f77","faint":"#5f6278","chosen-bg":"#cba6f7","chosen-fg":"#1e1e2e","accent":"#1e66f5","focus":"#8839ef","danger":"#d20f39","ok":"#40a02b","peach":"#fe640b","rose":"#e64553","grape":"#8839ef","sky":"#04a5e5","mint":"#179299"}},
	{"id":"retro-groove-night","name":"Retro Groove Night","mode":"dark","about":"Based on Gruvbox: retro browns, warm cream words and earthy, groovy colours.","tokens":{"bg":"#1d2021","panel":"#282828","panel-2":"#32302f","raised":"#3c3836","line":"#5a524c","line-soft":"#413d3a","hover-bg":"#45403d","text":"#fbf1c7","muted":"#d5c4a1","faint":"#bdae93","chosen-bg":"#fabd2f","chosen-fg":"#282828","accent":"#83a598","focus":"#fabd2f","danger":"#fb4934","ok":"#b8bb26","peach":"#fe8019","rose":"#fb4934","grape":"#d3869b","sky":"#83a598","mint":"#8ec07c"}},
	{"id":"retro-groove-day","name":"Retro Groove Day","mode":"light","about":"Gruvbox by day: old paper, dark-roast words and faded seventies colours.","tokens":{"bg":"#f2e5bc","panel":"#fbf1c7","panel-2":"#f2e5bc","raised":"#f9f5d7","line":"#d5c4a1","line-soft":"#e8dbb4","hover-bg":"#e4d5af","text":"#282828","muted":"#504945","faint":"#665c54","chosen-bg":"#fabd2f","chosen-fg":"#282828","accent":"#076678","focus":"#af3a03","danger":"#9d0006","ok":"#79740e","peach":"#af3a03","rose":"#9d0006","grape":"#8f3f71","sky":"#076678","mint":"#427b58"}},
	{"id":"puppy-socks","name":"Puppy Socks","mode":"dark","about":"Trans pink and blue, a rainbow of little touches, knee-high sock stripes and puppy paw prints round the page.","print":"socks","tokens":{"bg":"#1b1724","panel":"#231e2f","panel-2":"#2b2539","raised":"#342d45","line":"#4a4060","line-soft":"#372f48","hover-bg":"#3b334d","text":"#fff5fa","muted":"#d9c9e3","faint":"#b3a6c4","chosen-bg":"#f5a9b8","chosen-fg":"#1d1b26","accent":"#5bcefa","focus":"#5bcefa","danger":"#ff8a8a","ok":"#7fe0b0","peach":"#ffa552","rose":"#f5a9b8","grape":"#b18cff","sky":"#5bcefa","mint":"#7ee08f"}},
	{"id":"kitty-socks","name":"Kitty Socks","mode":"light","about":"Trans blue and pink on white, rainbow touches, knee-high sock stripes and kitty paw prints round the page.","print":"socks","tokens":{"bg":"#f3eef6","panel":"#ffffff","panel-2":"#f7f2fa","raised":"#ffffff","line":"#e2d5ea","line-soft":"#f1eaf5","hover-bg":"#ede4f2","text":"#2a2233","muted":"#5c4f69","faint":"#6e6180","chosen-bg":"#5bcefa","chosen-fg":"#0f1b24","accent":"#c2366e","focus":"#1f7fae","danger":"#c62f3f","ok":"#1f8f6a","peach":"#ff8c3a","rose":"#f5a9b8","grape":"#9b6cf0","sky":"#5bcefa","mint":"#4fbf6a"}},
];

// ---- colour sums ------------------------------------------------------------------------------------------------------

const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (rgb) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
// `share` of a, the rest of b.
const mixed = (a, b, share) => hexOf(rgbOf(a).map((v, i) => v * share + rgbOf(b)[i] * (1 - share)));
function brightness(hex) {
	const [r, g, b] = rgbOf(hex).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrastOf = (a, b) => (Math.max(brightness(a), brightness(b)) + 0.05) / (Math.min(brightness(a), brightness(b)) + 0.05);

// The colour, moved towards white or black only as far as it needs to stand out from every one of these surfaces by `min`.
function readable(colour, surfaces, min) {
	const least = (c) => Math.min(...surfaces.map((s) => contrastOf(c, s)));
	for (let step = 0; step <= 20; step++) {
		const found = ['#ffffff', '#000000'].map((end) => mixed(end, colour, step / 20)).filter((c) => least(c) >= min);
		if (found.length) {
			return found.sort((a, b) => least(b) - least(a))[0];
		}
	}
	return least('#ffffff') > least('#000000') ? '#ffffff' : '#000000';
}

function hueOf(hex) {
	const [r, g, b] = rgbOf(hex);
	const max = Math.max(r, g, b);
	const d = max - Math.min(r, g, b);
	return !d ? 0 : 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
}
const hueGap = (a, b) => 180 - Math.abs(180 - Math.abs(hueOf(a) - hueOf(b)));

// ---- a theme's tokens as the board's ----------------------------------------------------------------------------------

const WORDS = 4.5; // WCAG contrast for text
const SHAPES = 3; // and for marks that are not text

function boardTokens(theme) {
	const t = theme.tokens;
	if (!t) {
		return {};
	}
	const dark = theme.mode === 'dark';
	const soft = (c) => mixed(c, t.panel, dark ? 0.16 : 0.12);
	const surfaces = [t.bg, t.panel, t['panel-2'], t.raised];
	const words = (c, also = []) => readable(c, [...surfaces, ...also], WORDS);
	const out = {
		bg: t.bg, panel: t.panel, field: dark ? t.bg : t.raised, sunk: t['panel-2'], soft: t['panel-2'], well: mixed(t['panel-2'], t.bg, 0.5), hover: t['hover-bg'],
		ink: words(t.text), 'ink-2': words(mixed(t.text, t.muted, 0.6)), muted: words(t.muted),
		line: t.line, 'line-soft': t['line-soft'], 'line-strong': readable(mixed(t.line, t.muted, 0.6), [t.panel], 1.6),
		'accent-soft': soft(t.accent), chosen: t['chosen-bg'], 'on-chosen': readable(t['chosen-fg'], [t['chosen-bg']], WORDS), focus: readable(t.focus, [t.bg, t.panel], SHAPES),
		rose: t.rose, sky: t.sky,
	};
	out['well-2'] = mixed(t.accent, out.well, 0.1);
	// A colour with a meaning: as words on the page and on its own soft tint, that tint, its edge, and the words on it.
	for (const [name, from] of [['accent', t.accent], ['good', t.ok], ['warn', t.peach], ['bad', t.danger]]) {
		const tint = name === 'accent' ? out['accent-soft'] : soft(from);
		out[name] = words(from, [tint]);
		if (name !== 'accent') {
			out[`${name}-ink`] = out[name];
		}
		out[`${name}-soft`] = tint;
		out[`${name}-line`] = mixed(from, t.panel, 0.45);
		out[`on-${name}`] = readable(dark ? t.bg : '#ffffff', [out[name]], WORDS);
	}
	// The second colour of a chart: of the theme's own, the one furthest round the wheel from the accent.
	const other = [t.peach, t.rose, t.grape, t.sky, t.mint].sort((a, b) => hueGap(b, out.accent) - hueGap(a, out.accent))[0];
	out['chart-2'] = readable(other, [t.panel], SHAPES);
	out.shadow = dark ? 'rgb(0 0 0 / 45%)' : 'rgb(20 25 40 / 14%)';
	out.backdrop = dark ? 'rgb(0 0 0 / 55%)' : 'rgb(20 25 40 / 25%)';
	return out;
}

// ---- the choice -------------------------------------------------------------------------------------------------------

const THEME_KEY = 'pb-themes';
const THEME_DEFAULTS = { mode: 'light', day: 'board', night: 'midnight-sketchbook', prints: true };
const themeById = (id) => THEMES.find((t) => t.id === id);

function themeChoice() {
	let saved = {};
	try {
		saved = JSON.parse(localStorage.getItem(THEME_KEY)) || {};
	} catch {
		// nothing saved, or storage is off: the board's own look
	}
	return {
		mode: ['light', 'dark', 'auto'].includes(saved.mode) ? saved.mode : THEME_DEFAULTS.mode,
		day: themeById(saved.day) ? saved.day : THEME_DEFAULTS.day,
		night: themeById(saved.night) ? saved.night : THEME_DEFAULTS.night,
		prints: saved.prints !== false,
	};
}

// The theme that is on now. Any theme can be either pick, however light or dark it is.
function themeNow(choice = themeChoice()) {
	const night = choice.mode === 'dark' || (choice.mode === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
	return themeById(night ? choice.night : choice.day);
}

let themeSet = []; // the properties the last theme set, taken off again before the next

function applyTheme(choice = themeChoice()) {
	const theme = themeNow(choice);
	const root = document.documentElement;
	themeSet.forEach((name) => root.style.removeProperty(name));
	const tokens = boardTokens(theme);
	themeSet = Object.keys(tokens).map((k) => `--${k}`);
	Object.entries(tokens).forEach(([k, v]) => root.style.setProperty(`--${k}`, v));
	root.style.colorScheme = theme.mode; // scroll bars, selects and date fields
	root.dataset.theme = theme.mode;
	if (theme.print && choice.prints) {
		root.dataset.print = theme.print;
	} else {
		delete root.dataset.print;
	}
	const bar = document.querySelector('meta[name="theme-color"]');
	if (bar) {
		bar.content = tokens.panel || '#ffffff'; // the browser's own bar on a phone
	}
}

function chooseTheme(change) {
	const next = { ...themeChoice(), ...change };
	try {
		localStorage.setItem(THEME_KEY, JSON.stringify(next));
	} catch {
		// storage is off: it lasts until the page is closed
	}
	applyTheme(next);
	return next;
}

// ---- the picker -------------------------------------------------------------------------------------------------------

// A small picture of the board in a theme's colours. The tokens are set on the element, so it never touches the page.
function themePicture(theme) {
	const n = document.createElement('span');
	n.className = `theme-pic${theme.tokens ? '' : ' own'}`;
	n.setAttribute('aria-hidden', 'true');
	Object.entries(boardTokens(theme)).forEach(([k, v]) => n.style.setProperty(`--${k}`, v));
	n.innerHTML = '<span class="tp-top"><i></i><b></b><b></b><b></b></span><span class="tp-cols"><span><em></em><em class="is-warn"></em></span><span><em class="is-chosen"></em><em></em></span><span><em class="is-good"></em></span></span>';
	return n;
}

function openThemes() {
	let box = document.querySelector('#themes');
	if (!box) {
		box = document.createElement('dialog');
		box.id = 'themes';
		box.setAttribute('aria-labelledby', 'themes-title');
		box.innerHTML = `<form method="dialog"><div class="theme-head"><h2 id="themes-title">Themes</h2>
			<div class="theme-modes" role="radiogroup" aria-label="Mode"></div><p class="hint" id="theme-now" role="status"></p></div>
			<div class="theme-grid"></div>
			<label class="theme-prints"><input type="checkbox"> Show the print some themes have round the page</label>
			<menu><button value="close" class="primary">Done</button></menu></form>`;
		document.body.append(box);
		box.addEventListener('click', (ev) => {
			if (ev.target === box) {
				box.close();
			}
		});
		const modes = box.querySelector('.theme-modes');
		for (const [id, label] of [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]) {
			const n = document.createElement('label');
			n.innerHTML = `<input type="radio" name="theme-mode" value="${id}"><span>${label}</span>`;
			n.firstChild.addEventListener('change', () => show(chooseTheme({ mode: id })));
			modes.append(n);
		}
		box.querySelector('.theme-prints input').addEventListener('change', (ev) => show(chooseTheme({ prints: ev.target.checked })));
		for (const theme of THEMES) {
			const card = document.createElement('div');
			card.className = 'theme-card';
			card.dataset.id = theme.id;
			card.title = theme.about;
			const name = document.createElement('strong');
			name.textContent = theme.name;
			const uses = document.createElement('span');
			uses.className = 'theme-uses';
			for (const [slot, label] of [['day', 'Day'], ['night', 'Night']]) {
				const b = document.createElement('button');
				b.type = 'button';
				b.dataset.slot = slot;
				b.textContent = label;
				b.setAttribute('aria-label', `${theme.name}: use it ${slot === 'day' ? 'by day' : 'at night'}`);
				// Picking one shows it at once, unless Auto is on: then the computer says which of the two is.
				b.addEventListener('click', () => show(chooseTheme({ [slot]: theme.id, ...(themeChoice().mode === 'auto' ? {} : { mode: slot === 'day' ? 'light' : 'dark' }) })));
				uses.append(b);
			}
			card.append(themePicture(theme), name, uses);
			box.querySelector('.theme-grid').append(card);
		}
	}
	const show = (choice) => {
		box.querySelector(`.theme-modes input[value="${choice.mode}"]`).checked = true;
		box.querySelector('.theme-prints input').checked = choice.prints;
		box.querySelector('#theme-now').textContent = `${themeById(choice.day).name} by day, ${themeById(choice.night).name} at night. ${choice.mode === 'auto' ? 'Follows this computer' : choice.mode === 'light' ? 'The day one is on' : 'The night one is on'}. Kept in this browser.`;
		for (const card of box.querySelectorAll('.theme-card')) {
			card.classList.toggle('on', card.dataset.id === themeNow(choice).id);
			for (const b of card.querySelectorAll('button')) {
				b.setAttribute('aria-pressed', String(choice[b.dataset.slot] === card.dataset.id));
			}
		}
	};
	show(themeChoice());
	box.showModal();
	const on = box.querySelector('.theme-card.on');
	if (on) {
		on.scrollIntoView({ block: 'nearest' });
	}
}

if (typeof document === 'undefined') {
	module.exports = { THEMES, boardTokens, contrastOf, hueGap }; // for the tests
} else {
	applyTheme();
	matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());
	window.addEventListener('storage', (ev) => ev.key === THEME_KEY && applyTheme()); // picked in another tab
	document.addEventListener('DOMContentLoaded', () => {
		const print = document.createElement('div');
		print.className = 'theme-print';
		print.setAttribute('aria-hidden', 'true');
		document.body.prepend(print);
		const button = document.querySelector('#open-themes');
		if (button) {
			button.addEventListener('click', openThemes);
		}
	});
}
