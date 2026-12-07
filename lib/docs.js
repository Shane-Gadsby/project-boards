'use strict';

// Docs: per-project documents (gists / artifacts) that apps write and the user reads, edits and presents.
// data/projects/<slug>/docs/<id>.json is the current version; <id>.history.jsonl keeps the last HISTORY_MAX versions
// (one JSON line each, content included). Share links live in data/shares.json: {token: {slug, id, created}}.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FORMATS = ['markdown', 'html', 'svg', 'json', 'csv', 'code', 'text'];
const MAX_CONTENT = 5 * 1024 * 1024;
const HISTORY_MAX = 50;
const FIELDS = ['title', 'format', 'language', 'summary', 'tags', 'content', 'source'];

// What the raw endpoint answers with (text formats as plain text so a browser shows them). HTML and SVG can carry script: they are served with a CSP sandbox and no
// allow-same-origin, so they run in an opaque origin and can never act with the viewer's session.
const RAW_TYPES = {
	markdown: 'text/plain; charset=utf-8', html: 'text/html; charset=utf-8', svg: 'image/svg+xml', json: 'application/json; charset=utf-8',
	csv: 'text/plain; charset=utf-8', code: 'text/plain; charset=utf-8', text: 'text/plain; charset=utf-8',
};
const SANDBOX_CSP = 'sandbox allow-scripts allow-popups allow-forms allow-modals';

const EXT_FORMATS = { md: 'markdown', markdown: 'markdown', html: 'html', htm: 'html', svg: 'svg', json: 'json', csv: 'csv', txt: 'text', log: 'text' };

function formatFromName(name) {
	const ext = String(name || '').toLowerCase().split('.').pop();
	return EXT_FORMATS[ext] || (ext && ext !== String(name).toLowerCase() ? 'code' : 'text');
}

// Sections of a markdown doc, so a long doc can be read and changed one heading at a time. Only ATX headings ("## Title") count,
// and lines inside a fenced code block never do (a "# comment" in a shell snippet is not a heading). A section runs from its
// heading line to the next heading of the same or a higher level, so it includes its own sub-headings.
function markdownHeadings(content) {
	const out = [];
	let fence = null;
	let pos = 0;
	for (let line = 1; pos <= content.length; line++) {
		let eol = content.indexOf('\n', pos);
		if (eol === -1) {
			eol = content.length;
		}
		const text = content.slice(pos, eol).replace(/\r$/, '');
		const f = /^ {0,3}(`{3,}|~{3,})/.exec(text);
		if (f) {
			if (!fence) {
				fence = f[1];
			} else if (f[1][0] === fence[0] && f[1].length >= fence.length && /^ {0,3}[`~]+\s*$/.test(text)) {
				fence = null;
			}
		} else if (!fence) {
			const h = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(text);
			if (h) {
				out.push({ level: h[1].length, heading: h[2], line, start: pos });
			}
		}
		pos = eol + 1;
	}
	for (let i = 0; i < out.length; i++) {
		let end = content.length;
		for (let j = i + 1; j < out.length; j++) {
			if (out[j].level <= out[i].level) {
				end = out[j].start;
				break;
			}
		}
		out[i].end = end;
		out[i].size = Buffer.byteLength(content.slice(out[i].start, end));
	}
	return out;
}

