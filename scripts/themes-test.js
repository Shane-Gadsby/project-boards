'use strict';
// The colour themes: every one readable, every token style.css uses defined, and the board's own values the same in both
// places they are written.
const fs = require('fs');
const path = require('path');
const { THEMES, boardTokens, contrastOf } = require('../public/themes.js');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
const bad = [];
const values = (block) => Object.fromEntries([...block.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const root = values(css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {'))));
const own = values(css.slice(css.indexOf('.theme-pic.own {'), css.indexOf('}', css.indexOf('.theme-pic.own {'))));
for (const [k, v] of Object.entries(own)) {
	if (root[k] !== v) {
		bad.push(`--${k} is ${root[k]} in :root and ${v} in .theme-pic.own`);
	}
}
// What a theme sets, against what the page uses: a colour the page has and a theme does not set would stay the board's own.
const colours = Object.keys(root).filter((k) => /^(#|rgb)/.test(root[k]));
const PAIRS = [ // the words, what they are on, the least contrast
	...['ink', 'ink-2', 'muted', 'accent', 'good', 'warn', 'bad'].flatMap((w) => ['bg', 'panel', 'field', 'sunk', 'soft', 'well', 'hover'].map((s) => [w, s, s === 'hover' ? 4 : 4.5])),
	...['accent', 'good', 'warn', 'bad'].flatMap((c) => [[c, `${c}-soft`, 4.5], [`on-${c}`, c, 4.5], ['ink', `${c}-soft`, 4.5]]),
	['on-chosen', 'chosen', 4.5], ['focus', 'bg', 3], ['focus', 'panel', 3], ['chart-2', 'panel', 3], ['accent', 'panel', 3],
];
const ids = new Set();
for (const theme of THEMES) {
	if (ids.has(theme.id)) {
		bad.push(`two themes are called ${theme.id}`);
	}
	ids.add(theme.id);
	if (!theme.tokens) {
		continue; // the board's own
	}
	const t = boardTokens(theme);
	for (const k of colours) {
		if (!t[k]) {
			bad.push(`${theme.id} does not set --${k}`);
		}
	}
	for (const [a, b, min] of PAIRS) {
		const got = contrastOf(t[a], t[b]);
		if (got < min - 0.005) {
			bad.push(`${theme.id}: ${a} on ${b} is ${got.toFixed(2)}, under ${min}`);
		}
	}
}
for (const [, name] of css.matchAll(/var\(--([\w-]+)[,)]/g)) {
	if (!css.includes(`--${name}:`) && !root[name] && !['at', 'rows', 'cols'].includes(name)) {
		bad.push(`style.css uses --${name}, which nothing defines`);
	}
}
if (bad.length) {
	console.log(`FAIL themes\n  ${[...new Set(bad)].join('\n  ')}`);
	process.exit(1);
}
console.log(`themes ok: ${THEMES.length}, ${PAIRS.length} pairs each`);
