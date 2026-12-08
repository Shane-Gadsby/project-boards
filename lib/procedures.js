'use strict';

// Procedures: known ways of testing, shared by every project. A global set the user edits on the board (data/procedures/),
// and per-project ones that add to it, replace one of it (same id) or extend one (`extends: <global id>`).
//
// Layout: <root>/<id>.json (the current version, with its findings and last check), <id>.history.jsonl (the last
// HISTORY_MAX versions), <id>.files/<name> (harness scripts attached to it). <root> is data/procedures, or
// data/projects/<slug>/procedures for a project's own.
//
// The text format (pb proc put, the page's editor, the seeds in seeds/procedures/*.md) is parsed and written here too.

const fs = require('fs');
const path = require('path');

const HISTORY_MAX = 50;
const STALE_DAYS = 30;
const MAX_TEXT = 200 * 1024;
const MAX_FILE = 512 * 1024;
const MAX_FILES = 24;
const RESERVED_IDS = ['suggest', 'brief', 'format'];
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;

// The long text fields, in the order they are written and shown. `heading` is what the markdown format calls each.
const TEXT_FIELDS = [
	['useWhen', 'Use when'], ['dontUseWhen', "Don't use when"], ['prerequisites', 'Prerequisites'], ['requiredFlags', 'Required flags'],
	['forbiddenFlags', 'Forbidden flags'], ['steps', 'Steps'], ['traps', 'Traps'], ['cleanup', 'Cleanup'], ['evidence', 'Evidence'],
	['example', 'Example'], ['brief', 'Brief'],
];
const SECTION_NAMES = {
	'use when': 'useWhen', "don't use when": 'dontUseWhen', 'dont use when': 'dontUseWhen', 'gives wrong answers when': 'dontUseWhen',
	prerequisites: 'prerequisites', 'required flags': 'requiredFlags', 'forbidden flags': 'forbiddenFlags', steps: 'steps', how: 'steps',
	checks: 'checks', check: 'checks', 'check it worked': 'checks', traps: 'traps', cleanup: 'cleanup', evidence: 'evidence', example: 'example', brief: 'brief',
};
const HEADER_KEYS = ['id', 'title', 'tags', 'extends', 'triggers', 'source', 'files', 'verified'];
// Text that is appended to the parent's when a procedure extends another; every other field of the child replaces.
const APPENDED = ['prerequisites', 'steps', 'traps', 'cleanup'];

const STOP = new Set('a an and are as at be by do for from how i if in is it of on or so that the then this to up use we what when with you my me not no can will just into than about over also'.split(' '));
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));

function csv(v) {
	return (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => String(s).trim()).filter(Boolean);
}

// ---------------------------------------------------------------------------------------------------------------
// The markdown format

// Lines that start a heading, leaving out anything inside a fenced code block (a "# comment" in a shell snippet is no heading).
function splitSections(text, level) {
	const lines = text.split('\n');
	const out = [];
	let fence = null;
	let cur = { heading: null, body: [] };
	const mark = '#'.repeat(level);
	for (const line of lines) {
		const f = /^\s*(```+|~~~+)/.exec(line);
		if (f) {
			if (!fence) {
				fence = f[1][0];
			} else if (f[1][0] === fence) {
				fence = null;
			}
		}
		const h = !fence && new RegExp(`^${mark} +(.+?) *#*$`).exec(line);
		if (h) {
			out.push(cur);
			cur = { heading: h[1].trim(), body: [] };
		} else {
			cur.body.push(line);
		}
	}
	out.push(cur);
	return out.map((s) => ({ heading: s.heading, text: s.body.join('\n').replace(/^\n+|\s+$/g, '') }));
}

// "### name", a fenced command, "Fix: how to put it right".
function parseChecks(text, bad) {
	const parts = splitSections(text, 3);
	const checks = [];
	for (const part of parts) {
		if (part.heading === null && !/```/.test(part.text)) {
			if (part.text) {
				bad(`the Checks section has text before its first "### name" check: put each check under its own ### heading with a fenced command`);
			}
			continue;
		}
		const m = /```[a-z]*\n([\s\S]*?)\n```/.exec(part.text);
		if (!m) {
			bad(`check "${part.heading || 'check'}" has no fenced command (a \`\`\`sh block that exits 0 for pass)`);
			continue;
		}
		const rest = (part.text.slice(0, m.index) + part.text.slice(m.index + m[0].length)).split('\n');
		const fix = [];
		const desc = [];
		let inFix = false;
		for (const l of rest) {
			const fm = /^Fix:\s*(.*)$/i.exec(l);
			if (fm) {
				inFix = true;
				fix.push(fm[1]);
			} else if (inFix && l.trim()) {
				fix.push(l.trim());
			} else {
				inFix = false;
				if (l.trim()) {
					desc.push(l.trim());
				}
			}
		}
		checks.push({ name: part.heading || 'check', run: m[1].trim(), fix: fix.join(' ').trim(), desc: desc.join(' ') });
	}
	return checks;
}

