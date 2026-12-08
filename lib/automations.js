'use strict';

// Server-side automations: the routine bookkeeping a session would otherwise spend its time on.
//
//   - Leases: a busy lane, a sub-agent slot and a task claim each name the session that holds them and run out after a
//     set time, so a crashed session cannot leave the GPU marked busy for good. Any request that names its session
//     (X-PB-Session) renews that session's leases: a working session keeps them without doing anything.
//   - One timer (sweep) lets expired leases go and flags what has gone quiet; every change it makes is an event with
//     the actor "board".
//   - A hand-off linked to a task (task: <id>) writes its answer into that task's log.
//   - Webhooks: a project may list URLs that get a small JSON POST for each event, fire-and-forget.
//
// All of it lives here so server.js only needs a few small calls; the store functions come in through createAutomations.

const crypto = require('crypto');

const MIN = 60000;
const DAY = 86400000;

function envNum(name, dflt) {
	const n = Number(process.env[name]);
	return Number.isFinite(n) && n > 0 ? n : dflt;
}

// Every time limit can be changed with an environment variable (minutes, days or seconds as the name says), which is
// also how the tests use short ones.
const CFG = {
	busyTtlMin: envNum('PB_BUSY_TTL_MIN', 120),
	claimTtlMin: envNum('PB_CLAIM_TTL_MIN', 240),
	slotTtlMin: envNum('PB_SLOT_TTL_MIN', 120),
	lockTtlMin: envNum('PB_LOCK_TTL_MIN', 60),
	maxTtlMin: 30 * 24 * 60,
	staleTaskDays: envNum('PB_STALE_TASK_DAYS', 7),
	staleHandoffDays: envNum('PB_STALE_HANDOFF_DAYS', 3),
	sweepSec: envNum('PB_SWEEP_SEC', 60),
	webhookTimeoutMs: envNum('PB_WEBHOOK_TIMEOUT_MS', 5000),
};
const MAX_WEBHOOKS = 10;

