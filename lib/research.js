'use strict';

// Research: the full outcome of research somebody did, kept once for every project, so nobody researches the same thing
// twice. Global like the rules (not under a project). data/research/<id>.json is the current version of an entry,
// <id>.history.jsonl keeps the last HISTORY_MAX versions (one JSON line each, findings included), and
// data/research-settings.json holds the two age limits.
//
// Findings go stale. Every read carries the entry's age and a standing warning that gets stronger with age: past
// warnDays ("old") and past staleDays ("stale"), both counted from the last time somebody checked the findings still hold.
// A new version counts as a check, since the person writing it has just looked.

const fs = require('fs');
const path = require('path');

const DAY = 86400000;
const HISTORY_MAX = 50;
const MAX_FINDINGS = 1024 * 1024; // findings and outcomes each
const MAX_CHECKS = 20;
const DEFAULT_LIMITS = { warnDays: 30, staleDays: 90 };

function envDays(name, dflt) {
	const n = Number(process.env[name]);
	return Number.isFinite(n) && n >= 0 && process.env[name] !== '' && process.env[name] !== undefined ? n : dflt;
}

// ---- the file `pb research put` takes ---------------------------------------------------------------------------------
//
//   ---
//   title: Which GPU API for the bench
//   question: What does WebGPU on Linux give us over Vulkan for these tests?
//   sources:
//     - https://example.org/one
//     - https://example.org/two
//   tags: gpu, webgpu
//   projects: godotwebgpu, barro
//   produced-by: research assistant
//   id: 12
//   ---
//   (the findings, in markdown, in full)
//   # Outcomes
//   (optional: what the finished research concluded, in full)
//
// Only title is needed (a first "# Heading" stands in for it). A list is "a, b" on the line or "- item" lines under it.
// id: names the entry to add a version to; without it an entry with the same title gets the new version.
// A line that is exactly "# Outcomes" (any case) splits the body: above it the findings, below it the outcomes, which is
// where finished research puts its full conclusions (what was decided, what worked, what to do). An entry with outcomes
// reads as finished; one without as in progress.
const HEADER_KEYS = { title: 'title', question: 'question', sources: 'sources', source: 'sources', tags: 'tags', tag: 'tags', projects: 'projects', project: 'projects', 'produced-by': 'producedBy', producedby: 'producedBy', 'produced by': 'producedBy', by: 'producedBy', id: 'id', note: 'note' };
const LIST_KEYS = new Set(['sources', 'tags', 'projects']);

const tidy = (t) => {
	const s = String(t).replace(/^\n+/, '').replace(/\s+$/, '');
	return s ? `${s}\n` : '';
};

function parseMarkdown(text) {
	const src = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
	const out = {};
	let body = src;
	const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(src);
	if (m) {
		body = src.slice(m[0].length);
		let list = null;
		for (const line of m[1].split('\n')) {
			const item = /^\s+-\s+(.*)$/.exec(line) || /^-\s+(.*)$/.exec(line);
			if (item && list) {
				out[list].push(item[1].trim());
				continue;
			}
			const kv = /^([A-Za-z][\w -]*?)\s*:\s*(.*)$/.exec(line);
			list = null;
			if (!kv) {
				continue;
			}
			const key = HEADER_KEYS[kv[1].trim().toLowerCase()];
			if (!key) {
				continue;
			}
			if (LIST_KEYS.has(key)) {
				out[key] = out[key] || [];
				const v = kv[2].trim();
				if (v) {
					out[key].push(...v.split(/\s*,\s*/).filter(Boolean));
				} else {
					list = key;
				}
			} else {
				out[key] = kv[2].trim();
			}
		}
	}
	if (!out.title) {
		const h = /^#\s+(.+?)\s*#*\s*$/m.exec(body);
		if (h) {
			out.title = h[1];
		}
	}
	const split = /^#[ \t]+outcomes[ \t]*#*[ \t]*$/im.exec(body);
	if (split) {
		out.outcomes = tidy(body.slice(split.index + split[0].length));
		body = body.slice(0, split.index);
	}
	out.findings = tidy(body);
	return out;
}

// ---- age and the warning ------------------------------------------------------------------------------------------------

function levelFor(checkedDays, limits) {
	return checkedDays >= limits.staleDays ? 'stale' : checkedDays >= limits.warnDays ? 'old' : 'fresh';
}

