'use strict';

// Named locks shared by every project ("gpu": one bench at a time on the one GPU, whichever project it is for).
// A lock is a lease like a busy lane or a claim (lib/automations.js): it names the session that holds it, runs out after
// its time limit, is renewed by any request from that session and is let go by the same sweep, so a crashed session
// cannot hold the GPU for good. data/locks.json keeps them across a restart. A lock taken with a maximum also has a hard
// end that nothing renews. data/locks.jsonl is its history: one line per lock, release and expiry.

const fs = require('fs');
const path = require('path');

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

function createLocks({ dataDir, readJson, writeJson, httpError, now, lease, ttlDefaultMin, onChange }) {
	const file = path.join(dataDir, 'locks.json');
	let locks = {};
	try {
		locks = readJson(file);
	} catch {
		locks = {};
	}

	const live = (l) => lease.isLive(l, ttlDefaultMin);
	const logFile = path.join(dataDir, 'locks.jsonl');

	// The hard end wins over any renewal.
	function cap(l) {
		if (l.until && Date.parse(l.expires) > Date.parse(l.until)) {
			l.expires = l.until;
		}
		return l;
	}

	// When it ran out rather than when that was noticed: the sweep comes a while later.
	function record(event, name, l, extra = {}) {
		const at = event === 'expired' ? l.expires : now();
		const line = { at, event, name, session: l.session, what: l.what, ...extra };
		if (event !== 'lock') {
			line.heldMin = Math.round((Date.parse(at) - Date.parse(l.since)) / 6000) / 10;
		}
		try {
			fs.appendFileSync(logFile, `${JSON.stringify(line)}\n`);
		} catch (e) {
			console.error(`locks.jsonl: ${e.message}`);
		}
	}

	function history(limit) {
		let lines = [];
		try {
			lines = fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean);
		} catch {
			return [];
		}
		return lines.slice(-limit).flatMap((l) => {
			try {
				return [JSON.parse(l)];
			} catch {
				return [];
			}
		});
	}
	const save = () => writeJson(file, locks);

	function view() {
		return Object.entries(locks).filter(([, l]) => live(l)).map(([name, l]) => ({ name, ...l })).sort((a, b) => a.name.localeCompare(b.name));
	}

	function holder(name, l) {
		const left = Math.max(1, Math.round((Date.parse(l.expires) - Date.now()) / 60000));
		return `lock ${name} is held by "${l.session}"${l.what ? ` (${l.what})` : ''}, for about ${left} more min unless they release it: wait with pb lock --wait ${name}`;
	}

	// POST /api/locks/<name>: taken in one step on the server, so two sessions cannot both get it. The holder asking again
	// renews it (and may change what it is for).
	function acquire(name, body, session) {
		if (!NAME_RE.test(name)) {
			throw httpError(400, `bad lock name "${name}" (letters, digits, . _ - and at most 40 characters)`);
		}
		if (!session) {
			throw httpError(400, 'a lock needs a session name to say who holds it: pass --session <name>, or set PB_SESSION (or CLAUDE_SESSION_ID)');
		}
		const held = locks[name] && live(locks[name]) ? locks[name] : null;
		if (held && held.session !== session) {
			throw httpError(409, holder(name, held));
		}
		const max = Number(body.maxMin);
		if (body.maxMin !== undefined && !(max > 0)) {
			throw httpError(400, 'maxMin must be a number of minutes');
		}
		if (locks[name] && !held) {
			record('expired', name, locks[name]);
		}
		// Asking again may bring the hard end forward, never push it back: that would be a renewal.
		const ends = [held && held.until, max > 0 && new Date(Date.now() + max * 60000).toISOString()].filter(Boolean).sort();
		locks[name] = { what: body.what !== undefined ? String(body.what).slice(0, 200) : held ? held.what : '', ...lease.newLease(session, body.ttlMin, ttlDefaultMin, held), ...(ends.length ? { until: ends[0] } : {}) };
		cap(locks[name]);
		if (!held) {
			const waited = Number(body.waitedMin);
			record('lock', name, locks[name], waited > 0 ? { waitedMin: Math.round(waited * 100) / 100 } : {});
		}
		save();
		onChange(view());
		return { name, ...locks[name] };
	}

	// DELETE /api/locks/<name>: only the holder lets go, unless it is forced (the user can always, from the page).
	function release(name, session, actor, force) {
		const held = locks[name] && live(locks[name]) ? locks[name] : null;
		if (!held) {
			if (locks[name]) {
				record('expired', name, locks[name]);
				delete locks[name];
				save();
			}
			return { released: false, name };
		}
		if (held.session !== session && actor !== 'user' && !force) {
			throw httpError(409, `${holder(name, held)}; add --force to take it off them`);
		}
		delete locks[name];
		save();
		record(held.session === session ? 'unlock' : 'forced', name, held);
		onChange(view());
		return { released: true, name, was: held };
	}

	// Any request from a session renews its locks (saved only when the expiry moves a worthwhile amount, like touchSession).
	function touch(session) {
		if (!session) {
			return;
		}
		let moved = false;
		for (const l of Object.values(locks)) {
			const before = l.expires;
			lease.renewLease(l, session, ttlDefaultMin);
			moved = cap(l).expires !== before || moved;
		}
		if (moved) {
			save();
		}
	}

	// On the sweep: drop what has run out, and tell the pages.
	function sweep() {
		const gone = Object.keys(locks).filter((n) => !live(locks[n]));
		if (gone.length) {
			for (const n of gone) {
				record('expired', n, locks[n]);
				delete locks[n];
			}
			save();
			onChange(view());
		}
	}

	function route(method, rest, query, body, { actor, session }) {
		const [name] = rest;
		if (!name && method === 'GET') {
			const n = Math.min(5000, Number(query.get('history')) || 0);
			return { data: { locks: view(), now: now(), ...(n ? { history: history(n) } : {}) } };
		}
		if (name && method === 'POST') {
			return { status: 201, data: acquire(name, body, session) };
		}
		if (name && method === 'DELETE') {
			return { data: release(name, session, actor, query.get('force') === '1') };
		}
		throw httpError(404, `no route ${method} /api/locks/${rest.join('/')}`);
	}

	return { route, view, touch, sweep };
}

module.exports = { createLocks };