// A session's name as it is shown on the board and in logs: short, no markup.
function cleanSession(v) {
	return String(v || '').replace(/[^\w .:@/#-]/g, '').trim().slice(0, 64);
}

function createAutomations({ projects, now, saveProject, saveRecord, logEvent, handoffState, httpError, ID_RE }) {
	// ---- leases ----------------------------------------------------------------------------------------------------

	function ttlMinutes(v, dflt) {
		const n = Number(v);
		if (v === undefined || v === null || v === '' || !Number.isFinite(n) || n <= 0) {
			return dflt;
		}
		return Math.min(n, CFG.maxTtlMin);
	}

	// When a lease runs out. One written before leases existed has no expiry: it counts from when it was made, so an old
	// busy lane left behind by a crash clears itself too.
	function expiresMs(item, dfltTtl) {
		if (item.expires) {
			return Date.parse(item.expires);
		}
		return Date.parse(item.since || item.at || 0) + dfltTtl * MIN;
	}

	function isLive(item, dfltTtl) {
		return expiresMs(item, dfltTtl) > Date.now();
	}

	function newLease(session, ttlMin, dflt, before) {
		const ttl = ttlMinutes(ttlMin, dflt);
		const keepSince = before && before.since && before.session === session;
		return { session, since: keepSince ? before.since : now(), ttlMin: ttl, expires: new Date(Date.now() + ttl * MIN).toISOString() };
	}

	// A busy lane for PATCH project: {text, since, session, ttlMin, expires}. Setting it again renews it.
	function busyEntry(text, ttlMin, session, before) {
		return { text: String(text), ...newLease(session, ttlMin, CFG.busyTtlMin, before) };
	}

	// Pushes one lease's expiry out by its own time limit when `session` holds it and it is still live. True when it moved.
	function renewLease(item, session, dflt) {
		if (item.session !== session || !isLive(item, dflt)) {
			return false;
		}
		const ttl = ttlMinutes(item.ttlMin, dflt) * MIN;
		const next = Date.now() + ttl;
		if (next - expiresMs(item, dflt) < Math.min(30000, ttl / 10)) {
			return false;
		}
		item.expires = new Date(next).toISOString();
		return true;
	}

	// Every request that names a session renews what that session holds. Saved to disk only when the expiry moves by
	// more than half a minute (or a tenth of a short lease), so a chatty session does not rewrite the project file on every call.
	function touchSession(proj, session) {
		if (!session) {
			return;
		}
		const renew = (item, dflt) => renewLease(item, session, dflt);
		let metaChanged = false;
		for (const b of Object.values(proj.meta.busy || {})) {
			metaChanged = renew(b, CFG.busyTtlMin) || metaChanged;
		}
		for (const s of Object.values(proj.meta.slots || {})) {
			metaChanged = renew(s, CFG.slotTtlMin) || metaChanged;
		}
		if (metaChanged) {
			saveProject(proj);
		}
		for (const t of proj.tasks.values()) {
			if (t.claim && renew(t.claim, CFG.claimTtlMin)) {
				saveRecord(proj, 'tasks', t);
			}
		}
	}

	// ---- task claims -----------------------------------------------------------------------------------------------

	// POST /tasks/<id>/claim and DELETE /tasks/<id>/claim. A claim is taken in one step on the server, so two sessions
	// cannot both get the same task; it fails while another session holds it.
	function claimRoute(proj, id, method, body, session, actor) {
		const t = proj.tasks.get(id);
		if (!t) {
			throw httpError(404, `no task ${id}`);
		}
		const held = t.claim && isLive(t.claim, CFG.claimTtlMin) ? t.claim : null;
		if (method === 'POST') {
			if (!session) {
				throw httpError(400, 'a claim needs a session name: pass --session <name>, or set PB_SESSION (or CLAUDE_SESSION_ID)');
			}
			if (held && held.session !== session) {
				throw httpError(409, `task ${id} is claimed by "${held.session}" until ${held.expires}: it is theirs until they release it or the time runs out`);
			}
			const rec = { ...t, claim: newLease(session, body.ttlMin, CFG.claimTtlMin, held), updated: now(), version: t.version + 1 };
			proj.tasks.set(id, rec);
			saveRecord(proj, 'tasks', rec);
			logEvent(proj, { type: 'task', action: 'claim', actor, id, record: rec });
			return rec;
		}
		if (method === 'DELETE') {
			if (!held) {
				return t;
			}
			if (held.session !== session && actor !== 'user' && !body.force) {
				throw httpError(409, `task ${id} is claimed by "${held.session}", not by this session; add force to take it off them`);
			}
			const { claim: _c, ...rest } = t;
			const rec = { ...rest, updated: now(), version: t.version + 1 };
			proj.tasks.set(id, rec);
			saveRecord(proj, 'tasks', rec);
			logEvent(proj, { type: 'task', action: 'unclaim', actor, id, record: rec });
			return rec;
		}
		throw httpError(405, `no route ${method} for a claim`);
	}

	// ---- sub-agent slots -------------------------------------------------------------------------------------------

	function liveSlots(proj) {
		return Object.entries(proj.meta.slots || {}).filter(([, s]) => isLive(s, CFG.slotTtlMin));
	}

	function slotsView(proj) {
		const slots = liveSlots(proj).map(([id, s]) => ({ id, ...s }));
		return { max: proj.meta.maxSubagents, used: slots.length, free: Math.max(0, proj.meta.maxSubagents - slots.length), slots };
	}

	function saveMeta(proj, m) {
		m.updated = now();
		m.version += 1;
		proj.meta = m;
		saveProject(proj);
	}

	// GET/POST /slots and DELETE /slots[/<id>]. maxSubagents becomes a real counter: taking a slot is refused at the limit.
	function slotsRoute(proj, id, method, body, session, actor) {
		if (method === 'GET' && !id) {
			return slotsView(proj);
		}
		if (method === 'POST' && !id) {
			const view = slotsView(proj);
			if (view.used >= view.max) {
				const who = view.slots.map((s) => `${s.session || 'someone'}${s.label ? ` (${s.label})` : ''}`).join(', ');
				throw httpError(409, view.max === 0 ? 'this project works alone: maxSubagents is 0, so there are no sub-agent slots' : `all ${view.max} sub-agent slots are taken${who ? `: ${who}` : ''}; they free up when released or after their time limit`);
			}
			const slotId = crypto.randomBytes(3).toString('hex');
			const m = { ...proj.meta, slots: Object.fromEntries(liveSlots(proj)) };
			m.slots[slotId] = { label: body.label ? String(body.label).slice(0, 120) : '', ...newLease(session, body.ttlMin, CFG.slotTtlMin) };
			saveMeta(proj, m);
			logEvent(proj, { type: 'project', action: 'slot-take', actor, id: slotId, record: m });
			return { id: slotId, ...m.slots[slotId] };
		}
		if (method === 'DELETE') {
			const mine = (s) => (id ? false : session && s.session === session);
			const ids = liveSlots(proj).filter(([k, s]) => k === id || mine(s)).map(([k]) => k);
			if (!ids.length) {
				throw httpError(404, id ? `no slot ${id} (it may already have run out)` : 'this session holds no slots (pass its name, or a slot id)');
			}
			const m = { ...proj.meta, slots: Object.fromEntries(liveSlots(proj).filter(([k]) => !ids.includes(k))) };
			saveMeta(proj, m);
			for (const k of ids) {
				logEvent(proj, { type: 'project', action: 'slot-release', actor, id: k, record: m });
			}
			return { released: ids };
		}
		throw httpError(405, `no route ${method} for slots`);
	}

	// ---- the sweep: expiry and stale flags -------------------------------------------------------------------------

	// What has already been announced as stale, so each task or hand-off is announced once as it goes quiet (and again
	// if it is touched and goes quiet again). Filled quietly on the first sweep, so a restart announces nothing.
	const announced = new Set();
	let seeded = false;

	function isStaleTask(t) {
		return t.status === 'active' && Date.now() - Date.parse(t.updated || 0) > CFG.staleTaskDays * DAY;
	}

	// A hand-off waiting for the user, or an info notice nobody has acknowledged, is not "stale": only questions.
	function isStaleHandoff(h) {
		return h.visible !== false && h.kind !== 'info' && handoffState(h) === 'pending' && Date.now() - Date.parse(h.updated || h.created || 0) > CFG.staleHandoffDays * DAY;
	}

	function flagTask(t) {
		return isStaleTask(t) ? { ...t, stale: true } : t;
	}

	function flagHandoff(h) {
		return isStaleHandoff(h) ? { ...h, stale: true } : h;
	}

	// For the project summary: the limits (the page works out the badge itself from `updated`, since events carry
	// records, not flags) and how many are stale now.
	function summaryExtra(proj) {
		let tasks = 0;
		let handoffs = 0;
		for (const t of proj.tasks.values()) {
			tasks += isStaleTask(t) ? 1 : 0;
		}
		for (const h of proj.handoffs.values()) {
			handoffs += isStaleHandoff(h) ? 1 : 0;
		}
		return { staleAfter: { taskDays: CFG.staleTaskDays, handoffDays: CFG.staleHandoffDays }, stale: { tasks, handoffs } };
	}

	function expireLeases(proj) {
		const busy = proj.meta.busy || {};
		const slots = proj.meta.slots || {};
		const goneBusy = Object.entries(busy).filter(([, b]) => !isLive(b, CFG.busyTtlMin));
		const goneSlots = Object.entries(slots).filter(([, s]) => !isLive(s, CFG.slotTtlMin));
		if (goneBusy.length || goneSlots.length) {
			const m = { ...proj.meta, busy: Object.fromEntries(Object.entries(busy).filter(([, b]) => isLive(b, CFG.busyTtlMin))) };
			if (Object.keys(slots).length) {
				m.slots = Object.fromEntries(Object.entries(slots).filter(([, s]) => isLive(s, CFG.slotTtlMin)));
			}
			saveMeta(proj, m);
			for (const [lane, b] of goneBusy) {
				logEvent(proj, { type: 'project', action: 'busy-expired', actor: 'board', id: lane, session: b.session || '', text: b.text, record: m });
			}
			for (const [k, s] of goneSlots) {
				logEvent(proj, { type: 'project', action: 'slot-expired', actor: 'board', id: k, session: s.session || '', record: m });
			}
		}
		for (const t of [...proj.tasks.values()]) {
			if (t.claim && !isLive(t.claim, CFG.claimTtlMin)) {
				const { claim, ...rest } = t;
				// `updated` stays as it was: a claim running out is not someone touching the task, and must not hide it from the stale check.
				const rec = { ...rest, version: t.version + 1 };
				proj.tasks.set(t.id, rec);
				saveRecord(proj, 'tasks', rec);
				logEvent(proj, { type: 'task', action: 'claim-expired', actor: 'board', id: t.id, session: claim.session || '', record: rec });
			}
		}
	}

	function announceStale(proj) {
		const slug = proj.meta.slug;
		const seen = new Set();
		const check = (key, stale, ev) => {
			if (!stale) {
				return;
			}
			seen.add(key);
			if (!announced.has(key)) {
				announced.add(key);
				if (seeded) {
					logEvent(proj, ev);
				}
			}
		};
		for (const t of proj.tasks.values()) {
			check(`${slug}:t:${t.id}:${t.updated}`, isStaleTask(t), { type: 'task', action: 'stale', actor: 'board', id: t.id, record: t });
		}
		for (const h of proj.handoffs.values()) {
			check(`${slug}:h:${h.id}:${h.updated}`, isStaleHandoff(h), { type: 'handoff', action: 'stale', actor: 'board', id: h.id, record: h });
		}
		// Forget the ones that are no longer stale (touched, done, answered), so they can be announced again.
		for (const key of announced) {
			if (key.startsWith(`${slug}:`) && !seen.has(key)) {
				announced.delete(key);
			}
		}
	}

	// Things that are not in a project (the global locks, lib/locks.js) let go of their expired leases on the same timer.
	const sweepHooks = [];

	function onSweep(fn) {
		sweepHooks.push(fn);
	}

	function sweep() {
		for (const fn of sweepHooks) {
			try {
				fn();
			} catch (e) {
				console.error(`sweep hook: ${e.message}`);
			}
		}
		for (const proj of projects.values()) {
			if (proj.meta.archived) {
				continue;
			}
			try {
				expireLeases(proj);
				announceStale(proj);
			} catch (e) {
				console.error(`sweep ${proj.meta.slug}: ${e.message}`);
			}
		}
		seeded = true;
	}

	// The one timer. unref'd, so it never keeps the process alive.
	function start() {
		sweep();
		setInterval(sweep, CFG.sweepSec * 1000).unref();
	}

	// ---- answers go into the linked task's log ---------------------------------------------------------------------

	function answerText(h) {
		const bits = [`Hand-off "${h.title || h.id}" (${h.id}) was answered: ${h.answer}`];
		if (h.note) {
			bits.push(`note: ${h.note}`);
		}
		if (h.kind === 'steps') {
			const bad = (h.steps || []).map((s, i) => ({ s, a: (h.stepAnswers || {})[i] || {} })).filter((x) => x.a.state && x.a.state !== 'good');
			for (const x of bad) {
				bits.push(`step "${x.s.do}": ${x.a.state}${x.a.note ? ` (${x.a.note})` : ''}`);
			}
		}
		return bits.join('; ');
	}

	// Called after the user's answer is saved. Only when it is complete and differs from what was there, so a note edited
	// again and again does not fill the log.
	function noteAnswerOnTask(proj, h, before) {
		if (!h.task || !h.answeredAt || h.kind === 'message' || h.kind === 'info') {
			return;
		}
		if (before && before.answeredAt && before.answer === h.answer && before.note === h.note) {
			return;
		}
		const t = proj.tasks.get(String(h.task));
		if (!t) {
			return;
		}
		const text = answerText(h);
		if ((t.log || []).slice(-10).some((e) => e.by === 'board' && e.text === text)) {
			return;
		}
		const rec = { ...t, log: [...(t.log || []), { at: now(), by: 'board', text }], updated: now(), version: t.version + 1 };
		proj.tasks.set(rec.id, rec);
		saveRecord(proj, 'tasks', rec);
		logEvent(proj, { type: 'task', action: 'update', actor: 'board', id: rec.id, record: rec });
	}

	function checkTaskRef(rec) {
		if (rec.task !== undefined && rec.task !== null && rec.task !== '') {
			rec.task = String(rec.task);
			if (!ID_RE.test(rec.task)) {
				throw httpError(400, `bad task id "${rec.task}" on the hand-off`);
			}
		} else {
			delete rec.task;
		}
	}

	// ---- webhooks --------------------------------------------------------------------------------------------------

	// Only http and https, so a project cannot make the server open a file: or other kind of address.
	function normalizeWebhooks(list) {
		if (!Array.isArray(list)) {
			throw httpError(400, 'webhooks must be an array of http(s) URLs');
		}
		const out = [];
		for (const raw of list) {
			let u;
			try {
				u = new URL(String(raw).trim());
			} catch {
				throw httpError(400, `webhook "${raw}" is not a URL`);
			}
			if (u.protocol !== 'http:' && u.protocol !== 'https:') {
				throw httpError(400, `webhook "${raw}": only http and https URLs`);
			}
			if (!out.includes(u.href)) {
				out.push(u.href);
			}
		}
		if (out.length > MAX_WEBHOOKS) {
			throw httpError(400, `at most ${MAX_WEBHOOKS} webhooks per project`);
		}
		return out;
	}

	const failedAt = new Map();

	// A small JSON body per event. Fire and forget: the request starts after the write is done, has a timeout, follows
	// no redirects, and a failure is logged (once in a while per address) and otherwise ignored.
	function fire(proj, line) {
		const urls = proj.meta.webhooks;
		if (!urls || !urls.length) {
			return;
		}
		const payload = JSON.stringify({ project: proj.meta.slug, type: line.type, action: line.action, id: line.id ?? null, at: line.at });
		for (const url of urls) {
			try {
				fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'project-boards-webhook' }, body: payload, redirect: 'manual', signal: AbortSignal.timeout(CFG.webhookTimeoutMs) })
					.then((r) => r.body && r.body.cancel && r.body.cancel())
					.catch((e) => warn(url, e));
			} catch (e) {
				warn(url, e);
			}
		}
	}

	function warn(url, e) {
		if (Date.now() - (failedAt.get(url) || 0) > 10 * MIN) {
			failedAt.set(url, Date.now());
			console.error(`webhook ${url.replace(/\?.*$/, '')}: ${e.cause ? e.cause.code || e.cause.message : e.message}`);
		}
	}

	return { CFG, lease: { ttlMinutes, newLease, isLive, renewLease }, onSweep, busyEntry, touchSession, claimRoute, slotsRoute, start, sweep, flagTask, flagHandoff, summaryExtra, noteAnswerOnTask, checkTaskRef, normalizeWebhooks, fire };
}

module.exports = { createAutomations, cleanSession };
