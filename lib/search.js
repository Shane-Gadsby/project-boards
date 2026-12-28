'use strict';

// Finding things on a board: free-text search across tasks (body and log too), hand-offs, docs, the global research and resources, and the stale list
// (tasks and hand-offs nobody has touched in a while). Both read the project's in-memory records and change nothing.

const SNIPPET_RADIUS = 60;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function words(q) {
	return String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
}

// A short piece of text around the first hit, on one line, so a result says why it matched without the whole body.
function snippet(text, term) {
	const flat = String(text).replace(/\s+/g, ' ').trim();
	const at = flat.toLowerCase().indexOf(term);
	if (at < 0) {
		return flat.slice(0, SNIPPET_RADIUS * 2);
	}
	const from = Math.max(0, at - SNIPPET_RADIUS);
	const to = Math.min(flat.length, at + term.length + SNIPPET_RADIUS);
	return `${from > 0 ? '...' : ''}${flat.slice(from, to)}${to < flat.length ? '...' : ''}`;
}

// fields: [{name, text, weight}]. Every search word must appear somewhere in the item; the result names the heaviest
// field that has a word and shows a snippet from it. Returns null when the item does not match.
function scoreItem(terms, fields) {
	const lower = fields.map((f) => ({ ...f, low: String(f.text || '').toLowerCase() }));
	if (!terms.every((t) => lower.some((f) => f.low.includes(t)))) {
		return null;
	}
	let best = null;
	let score = 0;
	for (const f of lower) {
		const hits = terms.filter((t) => f.low.includes(t));
		if (!hits.length) {
			continue;
		}
		score += f.weight * hits.length;
		if (!best || f.weight > best.weight) {
			best = { ...f, term: hits[0] };
		}
	}
	return { score, field: best.name, match: snippet(best.text, best.term) };
}

function taskFields(t) {
	return [
		{ name: 'id', text: t.id, weight: 6 },
		{ name: 'title', text: t.title, weight: 5 },
		{ name: 'state', text: `${t.state || ''} ${t.owner || ''} ${(t.tags || []).join(' ')}`, weight: 2 },
		{ name: 'next', text: `${t.next || ''} ${t.waitingOn || ''} ${t.summary || ''}`, weight: 2 },
		{ name: 'body', text: t.body, weight: 1 },
		{ name: 'log', text: (t.log || []).map((l) => l.text).join('\n'), weight: 1 },
	];
}

function handoffFields(h) {
	return [
		{ name: 'id', text: h.num ? `${h.id} H${h.num}` : h.id, weight: 6 },
		{ name: 'title', text: h.title, weight: 5 },
		{ name: 'question', text: `${h.question || ''} ${h.context || ''}`, weight: 2 },
		{ name: 'choices', text: (h.choices || []).map((c) => `${c.label} ${c.detail || ''}`).join('\n'), weight: 1 },
		{ name: 'answer', text: `${h.answer || ''} ${h.note || ''} ${h.ackNote || ''}`, weight: 2 },
	];
}

function docFields(d) {
	return [
		{ name: 'id', text: d.id, weight: 6 },
		{ name: 'title', text: d.title, weight: 5 },
		{ name: 'summary', text: `${d.summary || ''} ${(d.tags || []).join(' ')}`, weight: 2 },
		{ name: 'content', text: d.content, weight: 1 },
	];
}

function researchFields(r) {
	return [
		{ name: 'id', text: r.id, weight: 6 },
		{ name: 'title', text: r.title, weight: 5 },
		{ name: 'question', text: `${r.question || ''} ${(r.tags || []).join(' ')} ${(r.projects || []).join(' ')}`, weight: 2 },
		{ name: 'findings', text: r.findings, weight: 1 },
		{ name: 'outcomes', text: r.outcomes || '', weight: 2 },
		{ name: 'sources', text: (r.sources || []).join('\n'), weight: 1 },
	];
}

function resourceFields(r) {
	return [
		{ name: 'id', text: r.id, weight: 6 },
		{ name: 'title', text: r.title, weight: 5 },
		{ name: 'tags', text: `${r.kind} ${(r.tags || []).join(' ')} ${r.family || ''}`, weight: 2 },
		{ name: 'description', text: r.description, weight: 1 },
	];
}

// Newest first among equal scores. handoffState turns a hand-off into pending/answered/acted for the result.
function searchBoard(proj, q, { limit, handoffState, research = [], resources = [] }) {
	const terms = words(q);
	const cap = Math.min(MAX_LIMIT, Math.max(1, Number(limit) || DEFAULT_LIMIT));
	if (!terms.length) {
		return { q: String(q || ''), total: 0, results: [] };
	}
	const hits = [];
	const add = (type, rec, fields, extra) => {
		const s = scoreItem(terms, fields);
		if (s) {
			hits.push({ type, id: rec.id, title: rec.title || rec.id, ...extra, field: s.field, match: s.match, updated: rec.updated || rec.created || '', score: s.score });
		}
	};
	for (const t of proj.tasks.values()) {
		add('task', t, taskFields(t), { state: t.state, status: t.status });
	}
	for (const h of proj.handoffs.values()) {
		add('handoff', h, handoffFields(h), { state: handoffState(h), ...(h.num ? { num: h.num } : {}) });
	}
	for (const d of proj.docs.values()) {
		add('doc', d, docFields(d), {});
	}
	// Research is global, so it turns up in every project's search; its age comes with it, since old findings need a re-check.
	for (const r of research) {
		add('research', r, researchFields(r), { ageDays: r.ageDays, checkedDays: r.checkedDays, level: r.level });
	}
	for (const r of resources) {
		add('resource', r, resourceFields(r), { kind: r.kind, ship: r.licence.ship });
	}
	hits.sort((a, b) => b.score - a.score || (a.updated < b.updated ? 1 : -1));
	return { q: String(q), total: hits.length, results: hits.slice(0, cap).map(({ score: _s, ...rest }) => rest) };
}

// Active and waiting tasks not updated for `days`, and hand-offs still waiting on the user that were asked at least
// that long ago: the things to close, chase or re-ask. Oldest first, so the worst is on top.
function staleBoard(proj, days, { handoffState, nowMs = Date.now() }) {
	const n = Number(days);
	const span = Number.isFinite(n) && n >= 0 ? n : 7;
	const cutoff = nowMs - span * 86400000;
	const age = (iso) => Math.floor((nowMs - Date.parse(iso)) / 86400000);
	const tasks = [...proj.tasks.values()]
		.filter((t) => (t.status === 'active' || t.status === 'waiting') && Date.parse(t.updated || t.created) <= cutoff)
		.sort((a, b) => (a.updated < b.updated ? -1 : 1))
		.map((t) => ({ id: t.id, title: t.title, status: t.status, state: t.state, owner: t.owner || '', waitingOn: t.waitingOn || '', updated: t.updated, days: age(t.updated || t.created) }));
	const handoffs = [...proj.handoffs.values()]
		.filter((h) => h.visible !== false && h.kind !== 'info' && handoffState(h) === 'pending' && Date.parse(h.created || h.updated) <= cutoff)
		.sort((a, b) => (a.created < b.created ? -1 : 1))
		.map((h) => ({ id: h.id, ...(h.num ? { num: h.num } : {}), title: h.title, kind: h.kind, lane: h.lane || '', created: h.created, days: age(h.created || h.updated) }));
	return { days: span, tasks, handoffs };
}

module.exports = { searchBoard, staleBoard };