function warningFor(level, checkedDays, limits, id) {
	const base = 'Findings can go stale: check they still hold before you rely on them, and sooner if what was built from them is not meeting expectations.';
	if (level === 'stale') {
		return `STALE WARNING: last checked ${checkedDays} days ago (over ${limits.staleDays}). Treat this as a lead, not a fact. Re-verify the claims that matter against their sources before building on it, then \`pb research checked ${id}\` (or \`pb research put\` the corrected findings). ${base}`;
	}
	if (level === 'old') {
		return `OLD WARNING: last checked ${checkedDays} days ago (over ${limits.warnDays}). Re-check the claims you depend on before relying on them. ${base}`;
	}
	return `WARNING: ${base}`;
}

function createResearch({ dataDir, writeJson, readJson, httpError, now, idRe, onChange }) {
	const dir = path.join(dataDir, 'research');
	const settingsFile = path.join(dataDir, 'research-settings.json');
	const entries = new Map();
	let limits = { ...DEFAULT_LIMITS, warnDays: envDays('PB_RESEARCH_WARN_DAYS', DEFAULT_LIMITS.warnDays), staleDays: envDays('PB_RESEARCH_STALE_DAYS', DEFAULT_LIMITS.staleDays) };
	let seq = 0;

	try {
		const saved = readJson(settingsFile);
		limits = { warnDays: Number.isFinite(saved.warnDays) ? saved.warnDays : limits.warnDays, staleDays: Number.isFinite(saved.staleDays) ? saved.staleDays : limits.staleDays };
	} catch {
		// no settings saved yet: the defaults stand
	}
	if (fs.existsSync(dir)) {
		for (const f of fs.readdirSync(dir)) {
			if (f.endsWith('.json')) {
				try {
					const rec = readJson(path.join(dir, f));
					entries.set(String(rec.id), rec);
					seq = Math.max(seq, Number(rec.id) || 0);
				} catch (e) {
					console.error(`research ${f}: ${e.message}`);
				}
			}
		}
	}

	const file = (id) => path.join(dir, `${id}.json`);
	const historyFile = (id) => path.join(dir, `${id}.history.jsonl`);

	function readHistory(id) {
		try {
			return fs.readFileSync(historyFile(id), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
		} catch {
			return [];
		}
	}

	function appendHistory(rec, by, note) {
		const line = { version: rec.version, at: rec.updated, by, note: note || '', title: rec.title, question: rec.question, findings: rec.findings, outcomes: rec.outcomes || '', sources: rec.sources, tags: rec.tags, projects: rec.projects, producedBy: rec.producedBy };
		fs.mkdirSync(dir, { recursive: true });
		fs.appendFileSync(historyFile(rec.id), JSON.stringify(line) + '\n');
		const all = readHistory(rec.id);
		if (all.length > HISTORY_MAX) {
			const tmp = `${historyFile(rec.id)}.tmp-${process.pid}`;
			fs.writeFileSync(tmp, all.slice(-HISTORY_MAX).map((l) => JSON.stringify(l)).join('\n') + '\n');
			fs.renameSync(tmp, historyFile(rec.id));
		}
	}

	// Adds age and the warning to an entry, as every read shows them. The date the limits are read against is the last check.
	function view(rec, nowMs = Date.now()) {
		const days = (iso) => Math.max(0, Math.floor((nowMs - Date.parse(iso || rec.created)) / DAY));
		const checkedDays = days(rec.lastChecked);
		const level = levelFor(checkedDays, limits);
		return { ...rec, outcomes: rec.outcomes || '', finished: !!(rec.outcomes || '').trim(), ageDays: days(rec.created), updatedDays: days(rec.updated), checkedDays, level, warning: warningFor(level, checkedDays, limits, rec.id) };
	}

	const meta = (rec) => {
		const { findings, outcomes, checks, ...rest } = view(rec);
		return { ...rest, size: Buffer.byteLength(findings), outcomesSize: Buffer.byteLength(outcomes) };
	};

	const strList = (v, what, max = 100, each = 500) => {
		if (v === undefined || v === null) {
			return undefined;
		}
		const list = (typeof v === 'string' ? v.split(/\s*,\s*/) : v);
		if (!Array.isArray(list) || !list.every((x) => typeof x === 'string')) {
			throw httpError(400, `${what} must be a list of strings`);
		}
		return [...new Set(list.map((x) => x.trim().slice(0, each)).filter(Boolean))].slice(0, max);
	};

	const sameTitle = (a, b) => String(a).trim().toLowerCase().replace(/\s+/g, ' ') === String(b).trim().toLowerCase().replace(/\s+/g, ' ');

	function save(rec) {
		entries.set(rec.id, rec);
		writeJson(file(rec.id), rec);
	}

	// Create, or add a version. POST and PUT both land here. `markdown` is the file `pb research put` reads; the other
	// fields override what it says. Without an id, an entry with the same title takes the new version.
	function put(body, actor, session) {
		const parsed = typeof body.markdown === 'string' ? parseMarkdown(body.markdown) : {};
		const get = (k) => (body[k] !== undefined && body[k] !== null && body[k] !== '' ? body[k] : parsed[k]);
		let id = get('id');
		id = id === undefined ? null : String(id);
		if (id !== null && !idRe.test(id)) {
			throw httpError(400, `bad research id "${id}"`);
		}
		const title = String(get('title') || '').trim();
		let existing = id !== null ? entries.get(id) : null;
		if (id !== null && !existing) {
			throw httpError(404, `no research entry ${id} to add a version to (leave id out to make a new one)`);
		}
		if (!existing && title) {
			existing = [...entries.values()].find((e) => sameTitle(e.title, title)) || null;
		}
		const findings = body.findings !== undefined ? body.findings : parsed.findings;
		if (existing && (findings === undefined || findings === null) && body.markdown === undefined) {
			// an edit that only touches fields: keep the findings as they are
		} else if (typeof findings !== 'string' || !findings.trim()) {
			throw httpError(400, 'research needs its findings, in full: put them after the header of the markdown file (or in "findings")');
		}
		if (typeof findings === 'string' && Buffer.byteLength(findings) > MAX_FINDINGS) {
			throw httpError(413, `findings are over ${MAX_FINDINGS / 1024 / 1024} MB`);
		}
		// Outcomes: what finished research concluded. Left out, an entry keeps the ones it has; "" clears them.
		const outcomes = body.outcomes !== undefined && body.outcomes !== null ? body.outcomes : parsed.outcomes;
		if (outcomes !== undefined && typeof outcomes !== 'string') {
			throw httpError(400, 'outcomes must be markdown text');
		}
		if (typeof outcomes === 'string' && Buffer.byteLength(outcomes) > MAX_FINDINGS) {
			throw httpError(413, `outcomes are over ${MAX_FINDINGS / 1024 / 1024} MB`);
		}
		if (!title && !existing) {
			throw httpError(400, 'research needs a title (title: in the header, or a first "# Heading")');
		}
		if (existing && body.ifVersion !== undefined && body.ifVersion !== null && Number(body.ifVersion) !== existing.version) {
			throw httpError(409, `research ${existing.id} is at version ${existing.version}, not ${body.ifVersion}: someone changed it meanwhile`);
		}
		const t = now();
		const by = String(get('producedBy') || session || actor || '').slice(0, 120);
		const pick = (k, list) => (get(k) !== undefined ? list(get(k)) : undefined);
		const next = {
			title: title || existing.title,
			question: get('question') !== undefined ? String(get('question')).slice(0, 4000) : existing ? existing.question : '',
			findings: typeof findings === 'string' ? (findings.endsWith('\n') ? findings : `${findings}\n`) : existing.findings,
			sources: pick('sources', (v) => strList(v, 'sources')) ?? (existing ? existing.sources : []),
			tags: pick('tags', (v) => strList(v, 'tags', 30, 40).map((x) => x.toLowerCase())) ?? (existing ? existing.tags : []),
			projects: pick('projects', (v) => strList(v, 'projects', 30, 80)) ?? (existing ? existing.projects : []),
			producedBy: by || (existing ? existing.producedBy : ''),
			outcomes: typeof outcomes === 'string' ? tidy(outcomes) : existing ? existing.outcomes || '' : '',
		};
		const before = existing ? existing.outcomes || '' : '';
		if (next.outcomes !== before) {
			next.outcomesAt = next.outcomes ? now() : null;
			next.outcomesBy = next.outcomes ? String(body.outcomesBy || by || actor || '').slice(0, 120) : null;
		}
		let rec;
		if (existing) {
			// An edit from the page that fixes a typo is not a new look at the findings: it passes checked: false.
			const touch = body.checked !== false;
			rec = { ...existing, ...next, updated: t, version: existing.version + 1 };
			if (touch) {
				rec.lastChecked = t;
				rec.lastCheckedBy = by || actor;
			}
		} else {
			seq += 1;
			rec = { id: String(seq), ...next, created: t, createdBy: by || actor, updated: t, lastChecked: t, lastCheckedBy: by || actor, checks: [], version: 1 };
		}
		save(rec);
		appendHistory(rec, by || actor, body.note);
		onChange('put', rec.id);
		return { created: !existing, entry: view(rec) };
	}

	function mustHave(id) {
		const rec = entries.get(String(id));
		if (!rec) {
			throw httpError(404, `no research entry ${id} (pb research lists them)`);
		}
		return rec;
	}

	function checked(id, body, actor, session) {
		const rec = mustHave(id);
		const t = now();
		const by = String(body.by || session || actor || '').slice(0, 120);
		const next = { ...rec, lastChecked: t, lastCheckedBy: by, checks: [...(rec.checks || []), { at: t, by, note: String(body.note || '').slice(0, 1000) }].slice(-MAX_CHECKS) };
		save(next);
		onChange('checked', next.id);
		return view(next);
	}

	function remove(id) {
		const rec = mustHave(id);
		entries.delete(rec.id);
		for (const f of [file(rec.id), historyFile(rec.id)]) {
			fs.rmSync(f, { force: true });
		}
		onChange('delete', rec.id);
		return { deleted: rec.id };
	}

	// An old version, as it was then; its age is still counted from its own date.
	function atVersion(rec, version) {
		const n = Number(version);
		if (n === rec.version) {
			return view(rec);
		}
		const old = readHistory(rec.id).find((l) => l.version === n);
		if (!old) {
			throw httpError(404, `research ${rec.id} has no version ${version} (it keeps the last ${HISTORY_MAX})`);
		}
		return { ...view({ ...rec, ...old, updated: old.at }), version: n, latest: rec.version, note: old.note };
	}

	function list({ tag, q } = {}) {
		const terms = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
		return [...entries.values()]
			.filter((e) => !tag || (e.tags || []).includes(String(tag).toLowerCase()))
			.filter((e) => {
				const hay = `${e.id} ${e.title} ${e.question} ${e.findings} ${e.outcomes || ''} ${(e.sources || []).join(' ')} ${(e.tags || []).join(' ')} ${(e.projects || []).join(' ')}`.toLowerCase();
				return terms.every((t) => hay.includes(t));
			})
			.sort((a, b) => (a.updated < b.updated ? 1 : -1))
			.map(meta);
	}

	function setLimits(body) {
		const warn = body.warnDays === undefined ? limits.warnDays : Number(body.warnDays);
		const stale = body.staleDays === undefined ? limits.staleDays : Number(body.staleDays);
		if (!Number.isFinite(warn) || !Number.isFinite(stale) || warn < 0 || stale < warn) {
			throw httpError(400, 'send {warnDays, staleDays}: whole days, 0 or more, and staleDays not under warnDays');
		}
		limits = { warnDays: Math.floor(warn), staleDays: Math.floor(stale) };
		writeJson(settingsFile, limits);
		onChange('settings', null);
		return limits;
	}

	// /api/research/...: rest is the path after "research". Returns {status, data}; server.js sends it.
	function route(method, rest, query, body, { actor, session, userOnly }) {
		const [id, verb] = rest;
		if (!id) {
			if (method === 'GET') {
				return { data: { settings: limits, entries: list({ tag: query.get('tag'), q: query.get('q') || query.get('grep') }) } };
			}
			if (method === 'POST' || method === 'PUT') {
				const r = put(body, actor, session);
				return { status: r.created ? 201 : 200, data: r };
			}
		} else if (id === 'settings') {
			if (method === 'GET') {
				return { data: limits };
			}
			if (method === 'PUT') {
				userOnly(actor);
				return { data: setLimits(body) };
			}
		} else if (!verb) {
			if (method === 'GET') {
				const rec = mustHave(id);
				const hist = readHistory(rec.id).map(({ version, at, by, note }) => ({ version, at, by, note }));
				const shown = query.get('version') ? atVersion(rec, query.get('version')) : view(rec);
				return { data: { ...shown, versions: hist } };
			}
			if (method === 'PUT' || method === 'PATCH') {
				const rec = mustHave(id);
				const r = put({ ...body, id: rec.id }, actor, session);
				return { data: r };
			}
			if (method === 'DELETE') {
				userOnly(actor);
				return { data: remove(id) };
			}
		} else if (verb === 'checked' && method === 'POST') {
			return { data: checked(id, body, actor, session) };
		}
		throw httpError(404, `no route ${method} /api/research/${rest.join('/')}`);
	}

	// What the search reads: every entry in full.
	const all = () => [...entries.values()].map((e) => view(e));
	const count = () => entries.size;

	return { route, put, list, view, all, count, limits: () => limits };
}

module.exports = { createResearch, parseMarkdown, levelFor, warningFor, DEFAULT_LIMITS };