// text -> a body for upsert. Throws {message} (the caller wraps it into a 400) naming what is wrong.
function parseMarkdown(text, httpError) {
	const bad = (msg) => {
		throw httpError(400, `procedure text: ${msg}`);
	};
	let src = String(text || '').replace(/\r\n/g, '\n');
	const body = {};
	const head = /^---\n([\s\S]*?)\n---[ \t]*(\n|$)/.exec(src);
	if (head) {
		src = src.slice(head[0].length);
		for (const line of head[1].split('\n')) {
			if (!line.trim() || line.trim().startsWith('#')) {
				continue;
			}
			const m = /^([a-z-]+):\s*(.*)$/i.exec(line);
			if (!m || !HEADER_KEYS.includes(m[1].toLowerCase())) {
				bad(`header line "${line.slice(0, 60)}" is not one of ${HEADER_KEYS.join(', ')} (key: value, one line each)`);
			}
			const k = m[1].toLowerCase();
			const v = m[2].trim();
			if (k === 'tags' || k === 'triggers' || k === 'files') {
				body[k] = csv(v);
			} else if (k === 'verified') {
				const vm = /^(\d{4}-\d\d-\d\d(?:T[\d:.]+Z?)?)\s+(\S+)\s+(ok|broke)\b\s*(.*)$/.exec(v);
				if (!vm) {
					bad('verified: is "<date> <who> ok|broke [note]", e.g. verified: 2026-12-08 t61-procs ok');
				}
				body.verified = { at: vm[1].length === 10 ? `${vm[1]}T12:00:00.000Z` : vm[1], by: vm[2], ok: vm[3] === 'ok', note: vm[4] || '' };
			} else {
				body[k] = v;
			}
		}
	}
	const parts = splitSections(src, 2);
	for (const part of parts) {
		if (part.heading === null) {
			const t = /^# +(.+)$/m.exec(part.text);
			if (t && !body.title) {
				body.title = t[1].trim();
			}
			const rest = part.text.replace(/^# .*$/m, '').trim();
			if (rest) {
				bad(`text before the first "## Section" heading is not kept: put it under a section (${TEXT_FIELDS.map((f) => f[1]).join(', ')}, Checks)`);
			}
			continue;
		}
		const field = SECTION_NAMES[part.heading.toLowerCase().replace(/[’]/g, "'")];
		if (!field) {
			bad(`unknown section "## ${part.heading}": the sections are ${[...TEXT_FIELDS.map((f) => f[1]), 'Checks'].join(', ')}`);
		}
		if (field === 'checks') {
			body.checks = parseChecks(part.text, bad);
		} else {
			body[field] = part.text;
		}
	}
	return body;
}

function toMarkdown(rec) {
	const head = [`id: ${rec.id}`, `title: ${rec.title}`];
	if ((rec.tags || []).length) {
		head.push(`tags: ${rec.tags.join(', ')}`);
	}
	if (rec.extends) {
		head.push(`extends: ${rec.extends}`);
	}
	if ((rec.triggers || []).length) {
		head.push(`triggers: ${rec.triggers.join(', ')}`);
	}
	if (rec.source) {
		head.push(`source: ${rec.source}`);
	}
	if ((rec.files || []).length) {
		head.push(`files: ${rec.files.map((f) => f.name).join(', ')}`);
	}
	const out = [`---\n${head.join('\n')}\n---`];
	for (const [key, heading] of TEXT_FIELDS) {
		if (rec[key] && String(rec[key]).trim()) {
			out.push(`## ${heading}\n\n${String(rec[key]).trim()}`);
		}
	}
	if ((rec.checks || []).length) {
		const blocks = rec.checks.map((c) => `### ${c.name}\n\n${c.desc ? `${c.desc}\n\n` : ''}\`\`\`sh\n${c.run}\n\`\`\`${c.fix ? `\n\nFix: ${c.fix}` : ''}`);
		// Put "## Checks" before Traps, where a reader looks for it: after Steps.
		const at = out.findIndex((s) => /^## (Traps|Cleanup|Evidence|Example|Brief)\b/.test(s));
		out.splice(at < 0 ? out.length : at, 0, `## Checks\n\n${blocks.join('\n\n')}`);
	}
	return `${out.join('\n\n')}\n`;
}

// ---------------------------------------------------------------------------------------------------------------
// The store

function createProcedures({ dataDir, projectDir, httpError, now, idRe, slugify, seedDir, broadcastAll, logEvent, projects }) {
	const globalRoot = path.join(dataDir, 'procedures');
	const cache = new Map(); // key ('' for global, else slug) -> Map(id -> record)

	const rootOf = (slug) => (slug ? path.join(projectDir(slug), 'procedures') : globalRoot);

	function load(slug) {
		const key = slug || '';
		if (cache.has(key)) {
			return cache.get(key);
		}
		const m = new Map();
		let names = [];
		try {
			names = fs.readdirSync(rootOf(slug));
		} catch {
			// none yet
		}
		for (const n of names) {
			if (n.endsWith('.json') && !n.includes('.tmp-')) {
				try {
					const rec = JSON.parse(fs.readFileSync(path.join(rootOf(slug), n), 'utf8'));
					m.set(rec.id, rec);
				} catch {
					// a half-written file is skipped, not fatal
				}
			}
		}
		cache.set(key, m);
		return m;
	}

	function save(slug, rec) {
		const file = path.join(rootOf(slug), `${rec.id}.json`);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		const tmp = `${file}.tmp-${process.pid}`;
		fs.writeFileSync(tmp, JSON.stringify(rec, null, 2));
		fs.renameSync(tmp, file);
		load(slug).set(rec.id, rec);
	}

	const historyFile = (slug, id) => path.join(rootOf(slug), `${id}.history.jsonl`);
	const filesDir = (slug, id) => path.join(rootOf(slug), `${id}.files`);

	function readHistory(slug, id) {
		try {
			return fs.readFileSync(historyFile(slug, id), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
		} catch {
			return [];
		}
	}

	function appendHistory(slug, rec, actor, note) {
		const line = { version: rec.version, at: rec.updated, by: actor, note: note || '' };
		for (const k of ['title', 'tags', 'extends', 'triggers', 'source', 'checks', ...TEXT_FIELDS.map((f) => f[0])]) {
			line[k] = rec[k];
		}
		const file = historyFile(slug, rec.id);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.appendFileSync(file, `${JSON.stringify(line)}\n`);
		const all = readHistory(slug, rec.id);
		if (all.length > HISTORY_MAX) {
			const tmp = `${file}.tmp-${process.pid}`;
			fs.writeFileSync(tmp, `${all.slice(-HISTORY_MAX).map((l) => JSON.stringify(l)).join('\n')}\n`);
			fs.renameSync(tmp, file);
		}
	}

	function changed(slug, action, id, actor) {
		const ev = { type: 'procedure', action, id, scope: slug ? 'project' : 'global' };
		if (slug && projects.get(slug)) {
			logEvent(projects.get(slug), { ...ev, actor });
		} else if (broadcastAll) {
			broadcastAll({ ...ev, actor, at: now() });
		}
	}

	// ----- validation and writing

	function clean(rec) {
		if (!String(rec.title || '').trim()) {
			throw httpError(400, 'a procedure needs a title');
		}
		for (const [k] of TEXT_FIELDS) {
			if (rec[k] !== undefined && typeof rec[k] !== 'string') {
				throw httpError(400, `${k} must be text`);
			}
			if (Buffer.byteLength(rec[k] || '') > MAX_TEXT) {
				throw httpError(413, `${k} is over ${MAX_TEXT / 1024} KB`);
			}
		}
		for (const k of ['tags', 'triggers']) {
			if (rec[k] !== undefined && !Array.isArray(rec[k])) {
				throw httpError(400, `${k} must be a list of words`);
			}
		}
		if (rec.checks !== undefined) {
			if (!Array.isArray(rec.checks)) {
				throw httpError(400, 'checks must be a list of {name, run, fix}');
			}
			rec.checks = rec.checks.map((c, i) => {
				if (!c || typeof c.run !== 'string' || !c.run.trim()) {
					throw httpError(400, `check ${i + 1} needs a "run" command`);
				}
				return { name: String(c.name || `check ${i + 1}`).trim(), run: c.run.trim(), fix: String(c.fix || '').trim(), desc: String(c.desc || '').trim() };
			});
		}
	}

	const CONTENT = ['title', 'tags', 'extends', 'triggers', 'source', 'checks', ...TEXT_FIELDS.map((f) => f[0])];

	// Create or replace-in-part. `markdown` in the body is the text format; fields given next to it win.
	function upsert(slug, body, actor, { create = true, update = true, by } = {}) {
		if (typeof body.markdown === 'string') {
			// What the text says, then whatever is given next to it (the address's id wins over the header's).
			const { files: _f, verified: _v, ...parsed } = parseMarkdown(body.markdown, httpError);
			const { markdown: _m, ...rest } = body;
			body = { ...parsed, ...rest };
		}
		const all = load(slug);
		let id = body.id ? String(body.id) : null;
		if (id === null) {
			id = slugify(body.title || '');
			for (let n = 2; all.has(id); n++) {
				id = `${slugify(body.title || '')}-${n}`;
			}
		}
		if (!idRe.test(id) || RESERVED_IDS.includes(id)) {
			throw httpError(400, `bad procedure id "${id}" (letters, digits, . _ - ; not ${RESERVED_IDS.join(', ')})`);
		}
		const existing = all.get(id);
		const t = now();
		let rec;
		if (existing) {
			if (!update) {
				throw httpError(409, `procedure ${id} exists`);
			}
			if (body.ifVersion !== undefined && body.ifVersion !== null && Number(body.ifVersion) !== existing.version) {
				throw httpError(409, `procedure ${id} is at version ${existing.version}, not ${body.ifVersion}: it changed meanwhile (pb proc ${id} shows it)`);
			}
			rec = { ...existing };
			for (const k of CONTENT) {
				if (body[k] !== undefined) {
					rec[k] = body[k];
				}
			}
		} else {
			if (!create) {
				throw httpError(404, `no procedure ${id}`);
			}
			rec = { id, title: '', tags: [], extends: '', triggers: [], source: '', checks: [], files: [], notes: [], lastVerified: null, created: t, createdBy: actor, version: 1 };
			// A new procedure from a session is a suggestion until the user approves it (the seeds and the user's own are not).
			if (actor !== 'user' && actor !== 'seed') {
				rec.review = 'suggested';
			}
			for (const k of [...CONTENT, 'lastVerified']) {
				if (body[k] !== undefined) {
					rec[k] = body[k];
				}
			}
		}
		rec.tags = csv(rec.tags);
		rec.triggers = csv(rec.triggers);
		rec.extends = String(rec.extends || '').trim();
		clean(rec);
		if (rec.extends) {
			// A project's version of a global procedure may extend that same global one ("the global text, plus mine").
			if (rec.extends === id && !slug) {
				throw httpError(400, 'a procedure cannot extend itself');
			}
			if (!load('').has(rec.extends) && !(slug && rec.extends !== id && load(slug).has(rec.extends))) {
				throw httpError(400, `extends: no procedure ${rec.extends} (pb procs lists them)`);
			}
		}
		if (existing) {
			const same = CONTENT.every((k) => JSON.stringify(rec[k] ?? null) === JSON.stringify(existing[k] ?? null));
			if (same) {
				return existing;
			}
			rec.version = existing.version + 1;
		}
		rec.updated = t;
		rec.updatedBy = by || actor;
		save(slug, rec);
		appendHistory(slug, rec, by || actor, body.note);
		changed(slug, existing ? 'update' : 'create', id, actor);
		return rec;
	}

	function remove(slug, id, actor) {
		const all = load(slug);
		if (!all.has(id)) {
			throw httpError(404, `no procedure ${id}${slug ? ' of this project' : ''}`);
		}
		all.delete(id);
		for (const f of [path.join(rootOf(slug), `${id}.json`), historyFile(slug, id)]) {
			fs.rmSync(f, { force: true });
		}
		fs.rmSync(filesDir(slug, id), { recursive: true, force: true });
		changed(slug, 'delete', id, actor);
		return { id, deleted: true };
	}

	function removeProject(slug) {
		cache.delete(slug);
	}

	// ----- reading: the merged view

	// A project's procedure with the global one it extends folded in. Text that adds (prerequisites, steps, traps, cleanup)
	// goes after the parent's; everything else the child writes replaces; checks and files add, a child's same-named one wins.
	function resolveRec(slug, rec, depth = 0) {
		if (!rec.extends || depth > 4) {
			return { ...rec, scope: slug ? 'project' : 'global', ancestors: [] };
		}
		const parent = (slug && rec.extends !== rec.id && load(slug).get(rec.extends)) || load('').get(rec.extends);
		if (!parent) {
			return { ...rec, scope: slug ? 'project' : 'global', ancestors: [], extendsMissing: true };
		}
		const p = resolveRec(slug && load(slug).has(rec.extends) && rec.extends !== rec.id ? slug : '', parent, depth + 1);
		const out = { ...p, ...rec, scope: slug ? 'project' : 'global' };
		for (const [k] of TEXT_FIELDS) {
			const mine = String(rec[k] || '').trim();
			const theirs = String(p[k] || '').trim();
			out[k] = APPENDED.includes(k) && mine && theirs ? `${theirs}\n\n(from ${rec.id}, added to ${p.id})\n\n${mine}` : mine || theirs;
		}
		out.tags = [...new Set([...(p.tags || []), ...(rec.tags || [])])];
		out.triggers = [...new Set([...(p.triggers || []), ...(rec.triggers || [])])];
		const byName = new Map((p.checks || []).map((c) => [c.name, c]));
		for (const c of rec.checks || []) {
			byName.set(c.name, c);
		}
		out.checks = [...byName.values()];
		out.files = [...new Map([...(p.files || []), ...(rec.files || [])].map((f) => [f.name, f])).values()];
		out.notes = rec.notes || [];
		out.ancestors = [...(p.ancestors || []), p.id];
		return out;
	}

	function scopeOf(slug, id) {
		if (slug && load(slug).has(id)) {
			return load('').has(id) ? 'override' : 'project';
		}
		return 'global';
	}

	function find(slug, id) {
		const own = slug ? load(slug).get(id) : null;
		const rec = own || load('').get(id);
		if (!rec) {
			throw httpError(404, `no procedure ${id}${slug ? ` (neither in this project nor global)` : ''}: pb procs lists them`);
		}
		return { rec, owner: own ? slug : '' };
	}

	function statusOf(rec, nowMs = Date.now()) {
		const v = rec.lastVerified;
		if (!v) {
			return 'unverified';
		}
		if (v.ok === false) {
			return 'broken';
		}
		return nowMs - Date.parse(v.at) > STALE_DAYS * 86400000 ? 'stale' : 'ok';
	}

	function summary(slug, rec, pinned) {
		const home = scopeOf(slug, rec.id);
		const r = resolveRec(home === 'global' ? '' : slug, rec);
		return {
			id: rec.id, title: r.title, tags: r.tags, useWhen: r.useWhen || '', scope: home, extends: rec.extends || '', version: rec.version,
			updated: rec.updated, updatedBy: rec.updatedBy || '', lastVerified: rec.lastVerified || null, status: statusOf(rec),
			review: rec.review || 'approved',
			notes: (rec.notes || []).filter((n) => n.status === 'pending').length, files: (r.files || []).length, checks: (r.checks || []).length,
			pinned: pinned.includes(rec.id),
		};
	}

	function pinnedOf(slug) {
		const p = slug && projects.get(slug);
		return p && Array.isArray(p.meta.procedures) ? p.meta.procedures : [];
	}

	// The merged list: global ones, with a project's own (and its overrides) on top. Pinned ones first.
	function list(slug, { tag, match, review } = {}) {
		const merged = new Map(load('').entries());
		if (slug) {
			for (const [id, rec] of load(slug)) {
				merged.set(id, rec);
			}
		}
		const pinned = pinnedOf(slug);
		let out = [...merged.values()].map((rec) => summary(slug, rec, pinned));
		// Rejected suggestions are kept (so the same idea is not suggested twice) but only listed when asked for.
		out = review ? out.filter((s) => review === 'all' || s.review === review) : out.filter((s) => s.review !== 'rejected');
		if (tag) {
			out = out.filter((s) => s.tags.includes(tag));
		}
		if (match) {
			const terms = words(match);
			out = out.filter((s) => {
				const hay = `${s.id} ${s.title} ${s.tags.join(' ')} ${s.useWhen}`.toLowerCase();
				return terms.every((w) => hay.includes(w));
			});
		}
		return out.sort((a, b) => (b.pinned - a.pinned) || (a.id < b.id ? -1 : 1));
	}

	function get(slug, id, { raw = false } = {}) {
		const { rec, owner } = find(slug, id);
		const out = raw ? { ...rec, scope: scopeOf(slug, id) } : { ...resolveRec(owner, rec), scope: scopeOf(slug, id) };
		out.status = statusOf(rec);
		out.review = rec.review || 'approved';
		out.pinned = pinnedOf(slug).includes(id);
		return out;
	}

	function history(slug, id) {
		const { rec, owner } = find(slug, id);
		return readHistory(owner, rec.id).map(({ version, at, by, note, ...rest }) => ({ version, at, by, note, ...rest })).reverse();
	}

	// ----- findings, verification

	function ownerOf(slug, id) {
		const { rec, owner } = find(slug, id);
		return { rec: { ...rec }, owner };
	}

	function addNote(slug, id, body, actor, by) {
		const text = String(body.text || '').trim();
		if (!text) {
			throw httpError(400, 'a finding needs text: pb proc note <id> "what you found"');
		}
		const { rec, owner } = ownerOf(slug, id);
		const note = { id: Math.random().toString(16).slice(2, 8), at: now(), by: by || actor, project: String(body.project || slug || ''), text: text.slice(0, 5000), status: 'pending' };
		rec.notes = [...(rec.notes || []), note];
		save(owner, rec);
		changed(owner, 'note', id, actor);
		return { ...note, procedure: id };
	}

	// The user's answer to a finding: folded in (optionally appended to a section, as a dated bullet) or rejected.
	function answerNote(slug, id, noteId, body, actor) {
		const { rec, owner } = ownerOf(slug, id);
		const i = (rec.notes || []).findIndex((n) => n.id === noteId);
		if (i < 0) {
			throw httpError(404, `procedure ${id} has no finding ${noteId}`);
		}
		const status = String(body.status || '');
		if (!['folded', 'rejected', 'deferred', 'pending'].includes(status)) {
			throw httpError(400, 'status is folded, rejected, deferred or pending');
		}
		const n = { ...rec.notes[i], status, resolvedAt: now(), resolvedBy: actor };
		if (status === 'pending') {
			delete n.resolvedAt;
			delete n.resolvedBy;
		}
		rec.notes = rec.notes.map((x, j) => (j === i ? n : x));
		if (status === 'folded' && body.foldInto) {
			const field = String(body.foldInto);
			if (!TEXT_FIELDS.some((f) => f[0] === field)) {
				throw httpError(400, `foldInto is one of ${TEXT_FIELDS.map((f) => f[0]).join(', ')}`);
			}
			const line = `- ${n.text.replace(/\s*\n\s*/g, ' ')} (${n.at.slice(0, 10)}${n.project ? `, ${n.project}` : ''})`;
			rec[field] = `${String(rec[field] || '').trim()}${rec[field] ? '\n' : ''}${line}`;
			rec.version += 1;
			rec.updated = now();
			rec.updatedBy = actor;
			save(owner, rec);
			appendHistory(owner, rec, actor, `folded in a finding from ${n.by}`);
		} else {
			save(owner, rec);
		}
		changed(owner, 'note', id, actor);
		return n;
	}

	// The user's answer to a suggested procedure: approved (a normal procedure from now on), rejected (kept, hidden, so it
	// is not suggested again) or deferred (stays out of the way of the waiting list, still usable as a suggestion).
	function review(slug, id, body, actor) {
		const { rec, owner } = ownerOf(slug, id);
		const decision = String(body.decision || '');
		if (!['approved', 'rejected', 'deferred', 'suggested'].includes(decision)) {
			throw httpError(400, 'decision is approved, rejected, deferred or suggested');
		}
		if (decision === 'approved') {
			delete rec.review;
		} else {
			rec.review = decision;
		}
		rec.reviewed = { at: now(), by: actor, decision, note: String(body.note || '').slice(0, 2000) };
		save(owner, rec);
		appendHistory(owner, rec, actor, `${decision}${body.note ? `: ${body.note}` : ''}`);
		changed(owner, 'update', rec.id, actor);
		return { id: rec.id, review: rec.review || 'approved' };
	}

	function verify(slug, id, body, actor, by) {
		const { rec, owner } = ownerOf(slug, id);
		const ok = body.ok === true || body.ok === 'true';
		const note = String(body.note || '').trim();
		if (!ok && !note) {
			throw httpError(400, 'say what broke: pb proc verify <id> --broke "what happened"');
		}
		rec.lastVerified = { at: now(), by: String(body.by || by || actor), ok, note, ...(body.project || slug ? { project: String(body.project || slug) } : {}) };
		if (!ok) {
			rec.notes = [...(rec.notes || []), { id: Math.random().toString(16).slice(2, 8), at: now(), by: rec.lastVerified.by, project: rec.lastVerified.project || '', text: `Broke when used: ${note}`, status: 'pending' }];
		}
		save(owner, rec);
		changed(owner, 'verify', id, actor);
		return { id, status: statusOf(rec), lastVerified: rec.lastVerified };
	}

	// ----- attached files

	function listFiles(slug, id) {
		const r = get(slug, id);
		const out = [];
		const dirs = [...(slug ? [filesDir(slug, id)] : []), filesDir('', id), ...(r.extends ? [...(slug ? [filesDir(slug, r.extends)] : []), filesDir('', r.extends)] : [])];
		for (const f of r.files || []) {
			const dir = dirs.find((d) => fs.existsSync(path.join(d, f.name)));
			if (dir) {
				out.push({ name: f.name, content: fs.readFileSync(path.join(dir, f.name), 'utf8'), mode: /\.(sh|mjs|js|py)$/.test(f.name) ? 'exec' : 'file' });
			}
		}
		return out;
	}

	function putFile(slug, id, name, content, actor) {
		if (!FILE_RE.test(name)) {
			throw httpError(400, `bad file name "${name}" (letters, digits, . _ -)`);
		}
		if (typeof content !== 'string') {
			throw httpError(400, 'send {content: "<the file as text>"}');
		}
		if (Buffer.byteLength(content) > MAX_FILE) {
			throw httpError(413, `files are limited to ${MAX_FILE / 1024} KB`);
		}
		const { rec, owner } = ownerOf(slug, id);
		if (!(rec.files || []).some((f) => f.name === name) && (rec.files || []).length >= MAX_FILES) {
			throw httpError(400, `a procedure holds at most ${MAX_FILES} files`);
		}
		const dir = filesDir(owner, id);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, name), content);
		rec.files = [...(rec.files || []).filter((f) => f.name !== name), { name, size: Buffer.byteLength(content) }].sort((a, b) => (a.name < b.name ? -1 : 1));
		save(owner, rec);
		changed(owner, 'update', id, actor);
		return { name, size: Buffer.byteLength(content) };
	}

	function removeFile(slug, id, name, actor) {
		const { rec, owner } = ownerOf(slug, id);
		if (!(rec.files || []).some((f) => f.name === name)) {
			throw httpError(404, `procedure ${id} has no file ${name}`);
		}
		fs.rmSync(path.join(filesDir(owner, id), path.basename(name)), { force: true });
		rec.files = rec.files.filter((f) => f.name !== name);
		save(owner, rec);
		changed(owner, 'update', id, actor);
		return { name, deleted: true };
	}

	// ----- the paste-in block for a sub-agent's prompt: rules, commands, flags, check, traps, cleanup; no history.

	function briefOf(slug, id) {
		const r = get(slug, id);
		const bits = [`## Procedure ${r.id}: ${r.title}${r.review !== 'approved' ? ` (${r.review} by a session, not yet approved by the user)` : ''}`];
		const v = r.lastVerified;
		bits.push(`(${r.status === 'ok' ? `verified ${v.at.slice(0, 10)} by ${v.by}` : r.status === 'broken' ? `BROKEN when last used (${v.at.slice(0, 10)}): ${v.note}` : r.status === 'stale' ? `not verified since ${v.at.slice(0, 10)}` : 'never verified'}; full text: pb proc ${r.id})`);
		const add = (label, text) => {
			if (text && text.trim()) {
				bits.push(`${label}:\n${text.trim()}`);
			}
		};
		add('Use when', r.useWhen);
		add('Rules and commands', r.brief || r.steps);
		add('Required flags', r.requiredFlags);
		add('Forbidden flags', r.forbiddenFlags);
		if ((r.checks || []).length) {
			bits.push(`Check it worked (run \`pb proc check ${r.id}\`, or each of these; exit 0 is a pass):\n${r.checks.map((c) => `- ${c.name}${/PB_PROC_FILES/.test(c.run) ? '' : `: \`${c.run.split('\n')[0]}\``}${c.fix ? ` (fix: ${c.fix})` : ''}`).join('\n')}`);
		}
		add('Traps', r.traps);
		add('Evidence', r.evidence);
		add('Cleanup', r.cleanup);
		if ((r.files || []).length) {
			bits.push(`Harness files: pb proc ${r.id} --files <dir> writes ${r.files.map((f) => f.name).join(', ')}`);
		}
		return bits.join('\n\n');
	}

	// ----- which procedure fits what I am about to do

	// Matches the text against each procedure's triggers (phrases), tags and use-when words, and says why. A procedure whose
	// "don't use when" shares words with the text is listed apart as "not this one, because". The scores only order the list.
	function suggest(slug, text) {
		const lower = String(text || '').toLowerCase();
		const ws = new Set(words(text));
		const pinned = pinnedOf(slug);
		const merged = new Map(load('').entries());
		if (slug) {
			for (const [id, rec] of load(slug)) {
				merged.set(id, rec);
			}
		}
		const fits = [];
		const not = [];
		for (const raw of merged.values()) {
			if (raw.review === 'rejected') {
				continue;
			}
			const r = resolveRec(scopeOf(slug, raw.id) === 'global' ? '' : slug, raw);
			const reasons = [];
			let score = 0;
			for (const t of r.triggers || []) {
				if (t && lower.includes(t.toLowerCase())) {
					score += 5;
					reasons.push(`mentions "${t}"`);
				}
			}
			for (const tag of r.tags || []) {
				if (ws.has(tag.toLowerCase())) {
					score += 3;
					reasons.push(`tagged ${tag}`);
				}
			}
			const useWords = new Set(words(`${r.title} ${r.useWhen}`));
			const shared = [...ws].filter((w) => useWords.has(w));
			if (shared.length) {
				score += Math.min(shared.length, 4);
				reasons.push(`use-when shares ${shared.slice(0, 4).join(', ')}`);
			}
			// One shared word in a use-when is not a match ("time", "check"): it takes a trigger, a tag or several words.
			if (score < 3) {
				continue;
			}
			const dontWords = new Set(words(r.dontUseWhen));
			const hit = [...ws].filter((w) => dontWords.has(w) && !useWords.has(w));
			const first = String(r.dontUseWhen || '').split('\n').find((l) => l.trim()) || '';
			if (hit.length) {
				not.push({ id: r.id, title: r.title, because: `its "don't use when" mentions ${hit.slice(0, 4).join(', ')}: ${first.replace(/^[-*]\s*/, '').slice(0, 160)}` });
				continue;
			}
			fits.push({ id: r.id, title: r.title, score: score + (pinned.includes(r.id) ? 1 : 0), reasons, status: statusOf(raw), review: raw.review || 'approved', useWhen: String(r.useWhen || '').split('\n')[0].slice(0, 160) });
		}
		fits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
		return { text, suggested: fits.slice(0, 8), notThese: not.slice(0, 6) };
	}

	// ----- seeds: markdown files in seeds/procedures/, loaded when there are no procedures at all (so every install has them)

	function seed() {
		if (!seedDir || load('').size) {
			return 0;
		}
		let names = [];
		try {
			names = fs.readdirSync(seedDir).filter((n) => n.endsWith('.md')).sort();
		} catch {
			return 0;
		}
		let n = 0;
		for (const name of names) {
			try {
				const parsed = parseMarkdown(fs.readFileSync(path.join(seedDir, name), 'utf8'), httpError);
				const { files, verified, ...body } = parsed;
				if (!body.id) {
					body.id = name.replace(/\.md$/, '');
				}
				if (verified) {
					body.lastVerified = verified;
				}
				const rec = upsert('', body, 'seed', { by: 'seed' });
				for (const f of files || []) {
					const file = [path.join(seedDir, 'files', f), path.join(seedDir, f)].find((p) => fs.existsSync(p));
					if (file) {
						putFile('', rec.id, f, fs.readFileSync(file, 'utf8'), 'seed');
					}
				}
				n += 1;
			} catch (e) {
				process.stderr.write(`procedures: seed ${name} skipped: ${e.message}\n`);
			}
		}
		return n;
	}

	return {
		list, get, upsert, remove, removeProject, history, addNote, answerNote, review, verify, listFiles, putFile, removeFile, briefOf, suggest, seed,
		markdown: (slug, id) => toMarkdown(get(slug, id, { raw: true })), statusOf, STALE_DAYS,
	};
}

module.exports = { createProcedures, parseMarkdown, toMarkdown, STALE_DAYS, TEXT_FIELDS };