// Pick one section. The selector is the heading text ("Pricing", case and spacing ignored), the heading with its marks
// ("## Pricing", to tell apart the same words at two levels), or "@12" for the heading on line 12 (when the same heading
// repeats at one level). Missing or ambiguous is an error that says what to do next, never a guess.
function findSection(rec, selector, httpError) {
	if (rec.format !== 'markdown') {
		throw httpError(400, `doc ${rec.id} is ${rec.format}: sections work on markdown docs only (read or write the whole doc)`);
	}
	const sel = String(selector).trim();
	const all = markdownHeadings(rec.content);
	const norm = (t) => t.replace(/\s+/g, ' ').trim().toLowerCase();
	let found;
	const at = /^@(\d+)$/.exec(sel);
	const marked = /^(#{1,6})[ \t]+(.+)$/.exec(sel);
	if (at) {
		found = all.filter((h) => h.line === Number(at[1]));
	} else if (marked) {
		found = all.filter((h) => h.level === marked[1].length && norm(h.heading) === norm(marked[2]));
	} else {
		found = all.filter((h) => norm(h.heading) === norm(sel));
	}
	if (!found.length) {
		throw httpError(404, `doc ${rec.id} has no section "${sel}" (it has ${all.length} headings; pb doc ${rec.id} --toc lists them)`);
	}
	if (found.length > 1) {
		const where = found.map((h) => `line ${h.line} ("${'#'.repeat(h.level)} ${h.heading}")`).join(', ');
		throw httpError(409, `section "${sel}" is ambiguous in doc ${rec.id}: ${where}. Name it with its marks ("## ${found[0].heading}") or by line ("@${found[0].line}")`);
	}
	return found[0];
}

function tocOf(rec, httpError) {
	if (rec.format !== 'markdown') {
		throw httpError(400, `doc ${rec.id} is ${rec.format}: a table of contents works on markdown docs only`);
	}
	return markdownHeadings(rec.content).map((h) => ({ level: h.level, heading: h.heading, line: h.line, size: h.size }));
}

function createDocs({ dataDir, projectDir, writeJson, readJson, logEvent, httpError, now, slugify, idRe }) {
	const sharesFile = path.join(dataDir, 'shares.json');
	let shares = {};
	try {
		shares = readJson(sharesFile);
	} catch {
		shares = {};
	}

	const docFile = (proj, id) => path.join(projectDir(proj.meta.slug), 'docs', `${id}.json`);
	const historyFile = (proj, id) => path.join(projectDir(proj.meta.slug), 'docs', `${id}.history.jsonl`);

	function meta(rec) {
		const { content: _c, ...rest } = rec;
		return rest;
	}

	function readHistory(proj, id) {
		try {
			return fs.readFileSync(historyFile(proj, id), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
		} catch {
			return [];
		}
	}

	function appendHistory(proj, rec, actor, note) {
		const line = { version: rec.version, at: rec.updated, by: actor, note: note || '', title: rec.title, format: rec.format, language: rec.language || '', content: rec.content };
		const file = historyFile(proj, rec.id);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.appendFileSync(file, JSON.stringify(line) + '\n');
		const all = readHistory(proj, rec.id);
		if (all.length > HISTORY_MAX) {
			const tmp = `${file}.tmp-${process.pid}`;
			fs.writeFileSync(tmp, all.slice(-HISTORY_MAX).map((l) => JSON.stringify(l)).join('\n') + '\n');
			fs.renameSync(tmp, file);
		}
	}

	function validate(rec) {
		if (!FORMATS.includes(rec.format)) {
			throw httpError(400, `format must be one of ${FORMATS.join(', ')}`);
		}
		if (typeof rec.content !== 'string') {
			throw httpError(400, 'content must be a string (upload binary files as media and link them)');
		}
		if (Buffer.byteLength(rec.content) > MAX_CONTENT) {
			throw httpError(413, `content is over ${MAX_CONTENT / 1024 / 1024} MB`);
		}
		if (!String(rec.title || '').trim()) {
			throw httpError(400, 'a doc needs a title');
		}
		if (rec.tags !== undefined && !(Array.isArray(rec.tags) && rec.tags.every((t) => typeof t === 'string'))) {
			throw httpError(400, 'tags must be an array of strings');
		}
	}

	// Create or update. `create`/`update` say which are allowed (POST creates only, PATCH updates only, PUT either).
	function upsert(proj, body, actor, { create = true, update = true } = {}) {
		let id = body.id ? String(body.id) : null;
		if (id !== null && !idRe.test(id)) {
			throw httpError(400, `bad doc id "${id}" (letters, digits, . _ -)`);
		}
		const existing = id !== null ? proj.docs.get(id) : null;
		const t = now();
		let rec;
		let sectionEdit = false;
		if (body.section !== undefined && !existing) {
			throw httpError(404, `no doc ${id} to change a section of`);
		}
		if (existing) {
			if (!update) {
				throw httpError(409, `doc ${id} exists`);
			}
			if (body.ifVersion !== undefined && body.ifVersion !== null && Number(body.ifVersion) !== existing.version) {
				throw httpError(409, `doc ${id} is at version ${existing.version}, not ${body.ifVersion}: someone changed it meanwhile`);
			}
			if (body.section !== undefined) {
				// Replace one section server-side, so the rest of the doc is whatever it is now: no fetch-edit-put race, and the
				// version check above still guards it. The replacement is the whole section, heading line included.
				const sec = findSection(existing, body.section, httpError);
				if (typeof body.content !== 'string' || !body.content.trim()) {
					throw httpError(400, 'a section edit needs the new text of the section in content (to remove a section, replace the whole doc)');
				}
				// Keep the blank line(s) that separated the old section from the next heading when the new text leaves them off.
				let repl = body.content;
				if (sec.end < existing.content.length) {
					const tail = (t) => /\n*$/.exec(t)[0].length;
					const want = Math.max(1, tail(existing.content.slice(sec.start, sec.end)));
					repl += '\n'.repeat(Math.max(0, want - tail(repl)));
				}
				body = { ...body, content: existing.content.slice(0, sec.start) + repl + existing.content.slice(sec.end) };
				sectionEdit = true;
			}
			rec = { ...existing };
			for (const k of FIELDS) {
				if (body[k] !== undefined) {
					rec[k] = body[k];
				}
			}
			validate(rec);
			const changed = FIELDS.some((k) => JSON.stringify(rec[k]) !== JSON.stringify(existing[k]));
			if (!changed) {
				return existing;
			}
			rec.version = existing.version + 1;
		} else {
			if (!create) {
				throw httpError(404, `no doc ${id}`);
			}
			if (id === null) {
				const base = slugify(body.title);
				id = base;
				for (let n = 2; proj.docs.has(id); n++) {
					id = `${base}-${n}`;
				}
			}
			rec = { id, title: '', format: body.format || formatFromName(body.name), language: '', summary: '', tags: [], content: '', created: t, createdBy: actor, version: 1 };
			for (const k of FIELDS) {
				if (body[k] !== undefined) {
					rec[k] = body[k];
				}
			}
			validate(rec);
		}
		rec.updated = t;
		rec.updatedBy = actor;
		rec.size = Buffer.byteLength(rec.content);
		// The user's edits are news for Claude (pb inbox lists them until seen); Claude's own writes count as seen.
		// A section edit has not read the rest of the doc, so it does not clear an unread edit by the user.
		if (actor === 'user') {
			rec.userUpdatedAt = t;
		} else if (!sectionEdit) {
			rec.seenAt = t;
		}
		proj.docs.set(rec.id, rec);
		writeJson(docFile(proj, rec.id), rec);
		appendHistory(proj, rec, actor, body.note);
		logEvent(proj, { type: 'doc', action: existing ? 'update' : 'create', actor, id: rec.id, record: meta(rec) });
		return rec;
	}

	function get(proj, id) {
		const rec = proj.docs.get(id);
		if (!rec) {
			throw httpError(404, `no doc ${id}`);
		}
		return rec;
	}

	function atVersion(proj, id, version) {
		const rec = get(proj, id);
		if (version === undefined || version === null || version === '' || Number(version) === rec.version) {
			return rec;
		}
		const h = readHistory(proj, id).find((l) => l.version === Number(version));
		if (!h) {
			throw httpError(404, `doc ${id} has no version ${version} kept (the last ${HISTORY_MAX} are)`);
		}
		return { ...meta(rec), title: h.title, format: h.format, language: h.language, content: h.content, version: h.version, updated: h.at, updatedBy: h.by, size: Buffer.byteLength(h.content), old: true, latest: rec.version };
	}

	// A doc cut down to one section (content is just that section, `section` says which) or to its table of contents
	// (no content, `toc` lists the headings with their sizes). Anything else passes through whole.
	function slice(rec, { section, toc } = {}) {
		if (section !== undefined && section !== null && section !== '') {
			const sec = findSection(rec, section, httpError);
			const content = rec.content.slice(sec.start, sec.end);
			return { ...rec, content, size: Buffer.byteLength(content), partial: true, section: { heading: sec.heading, level: sec.level, line: sec.line, size: sec.size, docSize: Buffer.byteLength(rec.content) } };
		}
		if (toc) {
			const { content: _c, ...rest } = rec;
			return { ...rest, partial: true, toc: tocOf(rec, httpError) };
		}
		return rec;
	}

	function list(proj, { tag, q, unseen } = {}) {
		let all = [...proj.docs.values()];
		if (tag) {
			all = all.filter((d) => (d.tags || []).includes(tag));
		}
		if (unseen) {
			all = all.filter((d) => d.userUpdatedAt && (!d.seenAt || d.userUpdatedAt > d.seenAt));
		}
		if (q) {
			const needle = String(q).toLowerCase();
			all = all.filter((d) => `${d.id} ${d.title} ${d.summary} ${(d.tags || []).join(' ')} ${d.content}`.toLowerCase().includes(needle));
		}
		return all.sort((a, b) => (a.updated < b.updated ? 1 : -1)).map(meta);
	}

	function history(proj, id) {
		get(proj, id);
		return readHistory(proj, id).map(({ content, ...rest }) => ({ ...rest, size: Buffer.byteLength(content) })).reverse();
	}

	function markSeen(proj, id) {
		const rec = { ...get(proj, id), seenAt: now() };
		proj.docs.set(id, rec);
		writeJson(docFile(proj, id), rec);
		return meta(rec);
	}

	function remove(proj, id, actor) {
		const rec = get(proj, id);
		proj.docs.delete(id);
		for (const f of [docFile(proj, id), historyFile(proj, id)]) {
			fs.rmSync(f, { force: true });
		}
		if (rec.share) {
			delete shares[rec.share];
			writeJson(sharesFile, shares);
		}
		logEvent(proj, { type: 'doc', action: 'delete', actor, id });
		return { deleted: id };
	}

	// A share link is a random token anyone can open without signing in; only the signed-in user makes or removes one.
	function share(proj, id, actor) {
		const rec = get(proj, id);
		if (rec.share && shares[rec.share]) {
			return rec.share;
		}
		const token = crypto.randomBytes(18).toString('base64url');
		shares[token] = { slug: proj.meta.slug, id, created: now() };
		writeJson(sharesFile, shares);
		const next = { ...rec, share: token };
		proj.docs.set(id, next);
		writeJson(docFile(proj, id), next);
		logEvent(proj, { type: 'doc', action: 'update', actor, id, record: meta(next) });
		return token;
	}

	function unshare(proj, id, actor) {
		const rec = get(proj, id);
		if (rec.share) {
			delete shares[rec.share];
			writeJson(sharesFile, shares);
		}
		const { share: _s, ...next } = rec;
		proj.docs.set(id, next);
		writeJson(docFile(proj, id), next);
		logEvent(proj, { type: 'doc', action: 'update', actor, id, record: meta(next) });
		return { unshared: id };
	}

	// The share links of a project that is being deleted.
	function removeProject(slug) {
		let changed = false;
		for (const [token, s] of Object.entries(shares)) {
			if (s.slug === slug) {
				delete shares[token];
				changed = true;
			}
		}
		if (changed) {
			writeJson(sharesFile, shares);
		}
	}

	function shared(token, projects) {
		const s = shares[String(token || '')];
		const proj = s && projects.get(s.slug);
		const rec = proj && proj.docs.get(s.id);
		if (!rec || rec.share !== token) {
			throw httpError(404, 'this share link does not exist (any more)');
		}
		return { project: { slug: proj.meta.slug, name: proj.meta.name }, doc: { id: rec.id, title: rec.title, format: rec.format, language: rec.language, summary: rec.summary, content: rec.content, version: rec.version, updated: rec.updated } };
	}

	return { upsert, get, atVersion, slice, list, history, markSeen, remove, removeProject, share, unshare, shared, meta, FORMATS };
}

module.exports = { createDocs, formatFromName, RAW_TYPES, SANDBOX_CSP, FORMATS };
