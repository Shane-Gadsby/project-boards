'use strict';

// Named locks shared by every project ("gpu": one bench at a time on the one GPU, whichever project it is for).
// A lock is a lease like a busy lane or a claim (lib/automations.js): it names the session that holds it, runs out after
// its time limit, is renewed by any request from that session and is let go by the same sweep, so a crashed session
// cannot hold the GPU for good. data/locks.json keeps them across a restart.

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
		locks[name] = { what: body.what !== undefined ? String(body.what).slice(0, 200) : held ? held.what : '', ...lease.newLease(session, body.ttlMin, ttlDefaultMin, held) };
		save();
		onChange(view());
		return { name, ...locks[name] };
	}

	// DELETE /api/locks/<name>: only the holder lets go, unless it is forced (the user can always, from the page).
	function release(name, session, actor, force) {
		const held = locks[name] && live(locks[name]) ? locks[name] : null;
		if (!held) {
			delete locks[name];
			return { released: false, name };
		}
		if (held.session !== session && actor !== 'user' && !force) {
			throw httpError(409, `${holder(name, held)}; add --force to take it off them`);
		}
		delete locks[name];
		save();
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
			moved = lease.renewLease(l, session, ttlDefaultMin) || moved;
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
				delete locks[n];
			}
			save();
			onChange(view());
		}
	}

	function route(method, rest, query, body, { actor, session }) {
		const [name] = rest;
		if (!name && method === 'GET') {
			return { data: { locks: view(), now: now() } };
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
