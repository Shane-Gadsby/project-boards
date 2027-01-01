#!/usr/bin/env node
// Project Boards: a local task board + hand-offs queue shared by several Claude Code projects.
// No dependencies. Data is flat files: data/projects/<slug>/{project.json, tasks/<id>.json, handoffs/<id>.json,
// media/, events.jsonl}. One process owns the files; every write goes through it.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { onboardingText, shortOnboardingText } = require('./lib/onboarding');
const { enrolText } = require('./lib/enrol');
const crypto = require('crypto');
const zlib = require('zlib');
const { pipeline } = require('stream');
const { createAuth } = require('./lib/auth');
const { depsText } = require('./lib/deps-guide');
const { installScript, installPs1Script } = require('./lib/install');
const { upgradeText } = require('./lib/upgrade-guide');
const { createUpdater } = require('./lib/updater');
const { createDocs, RAW_TYPES, SANDBOX_CSP } = require('./lib/docs');
const { createReports } = require('./lib/reports');
const { createAutomations, cleanSession } = require('./lib/automations');
const { whatsNewText } = require('./lib/whatsnew');
const { deriveStatus, resolutionOf, firstWord, STATUSES } = require('./lib/status');
const { searchBoard, staleBoard } = require('./lib/search');
const machines = require('./lib/machines');
const { createResearch } = require('./lib/research');
const { createResources } = require('./lib/resources');
const { createUsage } = require('./lib/usage');
const { createLocks } = require('./lib/locks');
const { createProcedures } = require('./lib/procedures');

const VERSION = '1.30.3';
const ROOT = __dirname;
const PORT = Number(process.env.PB_PORT || 4780);
const HOST = process.env.PB_HOST || '0.0.0.0';
// Where clients (the machines running Claude sessions) see this folder, for the paths the onboarding page prints.
const CLIENT_ROOT = process.env.PB_CLIENT_ROOT || ROOT;
const DATA = process.env.PB_DATA || path.join(ROOT, 'data');
// A sub-path this server also answers on, as /projects. Requests under it and at the root both work, each with its own links.
const BASE_PATH = cleanBasePath(process.env.PB_BASE_PATH);
if (process.env.PB_BASE_PATH && !BASE_PATH && process.env.PB_BASE_PATH.replace(/\/+/g, '')) {
	throw new Error(`PB_BASE_PATH is not a path: ${process.env.PB_BASE_PATH}`);
}
const PUBLIC = path.join(ROOT, 'public');
const PROJECTS_DIR = path.join(DATA, 'projects');
const MAX_BODY = 200 * 1024 * 1024;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const HANDOFF_KINDS = ['choice', 'text', 'look', 'steps', 'info', 'message', 'reply'];
const STEP_STATES = ['good', 'blocked', 'work'];

fs.mkdirSync(PROJECTS_DIR, { recursive: true });

const auth = createAuth({ dataDir: DATA, writeJson: (...a) => writeJson(...a), envMode: process.env.PB_AUTH });
const docs = createDocs({ dataDir: DATA, projectDir: (s) => projectDir(s), writeJson: (...a) => writeJson(...a), readJson: (f) => readJson(f),
	logEvent: (...a) => logEvent(...a), httpError: (...a) => httpError(...a), now: () => now(), slugify: (t) => slugify(t), idRe: ID_RE });
const reports = createReports({ dataDir: DATA, projectDir: (s) => projectDir(s), writeJson: (...a) => writeJson(...a), readJson: (f) => readJson(f),
	logEvent: (...a) => logEvent(...a), httpError: (...a) => httpError(...a), now: () => now() });

// The command line is served from here (GET /pb, /api/pb, /install), so it is read fresh whenever bin/pb changes:
// a new pb is published by saving the file, without a restart.
const PB_FILE = path.join(ROOT, 'bin', 'pb');
let cli = { mtime: -1 };
function cliInfo() {
	let st;
	try {
		st = fs.statSync(PB_FILE);
	} catch {
		return null;
	}
	if (st.mtimeMs !== cli.mtime) {
		const buf = fs.readFileSync(PB_FILE);
		const m = /^const VERSION = '([^']+)'/m.exec(buf.toString('utf8'));
		cli = { mtime: st.mtimeMs, buf, version: m ? m[1] : '0', sha256: crypto.createHash('sha256').update(buf).digest('hex'), size: buf.length };
	}
	return cli;
}

// What this server stamps into the pb it publishes: the address pb treats as home (and upgrades from), and a LAN address
// if it has one. From the environment, else data/publish.json; with
// neither, the address the download came in on. One source, so no server's copy names another's.
function readPublishFile() {
	try {
		return JSON.parse(fs.readFileSync(path.join(DATA, 'publish.json'), 'utf8'));
	} catch {
		return {}; // optional
	}
}

function publishSettings() {
	const f = readPublishFile();
	return { url: process.env.PB_PUBLIC_URL || f.url || '', lan: process.env.PB_LAN_URL || f.lan || '' };
}

const updater = createUpdater({
	root: ROOT, dataDir: DATA, version: VERSION, httpError: (...a) => httpError(...a),
	mode: () => process.env.PB_UPDATE_MODE || readPublishFile().update || '',
});

function cliFor(req) {
	const c = cliInfo();
	if (!c) {
		return null;
	}
	const p = publishSettings();
	const safe = (v) => (/^[\w:/.\-@[\]]*$/.test(v) ? v : '');
	const text = c.buf.toString('utf8')
		.replace(/^const DEFAULT_SERVER = '.*';$/m, `const DEFAULT_SERVER = '${safe(p.url || baseUrl(req))}';`)
		.replace(/^const DEFAULT_LAN = '.*';$/m, `const DEFAULT_LAN = '${safe(p.lan)}';`);
	const buf = Buffer.from(text);
	return { version: c.version, buf, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
}

// ---------------------------------------------------------------------------------------------------------------
// Store

const projects = new Map(); // slug -> { meta, tasks: Map, handoffs: Map, docs: Map, reports: Map, seq }

function now() {
	return new Date().toISOString();
}

function writeJson(file, value) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.tmp-${process.pid}`;
	fs.writeFileSync(tmp, JSON.stringify(value, null, '\t') + '\n');
	fs.renameSync(tmp, file);
}

function readJson(file) {
	return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function projectDir(slug) {
	return path.join(PROJECTS_DIR, slug);
}

function loadRecords(dir) {
	const map = new Map();
	if (!fs.existsSync(dir)) {
		return map;
	}
	for (const name of fs.readdirSync(dir)) {
		if (!name.endsWith('.json')) {
			continue;
		}
		try {
			const rec = readJson(path.join(dir, name));
			map.set(String(rec.id), rec);
		} catch (e) {
			console.error(`skipping unreadable ${path.join(dir, name)}: ${e.message}`);
		}
	}
	return map;
}

function loadAll() {
	for (const slug of fs.readdirSync(PROJECTS_DIR)) {
		const dir = projectDir(slug);
		const metaFile = path.join(dir, 'project.json');
		if (!fs.existsSync(metaFile)) {
			continue;
		}
		const meta = normalizeProject(readJson(metaFile));
		projects.set(slug, {
			meta,
			tasks: new Map([...loadRecords(path.join(dir, 'tasks'))].map(([id, t]) => [id, ensureLogIds(t)])),
			handoffs: loadRecords(path.join(dir, 'handoffs')),
			docs: loadRecords(path.join(dir, 'docs')),
			reports: loadRecords(path.join(dir, 'reports')),
			seq: lastSeq(dir),
			recent: [],
		});
		numberHandoffs(projects.get(slug));
	}
}

// Every hand-off has a short number beside its id (H12 on the page and in pb), so the user and a session can name one
// in a message. Hand-offs from before 1.24.0 get theirs here, once, in the order they were made.
function numberHandoffs(proj) {
	let max = 0;
	for (const h of proj.handoffs.values()) {
		if (Number.isInteger(h.num) && h.num > max) {
			max = h.num;
		}
	}
	const key = (h) => `${h.created || ''} ${h.id}`;
	for (const h of [...proj.handoffs.values()].filter((x) => !Number.isInteger(x.num)).sort((a, b) => (key(a) < key(b) ? -1 : 1))) {
		h.num = ++max;
		saveRecord(proj, 'handoffs', h);
	}
	proj.handoffNum = max;
}

// The id a request means: a hand-off's own id, or its short number as H12 (h12).
function handoffKey(proj, id) {
	const s = String(id);
	const m = proj.handoffs.has(s) ? null : /^h(\d+)$/i.exec(s);
	if (m) {
		for (const h of proj.handoffs.values()) {
			if (h.num === Number(m[1])) {
				return h.id;
			}
		}
	}
	return s;
}

// The sequence number carries on across restarts (it used to start again at 0), so a client that keeps a copy in step
// with GET /changes?since=<seq> can tell a restart from "nothing new". Read from the end of the event log.
function lastSeq(dir) {
	for (const name of ['events.jsonl', 'events.1.jsonl']) {
		try {
			const file = path.join(dir, name);
			const size = fs.statSync(file).size;
			const fd = fs.openSync(file, 'r');
			const len = Math.min(size, 256 * 1024);
			const buf = Buffer.alloc(len);
			fs.readSync(fd, buf, 0, len, size - len);
			fs.closeSync(fd);
			const lines = buf.toString('utf8').trim().split('\n');
			for (let i = lines.length - 1; i >= 0; i--) {
				try {
					const seq = JSON.parse(lines[i]).seq;
					if (Number.isFinite(seq)) {
						return seq;
					}
				} catch {
					// a line cut by the 256 KB window
				}
			}
		} catch {
			// no such file
		}
	}
	return 0;
}

// What one sub-agent may use (pb settings workerBudget): tool calls and peak context, in tokens. What a sub-agent costs grows
// with the square of its length, so its size matters more than how many run at once.
const WORKER_BUDGET = { calls: 80, context: 200000 };
function workerBudget(b, had = WORKER_BUDGET) {
	const v = b && typeof b === 'object' ? b : {};
	return { calls: clampInt(v.calls, 1, 5000, had.calls), context: clampInt(v.context, 10000, 2000000, had.context) };
}

function normalizeProject(p) {
	return {
		slug: p.slug,
		name: p.name || p.slug,
		path: p.path || '',
		// A folder per machine (lib/machines.js), beside the one path: PCs lay the same project out differently.
		...(Object.keys(machines.clean(p.paths)).length ? { paths: machines.clean(p.paths) } : {}),
		description: p.description || '',
		maxSubagents: clampInt(p.maxSubagents, 0, 10, 0),
		workerBudget: workerBudget(p.workerBudget),
		lanes: Array.isArray(p.lanes) ? p.lanes.filter((l) => l && typeof l.id === 'string') : [],
		banner: p.banner || '',
		// The project's own working rules ("all code is braced GDScript"), on the board rather than in each machine's
		// memory, and a living hand-over note (where the last session stopped, what is next). pb start prints both.
		conventions: p.conventions || '',
		...(p.handover && p.handover.text ? { handover: p.handover } : {}),
		busy: p.busy && typeof p.busy === 'object' ? p.busy : {},
		// Sub-agent slots taken now (pb slot take), and URLs told about each event (pb set --webhook): see lib/automations.js.
		...(p.slots && typeof p.slots === 'object' && Object.keys(p.slots).length ? { slots: p.slots } : {}),
		...(Array.isArray(p.webhooks) && p.webhooks.length ? { webhooks: p.webhooks.filter((u) => typeof u === 'string') } : {}),
		...(Array.isArray(p.procedures) && p.procedures.length ? { procedures: p.procedures.filter((x) => typeof x === 'string') } : {}),
		...(p.archived ? { archived: p.archived } : {}),
		created: p.created || now(),
		updated: p.updated || now(),
		version: p.version || 1,
	};
}

function protectSystem(proj) {
	if (proj.meta.slug === SYSTEM_SLUG) {
		throw httpError(400, 'this is the board\'s own project, which it needs: it cannot be archived or deleted');
	}
}

function setArchived(proj, archived, actor) {
	protectSystem(proj);
	const m = { ...proj.meta };
	delete m.archived;
	if (archived) {
		m.archived = proj.meta.archived || now();
	}
	m.updated = now();
	m.version += 1;
	proj.meta = m;
	saveProject(proj);
	logEvent(proj, { type: 'project', action: archived ? 'archive' : 'unarchive', actor, record: m });
	wakeWaiters(proj); // nobody should sleep on a project that has stopped
	return projectSummary(proj);
}

// Permanent: the project's folder goes, with its tasks, hand-offs, docs, history and media. Back up first if in doubt.
function deleteProject(proj) {
	protectSystem(proj);
	const { slug } = proj.meta;
	const removed = { tasks: proj.tasks.size, handoffs: proj.handoffs.size, docs: proj.docs.size, reports: proj.reports.size };
	projects.delete(slug);
	wakeWaiters(proj);
	broadcast(slug, { type: 'project', action: 'delete', id: slug });
	for (const res of sseClients.get(slug) || []) {
		res.end();
	}
	sseClients.delete(slug);
	docs.removeProject(slug);
	procs.removeProject(slug);
	reports.removeProject(slug);
	if (watchers[slug]) {
		delete watchers[slug];
		saveWatchers([]);
	}
	fs.rmSync(projectDir(slug), { recursive: true, force: true });
	console.log(`${now()} deleted project ${slug}: ${JSON.stringify(removed)}`);
	return { deleted: slug, ...removed };
}

function clampInt(v, lo, hi, dflt) {
	const n = Number.parseInt(v, 10);
	if (!Number.isFinite(n)) {
		return dflt;
	}
	return Math.min(hi, Math.max(lo, n));
}

function saveProject(proj) {
	writeJson(path.join(projectDir(proj.meta.slug), 'project.json'), proj.meta);
}

function saveRecord(proj, kind, rec) {
	writeJson(path.join(projectDir(proj.meta.slug), kind, `${safeFileId(rec.id)}.json`), rec);
}

function deleteRecordFile(proj, kind, id) {
	const f = path.join(projectDir(proj.meta.slug), kind, `${safeFileId(id)}.json`);
	if (fs.existsSync(f)) {
		fs.unlinkSync(f);
	}
}

function safeFileId(id) {
	return String(id).replace(/[^A-Za-z0-9._-]/g, '_');
}

// events.jsonl is a history for people, nothing reads it back. It used to hold the whole record on every change, log
// and body included, so a task with a long log was copied again with each note (one board's file reached 25 MB). Now a
// line holds the record without its body and log, plus the log entry this change added; the file rotates at 5 MB,
// keeping one older file (events.1.jsonl).
const EVENTS_MAX = Number(process.env.PB_EVENTS_MAX || 5 * 1024 * 1024);

function eventLine(line) {
	const r = line.record;
	if (!r || (r.log === undefined && r.body === undefined)) {
		return line;
	}
	const { log, body: _b, ...rest } = r;
	const last = Array.isArray(log) && log.length ? log[log.length - 1] : null;
	return { ...line, record: rest, ...(last && Math.abs(Date.parse(last.at) - Date.parse(r.updated)) < 1000 ? { logAdded: last } : {}) };
}

function appendEvent(slug, line) {
	const file = path.join(projectDir(slug), 'events.jsonl');
	try {
		if (fs.existsSync(file) && fs.statSync(file).size > EVENTS_MAX) {
			fs.renameSync(file, path.join(projectDir(slug), 'events.1.jsonl'));
		}
		fs.appendFileSync(file, JSON.stringify(eventLine(line)) + '\n');
	} catch (e) {
		console.error(`event log: ${e.message}`);
	}
}

// The newest events per project, in memory, for GET /changes. Older than that (or from before a restart), the answer
// says reset: fetch the lists again.
const CHANGES_KEPT = 5000;

function changesSince(proj, since, slim) {
	const recent = proj.recent || [];
	if (since >= proj.seq) {
		return { seq: proj.seq, changes: [] };
	}
	if (!recent.length || since < recent[0].seq - 1) {
		return { seq: proj.seq, reset: true, changes: [] };
	}
	const out = recent.filter((l) => l.seq > since);
	return { seq: proj.seq, changes: slim ? out.map(eventLine) : out };
}

function logEvent(proj, ev) {
	proj.seq += 1;
	const line = { seq: proj.seq, at: now(), ...ev };
	appendEvent(proj.meta.slug, line);
	proj.recent = proj.recent || [];
	proj.recent.push(line);
	if (proj.recent.length > CHANGES_KEPT) {
		proj.recent.splice(0, proj.recent.length - CHANGES_KEPT);
	}
	broadcast(proj.meta.slug, line);
	automations.fire(proj, line);
	if (ev.actor === 'user') {
		if (ev.type === 'handoff' && ev.action === 'answer') {
			wakeAfterQuiet(proj);
		} else {
			wakeWaiters(proj);
		}
	}
	return line;
}

// Procedures: known ways of testing, global (data/procedures) with per-project additions (lib/procedures.js). The ones in
// seeds/procedures/*.md are loaded when there are none, below, once the projects are known.
const procs = createProcedures({ dataDir: DATA, projectDir: (s) => projectDir(s), httpError: (...a) => httpError(...a), now: () => now(), idRe: ID_RE, slugify: (t) => slugify(t),
	seedDir: path.join(ROOT, 'seeds', 'procedures'), logEvent: (...a) => logEvent(...a), projects, broadcastAll: (ev) => { for (const p of projects.values()) { broadcast(p.meta.slug, ev); } } });

// Leases, stale flags, answers into task logs and webhooks (lib/automations.js).
const automations = createAutomations({ projects, now, saveProject, saveRecord, logEvent, handoffState: (h) => handoffState(h), httpError, ID_RE });

// ---------------------------------------------------------------------------------------------------------------
// Global rules: apply to every project; the user edits them on the page, every session reads them.

const RULES_FILE = path.join(DATA, 'rules.json');
const DEFAULT_RULES = [
	'Visual A/B: anything that can be judged by eye (a rendering difference, a UI change, before/after, option A vs B) goes to the user as a "look" hand-off with screenshots of each variant, cropped to what matters and captioned. Never describe a visual difference only in words, and never ask the user to go and look for themselves.',
	'Over time: anything whose point is how it behaves over time (animation, motion, timing, flicker, transitions, loading, sync) goes to the user as a "look" hand-off with a short video of each variant, long enough to show the behavior, captioned. A screenshot cannot show it.',
];

function loadRules() {
	if (!fs.existsSync(RULES_FILE)) {
		const rules = { rules: DEFAULT_RULES.map((text, i) => ({ id: i + 1, text })), updated: now(), version: 1 };
		writeJson(RULES_FILE, rules);
		return rules;
	}
	return readJson(RULES_FILE);
}

let globalRules = loadRules();

function rulesMarkdown() {
	return globalRules.rules.map((r, i) => `${i + 1}. ${r.text}`).join('\n');
}

// Research outcomes and named locks, both global (lib/research.js, lib/locks.js). The pages hear about a change on
// whichever project they have open.
function broadcastAll(ev) {
	for (const p of projects.values()) {
		broadcast(p.meta.slug, ev);
	}
}

const research = createResearch({ dataDir: DATA, writeJson, readJson, httpError, now, idRe: ID_RE, onChange: (action, id) => broadcastAll({ type: 'research', action, id }) });
// Premade assets for every project: records in MongoDB, files on disk (lib/resources.js).
const resources = createResources({ dataDir: DATA, dir: process.env.PB_RESOURCES_DIR || '', mongoUrl: process.env.PB_MONGO_URL || '', mongoDb: process.env.PB_MONGO_DB || '', writeJson, readJson, httpError, now, idRe: ID_RE,
	onChange: (action, id) => broadcastAll({ type: 'resource', action, id }) });
// What the work cost, as each PC reported it (lib/usage.js).
const usage = createUsage({ dataDir: DATA, writeJson, readJson, httpError, now, onChange: () => broadcastAll({ type: 'usage' }) });
const locks = createLocks({ dataDir: DATA, readJson, writeJson, httpError, now, lease: automations.lease, ttlDefaultMin: automations.CFG.lockTtlMin, onChange: (list) => broadcastAll({ type: 'locks', record: list }) });
automations.onSweep(locks.sweep);

// ---------------------------------------------------------------------------------------------------------------
// Live updates: SSE for the page, long-poll waiters for Claude sessions.

const sseClients = new Map(); // slug -> Set(res)
const waiters = new Map(); // slug -> Set({ resolve, timer })

function broadcast(slug, ev) {
	const set = sseClients.get(slug);
	if (!set) {
		return;
	}
	const data = `data: ${JSON.stringify(ev)}\n\n`;
	for (const res of set) {
		res.write(data);
	}
}

// Answers often come in a batch, and a session woken by the first one would act on part of it. So hold the wake until
// the user presses "Tell waiting sessions", or has stopped answering for a while.
const ANSWER_QUIET_MS = Number(process.env.PB_ANSWER_QUIET_MS || 60000);
const quietTimers = new Map(); // slug -> timer

function wakeAfterQuiet(proj) {
	const slug = proj.meta.slug;
	clearTimeout(quietTimers.get(slug));
	quietTimers.set(slug, setTimeout(() => wakeWaiters(proj), ANSWER_QUIET_MS));
}

function waiterCount(slug) {
	const set = waiters.get(slug);
	return set ? set.size : 0;
}

// Sessions that run the pb hook (Claude Code hooks: after tool calls, and before stopping) check in here while they
// work. They are not blocked in pb wait, so they count separately: slug -> Map(session id -> last seen, ms).
const SESSION_SEEN_MS = 5 * 60 * 1000;
const hookSessions = new Map();
// When the user last let their answers through (Tell sessions, or the quiet minute): slug -> ISO time.
const releasedAt = new Map();

function sessionCount(slug) {
	const m = hookSessions.get(slug);
	if (!m) {
		return 0;
	}
	const cutoff = Date.now() - SESSION_SEEN_MS;
	for (const [id, at] of m) {
		if (at < cutoff) {
			m.delete(id);
		}
	}
	return m.size;
}

function seeSession(slug, id) {
	const before = sessionCount(slug);
	if (!hookSessions.has(slug)) {
		hookSessions.set(slug, new Map());
	}
	hookSessions.get(slug).set(id, Date.now());
	if (sessionCount(slug) !== before) {
		broadcast(slug, { type: 'sessions', count: sessionCount(slug) });
	}
}

// Sessions that stopped checking in drop off the page's count.
const sessionCounts = new Map();
setInterval(() => {
	for (const slug of hookSessions.keys()) {
		const n = sessionCount(slug);
		if (sessionCounts.get(slug) !== n) {
			sessionCounts.set(slug, n);
			broadcast(slug, { type: 'sessions', count: n });
		}
	}
}, 30000).unref();

// Answers up to this time are let through to working sessions: everything once the user has been quiet for
// ANSWER_QUIET_MS (so a server restart loses nothing), else up to the last Tell sessions.
function releasedFor(proj) {
	const latest = inboxOf(proj).reduce((t, h) => (h.userUpdatedAt > t ? h.userUpdatedAt : t), '');
	if (latest && Date.now() - Date.parse(latest) >= ANSWER_QUIET_MS) {
		return now();
	}
	return releasedAt.get(proj.meta.slug) || null;
}

function wakeWaiters(proj) {
	const slug = proj.meta.slug;
	clearTimeout(quietTimers.get(slug));
	quietTimers.delete(slug);
	releasedAt.set(slug, now());
	const n = waiterCount(slug);
	if (n === 0) {
		return 0;
	}
	const set = waiters.get(slug);
	const inbox = inboxOf(proj);
	for (const w of set) {
		clearTimeout(w.timer);
		w.resolve({ woke: true, inbox });
	}
	set.clear();
	broadcast(slug, { type: 'waiters', count: 0 });
	return n;
}

// ---------------------------------------------------------------------------------------------------------------
// Tasks

const TASK_FIELDS = ['title', 'state', 'status', 'owner', 'claimed', 'branch', 'results', 'needs', 'file', 'body',
	'summary', 'tags', 'priority', 'source', 'next', 'waitingOn', 'parent', 'links'];

function nextTaskId(proj) {
	let max = 0;
	for (const id of proj.tasks.keys()) {
		const m = /^(\d+)/.exec(id);
		if (m) {
			max = Math.max(max, Number(m[1]));
		}
	}
	return String(max + 1);
}

// Log entries have an id so one can be edited, hidden or removed. Old entries have none: they get one made from when
// and who wrote them, so it is the same on every load until the task is next saved and the id is kept in the file. Two
// entries with the same time and author (a long list written in one second) get -2, -3 by their place in the log.
function ensureLogIds(rec) {
	if (!Array.isArray(rec.log)) {
		return rec;
	}
	const seen = new Set(rec.log.map((l) => l.id).filter(Boolean));
	for (const l of rec.log) {
		if (!l.id) {
			const base = crypto.createHash('sha1').update(`${l.at}|${l.by}`).digest('hex').slice(0, 6);
			let id = base;
			for (let n = 2; seen.has(id); n++) {
				id = `${base}-${n}`;
			}
			seen.add(id);
			l.id = id;
		}
	}
	return rec;
}

// A task as a read returns it. Hidden log entries are kept in the file but left out, with how many; ?hidden=1 puts
// them back. ?logTail=N keeps only the newest N entries (logTotal says how many there were), so a session that wants the
// summary and the last few notes does not pay for a 40 KB log.
function taskView(t, params) {
	if (!Array.isArray(t.log)) {
		return t;
	}
	let log = t.log;
	const out = { ...t };
	if (params.get('hidden') !== '1') {
		log = log.filter((l) => !l.hidden);
		if (log.length !== t.log.length) {
			out.logHidden = t.log.length - log.length;
		}
	}
	if (params.has('logTail')) {
		const n = clampInt(params.get('logTail'), 0, 100000, log.length);
		if (n < log.length) {
			out.logTotal = log.length;
			log = log.slice(log.length - n);
		}
	}
	out.log = log;
	return out;
}

// Edit, hide, unhide or remove one log entry. The history is the point of the log, so nothing here is silent: the task's
// version moves, and the event line keeps the entry as it was.
function changeLogEntry(proj, taskId, entryId, body, actor, remove) {
	const t = proj.tasks.get(taskId);
	if (!t) {
		throw httpError(404, `no task ${taskId}`);
	}
	const log = (t.log || []).map((l) => ({ ...l }));
	const i = log.findIndex((l) => l.id === entryId);
	if (i < 0) {
		throw httpError(404, `task ${taskId} has no log entry ${entryId}`);
	}
	if (body.ifVersion !== undefined && Number(body.ifVersion) !== t.version) {
		throw httpError(409, `task ${taskId} is at version ${t.version}, not ${body.ifVersion}`);
	}
	const before = t.log[i];
	let action;
	if (remove) {
		log.splice(i, 1);
		action = 'log-remove';
	} else {
		const e = log[i];
		if (body.text === undefined && body.hidden === undefined) {
			throw httpError(400, 'send text (edit the entry) and/or hidden (true or false)');
		}
		if (body.text !== undefined) {
			e.text = String(body.text);
			e.edited = now();
			action = 'log-edit';
		}
		if (body.hidden !== undefined) {
			if (body.hidden) {
				e.hidden = true;
			} else {
				delete e.hidden;
			}
			action = body.text !== undefined ? 'log-edit' : body.hidden ? 'log-hide' : 'log-unhide';
		}
	}
	const rec = { ...t, log, updated: now(), version: t.version + 1 };
	proj.tasks.set(taskId, rec);
	saveRecord(proj, 'tasks', rec);
	logEvent(proj, { type: 'task', action, actor, id: taskId, entry: before, record: rec });
	return remove ? { removed: entryId } : log[i];
}

// Done tasks not touched for this many days are archived: left out of the board's task list, found by a search (the
// page's "search older", ?q=) or asked for with ?archived=1. Nothing is moved or deleted.
const ARCHIVE_DAYS = Number(process.env.PB_ARCHIVE_DAYS || 30);

function isArchived(t) {
	return t.status === 'done' && Date.now() - Date.parse(t.updated || t.created || 0) > ARCHIVE_DAYS * 86400000;
}

// Search covers what the list leaves out too (body, summary, log), since that is what an old task is remembered by.
function taskMatches(t, q) {
	return JSON.stringify([t.id, t.title, t.state, t.owner, t.branch, t.summary, t.tags, t.body, (t.log || []).filter((l) => !l.hidden).map((l) => l.text)]).toLowerCase().includes(q);
}

// What the state reads when the column is set by hand and the old state no longer fits it.
const STATE_FOR_STATUS = { todo: 'open', active: 'in-progress', waiting: 'waiting-on-user', done: 'done' };

function applyTaskFields(rec, body) {
	for (const k of TASK_FIELDS) {
		if (body[k] !== undefined) {
			rec[k] = body[k];
		}
	}
	if (body.status !== undefined) {
		if (!STATUSES.includes(body.status)) {
			throw httpError(400, `status must be one of ${STATUSES.join(', ')}`);
		}
		rec.statusLocked = true;
		// The column was chosen by hand, so the free-text state may still describe the old one ("open" on a done task).
		// Unless the same request set the state too, bring it in line, keeping a state that already agrees.
		if (body.state === undefined && deriveStatus(rec.state) !== rec.status) {
			rec.state = STATE_FOR_STATUS[rec.status];
		}
		// A task put in Waiting whose state now says so needs no lock: the state alone keeps it there, and moving it on with
		// a new state ("done") then works, instead of the column staying put because it was set by hand.
		if (rec.status === 'waiting' && deriveStatus(rec.state) === 'waiting') {
			rec.statusLocked = false;
		}
	} else if (body.state !== undefined && !rec.statusLocked) {
		rec.status = deriveStatus(rec.state);
	}
	if (body.statusLocked === false) {
		rec.statusLocked = false;
		rec.status = deriveStatus(rec.state);
	}
	if (!rec.status) {
		rec.status = deriveStatus(rec.state);
	}
	dropStaleWaitingOn(rec, body);
}

// "What it waits on" only means something while the task is in the Waiting column: once it moves on, an old note left
// behind would read as if it still waited. A request that names waitingOn itself is believed.
function dropStaleWaitingOn(rec, body) {
	if (rec.waitingOn && (rec.status !== 'waiting' || body.waitingOn === '')) {
		delete rec.waitingOn;
	}
}

// ---------------------------------------------------------------------------------------------------------------
// Linked tasks: a subtask names its `parent`; `links` are [{id, rel}] with rel "blocks" (this one blocks that one) or
// "relates". Only the owning side is stored; the other side (children, blocked by) is worked out when asked.

const LINK_RELS = ['blocks', 'relates'];

// Cleans up and checks parent and links on a task about to be saved. Throws a 400 that says what is wrong.
function checkTaskLinks(proj, rec) {
	if (rec.parent === '' || rec.parent === null) {
		delete rec.parent;
	}
	if (rec.parent !== undefined) {
		rec.parent = String(rec.parent);
		if (rec.parent === String(rec.id)) {
			throw httpError(400, 'a task cannot be its own parent');
		}
		if (!proj.tasks.has(rec.parent)) {
			throw httpError(400, `parent: no task ${rec.parent}`);
		}
		// Walk up from the parent: meeting this task means the new parent would sit under it.
		for (let up = proj.tasks.get(rec.parent), hops = 0; up && up.parent !== undefined && hops < 100; up = proj.tasks.get(String(up.parent)), hops++) {
			if (String(up.parent) === String(rec.id)) {
				throw httpError(400, `task ${rec.parent} is already under ${rec.id}: that would make a loop`);
			}
		}
	}
	if (rec.links === null || (Array.isArray(rec.links) && !rec.links.length)) {
		delete rec.links;
	}
	if (rec.links !== undefined) {
		if (!Array.isArray(rec.links)) {
			throw httpError(400, 'links must be an array of {id, rel}');
		}
		const seen = new Set();
		rec.links = rec.links.map((l) => {
			const link = typeof l === 'string' || typeof l === 'number' ? { id: String(l), rel: 'relates' } : { id: String((l || {}).id ?? ''), rel: String((l || {}).rel || 'relates') };
			if (!LINK_RELS.includes(link.rel)) {
				throw httpError(400, `link rel must be one of ${LINK_RELS.join(', ')}`);
			}
			if (link.id === String(rec.id)) {
				throw httpError(400, 'a task cannot link to itself');
			}
			if (!proj.tasks.has(link.id)) {
				throw httpError(400, `link: no task ${link.id}`);
			}
			return link;
		}).filter((l) => !seen.has(`${l.rel}:${l.id}`) && seen.add(`${l.rel}:${l.id}`));
	}
}

// A task with the other side of its relations added, for GET /tasks/<id>: its children, what it blocks / is blocked by,
// and what relates to it, each with a title and column so a reader need not fetch them.
function taskWithRelations(proj, t) {
	const brief = (x) => ({ id: x.id, title: x.title, status: x.status });
	const out = { ...t };
	const children = [...proj.tasks.values()].filter((x) => x.parent !== undefined && String(x.parent) === String(t.id));
	if (children.length) {
		out.children = children.map(brief);
	}
	const related = [];
	for (const l of t.links || []) {
		const x = proj.tasks.get(l.id);
		related.push({ id: l.id, rel: l.rel === 'blocks' ? 'blocks' : 'relates', ...(x ? brief(x) : {}) });
	}
	for (const x of proj.tasks.values()) {
		for (const l of x.links || []) {
			// Two tasks that each list the other as "relates" are one relation, shown once.
			if (l.id === String(t.id) && !(l.rel !== 'blocks' && related.some((r) => r.id === x.id && r.rel === 'relates'))) {
				related.push({ ...brief(x), rel: l.rel === 'blocks' ? 'blocked-by' : 'relates' });
			}
		}
	}
	if (related.length) {
		out.related = related;
	}
	return out;
}

function upsertTask(proj, body, actor, { create = true, update = true } = {}) {
	let id = body.id !== undefined && body.id !== null && body.id !== '' ? String(body.id) : null;
	if (id !== null && !ID_RE.test(id)) {
		throw httpError(400, `bad task id "${id}" (letters, digits, . _ -)`);
	}
	const existing = id !== null ? proj.tasks.get(id) : null;
	if (existing) {
		if (!update) {
			throw httpError(409, `task ${id} exists`);
		}
		if (body.ifVersion !== undefined && Number(body.ifVersion) !== existing.version) {
			throw httpError(409, `task ${id} is at version ${existing.version}, not ${body.ifVersion}`);
		}
		const rec = { ...existing };
		applyTaskFields(rec, body);
		checkTaskLinks(proj, rec);
		if (body.note) {
			rec.log = [...(rec.log || []), { at: now(), by: actor, text: String(body.note) }];
			ensureLogIds(rec);
		}
		rec.updated = now();
		rec.version = existing.version + 1;
		proj.tasks.set(id, rec);
		saveRecord(proj, 'tasks', rec);
		logEvent(proj, { type: 'task', action: 'update', actor, id, record: rec });
		return rec;
	}
	if (!create) {
		throw httpError(404, `no task ${id}`);
	}
	if (id === null) {
		id = nextTaskId(proj);
	}
	if (!body.title) {
		throw httpError(400, 'a new task needs a title');
	}
	const rec = { id, title: '', state: 'open', created: now(), updated: now(), version: 1, log: [] };
	applyTaskFields(rec, body);
	checkTaskLinks(proj, rec);
	if (body.note) {
		rec.log.push({ at: now(), by: actor, text: String(body.note) });
		ensureLogIds(rec);
	}
	proj.tasks.set(id, rec);
	saveRecord(proj, 'tasks', rec);
	logEvent(proj, { type: 'task', action: 'create', actor, id, record: rec });
	return rec;
}

// ---------------------------------------------------------------------------------------------------------------
// Hand-offs

const HANDOFF_FIELDS = ['kind', 'title', 'question', 'context', 'choices', 'default', 'media', 'steps', 'lane', 'order',
	'visible', 'source', 'ref', 'tags', 'task', 'procedure', 'priority'];

function validateHandoff(rec) {
	if (!HANDOFF_KINDS.includes(rec.kind)) {
		throw httpError(400, `kind must be one of ${HANDOFF_KINDS.join(', ')}`);
	}
	// A reply card answers a message from the user, so only the server makes one (replyTo is not a field a write can set).
	if (rec.kind === 'reply' && !rec.replyTo) {
		throw httpError(400, 'a reply card is made when the user asks for a reply, or by pb reply <message id> "<text>": it cannot be posted as a hand-off');
	}
	if (rec.priority !== undefined && rec.priority !== 'high') {
		if (rec.priority) {
			throw httpError(400, 'priority is "high" or left out');
		}
		delete rec.priority;
	}
	if (rec.choices !== undefined) {
		if (!Array.isArray(rec.choices)) {
			throw httpError(400, 'choices must be an array of {label, detail} or strings');
		}
		rec.choices = rec.choices.map((c) => (typeof c === 'string' ? { label: c } : { label: String(c.label), detail: c.detail || '' }));
	}
	if (rec.steps !== undefined) {
		if (!Array.isArray(rec.steps)) {
			throw httpError(400, 'steps must be an array of {do, expect} or strings');
		}
		rec.steps = rec.steps.map((s) => (typeof s === 'string' ? { do: s, expect: '' } : { do: String(s.do || ''), expect: String(s.expect || '') }));
	}
	automations.checkTaskRef(rec);
	if (rec.media !== undefined) {
		if (!Array.isArray(rec.media)) {
			throw httpError(400, 'media must be an array of {url, kind, caption}');
		}
		rec.media = rec.media.map((m) => ({ url: String(m.url || ''), kind: mediaKind(m), caption: m.caption || '' }));
	}
}

// image, video or audio. The file's extension wins over the kind the caller sent: an MP3 filed as "image" shows a broken
// picture and no player (it happened), and nobody sends a kind on purpose for a file whose name says what it is.
const AUDIO_EXT = /\.(mp3|ogg|oga|opus|wav|flac|m4a|aac)(\?|#|$)/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i;
function mediaKind(m) {
	const url = String(m.url || '');
	if (AUDIO_EXT.test(url)) {
		return 'audio';
	}
	if (VIDEO_EXT.test(url)) {
		return 'video';
	}
	return m.kind === 'video' || m.kind === 'audio' ? m.kind : 'image';
}

// What a hand-off asks, as opposed to what was said back: changing any of this on one the user has already answered
// would silently keep the old answer under the new question.
const ASKED_FIELDS = ['kind', 'title', 'question', 'choices', 'steps'];
// The user's side of a hand-off (and Claude's acknowledgement of it), which a reopen clears.
const REPLY_FIELDS = ['answer', 'note', 'stepAnswers', 'replyMedia', 'answeredAt', 'userUpdatedAt', 'ackedAt', 'ackNote', 'withdrawnAt'];

// Global rules 1 and 2: a look shows the user the thing itself. Imported history is exempt.
function requireLookMedia(rec, actor) {
	if (rec.kind === 'look' && actor !== 'import' && !(rec.media || []).some((m) => m.url)) {
		throw httpError(400, 'a "look" hand-off needs at least one screenshot or video (global rules: screenshots for visual A/B, videos for anything over time); upload with pb upload or POST /media');
	}
}

// The page marks each step, so a list of none could never be answered: its Send button has nothing to send.
function requireSteps(rec, actor) {
	if (rec.kind === 'steps' && actor !== 'import' && !(rec.steps || []).some((s) => s.do)) {
		throw httpError(400, 'a "steps" hand-off needs at least one step, or there is nothing on the page to mark: pb ask --step "do this|this should happen"');
	}
}

function slugify(text) {
	return String(text || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'item';
}

// `done: true` on an import (or any non-user write): the hand-off is already answered and acted on, so it is history and
// not pending. Stamps what is missing, so a file of old hand-offs does not need userUpdatedAt/ackedAt set by hand.
function markDone(rec, body, actor) {
	if (!body.done || actor === 'user') {
		return;
	}
	const at = rec.answeredAt || rec.userUpdatedAt || rec.created || now();
	rec.answeredAt = rec.answeredAt || at;
	rec.userUpdatedAt = rec.userUpdatedAt || at;
	// The acknowledgement must not be older than the answer, or it would still show as answered.
	if (!rec.ackedAt || rec.ackedAt < rec.userUpdatedAt) {
		rec.ackedAt = rec.userUpdatedAt;
	}
}

function upsertHandoff(proj, body, actor) {
	let id = body.id ? handoffKey(proj, body.id) : null;
	if (id !== null && !ID_RE.test(id)) {
		throw httpError(400, `bad hand-off id "${id}"`);
	}
	const existing = id !== null ? proj.handoffs.get(id) : null;
	if (existing) {
		if (body.ifVersion !== undefined && Number(body.ifVersion) !== existing.version) {
			throw httpError(409, `hand-off ${id} is at version ${existing.version}, not ${body.ifVersion}`);
		}
		const rec = { ...existing };
		// `reopen` asks the question again: the old answer, step answers, reply media and acknowledgement go, so it is
		// pending again (and visible, in case it was acknowledged with --hide).
		if (body.reopen && actor !== 'user') {
			for (const k of REPLY_FIELDS) {
				delete rec[k];
			}
			rec.visible = true;
		}
		for (const k of HANDOFF_FIELDS) {
			if (body[k] !== undefined) {
				rec[k] = body[k];
			}
		}
		// Imports may carry the user's earlier answer and Claude's acknowledgement.
		const carriesReply = actor !== 'user' && REPLY_FIELDS.some((k) => body[k] !== undefined);
		if (carriesReply) {
			for (const k of REPLY_FIELDS) {
				if (body[k] !== undefined) {
					rec[k] = body[k];
				}
			}
		}
		markDone(rec, body, actor);
		validateHandoff(rec);
		// Refuse to put a new question over an answer the user (or Claude's ack) already gave: the answer would stay, the
		// new question would never reach the inbox, and nothing would say so. Not when the caller reopens, is the user
		// (editing from the page), or sends the reply itself (history being imported).
		const state = handoffState(existing);
		if (actor !== 'user' && !body.reopen && !carriesReply && !body.done && (state !== 'pending' || hasAnswer(existing))
			&& ASKED_FIELDS.some((k) => JSON.stringify(rec[k] ?? null) !== JSON.stringify(existing[k] ?? null))) {
			throw httpError(409, `hand-off ${id} is already ${state}, so its question was not replaced and the new one would never reach the inbox. Use a new id, or send reopen: true (pb ask --reopen) to clear the old answer and ask again`);
		}
		requireLookMedia(rec, actor);
		requireSteps(rec, actor);
		rec.updated = now();
		rec.version = existing.version + 1;
		proj.handoffs.set(id, rec);
		saveRecord(proj, 'handoffs', rec);
		logEvent(proj, { type: 'handoff', action: 'update', actor, id, record: rec });
		return rec;
	}
	if (id === null) {
		id = slugify(body.title || body.question);
		let n = 2;
		const base = id;
		while (proj.handoffs.has(id)) {
			id = `${base}-${n++}`;
		}
	}
	const rec = { id, kind: 'choice', title: '', question: '', visible: true, order: Date.now(), created: now(), updated: now(), version: 1 };
	for (const k of HANDOFF_FIELDS) {
		if (body[k] !== undefined) {
			rec[k] = body[k];
		}
	}
	for (const k of [...REPLY_FIELDS, 'created']) {
		if (body[k] !== undefined) {
			rec[k] = body[k];
		}
	}
	markDone(rec, body, actor);
	if (!rec.title && !rec.question) {
		throw httpError(400, 'a hand-off needs a title or a question');
	}
	validateHandoff(rec);
	requireLookMedia(rec, actor);
	requireSteps(rec, actor);
	if (actor === 'user') {
		rec.userUpdatedAt = now();
	}
	rec.num = proj.handoffNum = (proj.handoffNum || 0) + 1;
	proj.handoffs.set(id, rec);
	saveRecord(proj, 'handoffs', rec);
	logEvent(proj, { type: 'handoff', action: 'create', actor, id, record: rec });
	return rec;
}

// Whether the user has said anything on this hand-off. Clearing the last of it makes it unanswered again.
// A finished hand-off in the page's list, with any text over LIST_TEXT_MAX cut short and trimmed: true (GET
// /handoffs/<id> has all of it). One session pasted a 7 MB log into a step note, which made the board slow to open.
const LIST_TEXT_MAX = 20000;

function trimForList(h) {
	const cut = (v) => (typeof v === 'string' && v.length > LIST_TEXT_MAX ? `${v.slice(0, LIST_TEXT_MAX)}\n… (${v.length - LIST_TEXT_MAX} more characters)` : v);
	let trimmed = false;
	const out = { ...h };
	for (const k of ['question', 'context', 'answer', 'note', 'ackNote']) {
		if (cut(out[k]) !== out[k]) {
			out[k] = cut(out[k]);
			trimmed = true;
		}
	}
	if (out.stepAnswers) {
		out.stepAnswers = Object.fromEntries(Object.entries(out.stepAnswers).map(([i, a]) => {
			if (a && cut(a.note) !== a.note) {
				trimmed = true;
				return [i, { ...a, note: cut(a.note) }];
			}
			return [i, a];
		}));
	}
	return trimmed ? { ...out, trimmed: true } : h;
}

// Filters any list answer takes, so a script or session asks the server for what it needs rather than fetching it all:
// ?q= (text anywhere in the record), ?updatedSince=<ISO time>, ?fields=a,b (id always included), and ?limit=N with
// ?cursor= from the previous page's X-Next-Cursor header. X-Total-Count says how many matched before paging.
function listQuery(list, url, headers) {
	const q = (url.searchParams.get('q') || '').trim().toLowerCase();
	if (q) {
		list = list.filter((r) => JSON.stringify(r).toLowerCase().includes(q));
	}
	const since = url.searchParams.get('updatedSince');
	if (since) {
		list = list.filter((r) => (r.userUpdatedAt && r.userUpdatedAt > (r.updated || '') ? r.userUpdatedAt : r.updated || '') >= since);
	}
	headers['X-Total-Count'] = String(list.length);
	if (url.searchParams.has('limit')) {
		const start = clampInt(url.searchParams.get('cursor'), 0, list.length, 0);
		const limit = clampInt(url.searchParams.get('limit'), 1, 1000, 100);
		if (start + limit < list.length) {
			headers['X-Next-Cursor'] = String(start + limit);
		}
		list = list.slice(start, start + limit);
	}
	const fields = (url.searchParams.get('fields') || '').split(',').map((f) => f.trim()).filter(Boolean);
	if (fields.length) {
		list = list.map((r) => Object.fromEntries(['id', ...fields].filter((f) => r[f] !== undefined).map((f) => [f, r[f]])));
	}
	return list;
}

// An Idempotency-Key header on a create or a batch: a retry with the same key gets the first answer again instead of
// making a second task or hand-off. Kept a day, in memory.
const idemCache = new Map(); // `${slug}\n${key}` -> { at, status, body }
const IDEM_MS = 86400000;

async function idempotent(req, slug, status, fn) {
	const key = String(req.headers['idempotency-key'] || '').slice(0, 200);
	if (!key) {
		return { status, body: await fn() };
	}
	const k = `${slug}\n${key}`;
	const hit = idemCache.get(k);
	if (hit && Date.now() - hit.at < IDEM_MS) {
		return { status: hit.status, body: hit.body, replay: true };
	}
	const body = await fn();
	idemCache.set(k, { at: Date.now(), status, body });
	if (idemCache.size > 5000) {
		for (const [ck, v] of idemCache) {
			if (Date.now() - v.at > IDEM_MS || idemCache.size > 4000) {
				idemCache.delete(ck);
			}
		}
	}
	return { status, body };
}

function sendIdem(res, r) {
	return send(res, r.status, r.body, r.replay ? { 'Idempotent-Replay': 'true' } : {});
}

// POST /batch {ops: [...]}: several changes in one request, all or nothing. Each op is one of
//   {op: 'task', id?, ...fields, note?, ifVersion?}   create or update a task (as POST/PATCH /tasks)
//   {op: 'note', id, text}                            add a log note to a task
//   {op: 'ack', id, note?, hide?}                     acknowledge a hand-off
//   {op: 'handoff', ...fields}                        create or update a hand-off (as POST /handoffs)
//   {op: 'busy', lane, text}                          mark a lane busy ('' clears it)
//   {op: 'doc', id, ...fields, ifVersion?}            create or update a doc (as PUT /docs/<id>)
// Every op is checked first (exists, ifVersion). If one then fails, the tasks, hand-offs and settings the batch changed
// go back to how they were (doc ops run last, after everything else has worked, since a doc keeps its history).
function runBatch(proj, ops, actor) {
	if (!Array.isArray(ops) || !ops.length) {
		throw httpError(400, 'send {ops: [...]} (or an array of ops)');
	}
	if (ops.length > 200) {
		throw httpError(400, 'at most 200 ops in one batch');
	}
	const KINDS = ['task', 'note', 'ack', 'handoff', 'busy', 'doc'];
	ops.forEach((o, i) => {
		const where = `op ${i + 1} (${o && o.op})`;
		if (!o || !KINDS.includes(o.op)) {
			throw httpError(400, `${where}: op must be one of ${KINDS.join(', ')}`);
		}
		if ((o.op === 'ack' || o.op === 'handoff') && o.id !== undefined && o.id !== null) {
			o.id = handoffKey(proj, o.id);
		}
		const map = o.op === 'task' || o.op === 'note' ? proj.tasks : o.op === 'ack' ? proj.handoffs : o.op === 'doc' ? proj.docs : null;
		const rec = map && o.id !== undefined ? map.get(String(o.id)) : null;
		if ((o.op === 'note' || o.op === 'ack') && !rec) {
			throw httpError(404, `${where}: no ${o.op === 'note' ? 'task' : 'hand-off'} ${o.id}`);
		}
		if (o.ifVersion !== undefined && (!rec || rec.version !== Number(o.ifVersion))) {
			throw httpError(409, `${where}: ${o.id} is at version ${rec ? rec.version : 'none'}, not ${o.ifVersion}: nothing was changed`);
		}
		if (o.op === 'busy' && !o.lane) {
			throw httpError(400, `${where}: needs a lane`);
		}
	});
	const before = { tasks: new Map(), handoffs: new Map(), meta: proj.meta };
	const remember = (kind, id) => {
		if (id !== undefined && id !== null && !before[kind].has(String(id))) {
			before[kind].set(String(id), proj[kind].get(String(id)) || null);
		}
	};
	const results = [];
	try {
		for (const o of ops.filter((x) => x.op !== 'doc')) {
			const { op, ...fields } = o;
			if (op === 'task' || op === 'note') {
				remember('tasks', fields.id);
				const t = upsertTask(proj, op === 'note' ? { id: fields.id, note: fields.text ?? fields.note } : fields, actor);
				remember('tasks', t.id);
				results.push({ op, id: t.id, version: t.version });
			} else if (op === 'ack') {
				remember('handoffs', fields.id);
				const h = ackHandoff(proj, String(fields.id), fields);
				results.push({ op, id: h.id, version: h.version });
			} else if (op === 'handoff') {
				remember('handoffs', fields.id);
				const h = upsertHandoff(proj, fields, actor);
				remember('handoffs', h.id);
				results.push({ op, id: h.id, version: h.version, state: handoffState(h) });
			} else if (op === 'busy') {
				const m = { ...proj.meta, busy: { ...proj.meta.busy } };
				if (fields.text) {
					m.busy[fields.lane] = { text: String(fields.text), since: now() };
				} else {
					delete m.busy[fields.lane];
				}
				m.updated = now();
				m.version += 1;
				proj.meta = m;
				saveProject(proj);
				logEvent(proj, { type: 'project', action: 'update', actor, record: m });
				results.push({ op, lane: fields.lane });
			}
		}
	} catch (e) {
		// Put back what the batch had changed, on disk too, and tell open pages.
		for (const kind of ['tasks', 'handoffs']) {
			for (const [id, rec] of before[kind]) {
				if (rec) {
					proj[kind].set(id, rec);
					saveRecord(proj, kind, rec);
					logEvent(proj, { type: kind === 'tasks' ? 'task' : 'handoff', action: 'update', actor: 'board', id, record: rec, note: 'batch rolled back' });
				} else if (proj[kind].has(id)) {
					proj[kind].delete(id);
					deleteRecordFile(proj, kind, id);
					logEvent(proj, { type: kind === 'tasks' ? 'task' : 'handoff', action: 'delete', actor: 'board', id, note: 'batch rolled back' });
				}
			}
		}
		if (proj.meta !== before.meta) {
			proj.meta = before.meta;
			saveProject(proj);
			logEvent(proj, { type: 'project', action: 'update', actor: 'board', record: proj.meta, note: 'batch rolled back' });
		}
		throw httpError(e.status || 500, `op ${results.length + 1} failed, so the batch was undone: ${e.message}`);
	}
	for (const o of ops.filter((x) => x.op === 'doc')) {
		const { op, ...fields } = o;
		const d = docs.upsert(proj, fields, actor, {});
		results.push({ op, id: d.id, version: d.version });
	}
	return { ok: true, results, seq: proj.seq };
}

function hasAnswer(h) {
	const said = (v) => String(v ?? '').trim() !== '';
	return said(h.answer) || said(h.note) || (h.replyMedia || []).length > 0 || Object.values(h.stepAnswers || {}).some((s) => s && (s.state || said(s.note)));
}

// Answered in full: a hands-on set (several questions in one hand-off) only once every step has an answer, so it is not
// sent to Claude, or shown as answered, after the first one. Keep in step with isComplete() in public/app.js.
function isComplete(h) {
	if (h.kind === 'steps' && (h.steps || []).length) {
		return h.steps.every((_, i) => h.stepAnswers && h.stepAnswers[i] && h.stepAnswers[i].state);
	}
	return hasAnswer(h);
}

// Media the page sends with a message or reply: only files uploaded to this project (POST media), as {url, kind, caption}.
function ownMedia(proj, list) {
	return (Array.isArray(list) ? list : [])
		.filter((m) => m && typeof m.url === 'string' && m.url.startsWith(`/media/${proj.meta.slug}/`))
		.slice(0, 20)
		.map((m) => ({ url: m.url, kind: mediaKind(m), caption: String(m.caption || '').slice(0, 200) }));
}

// The user answers from the page: a choice/text answer and note, one step of a hands-on set, or `clear` for all of it.
function answerHandoff(proj, rawId, body) {
	const id = handoffKey(proj, rawId);
	const existing = proj.handoffs.get(id);
	if (!existing) {
		throw httpError(404, `no hand-off ${id}`);
	}
	const rec = { ...existing };
	if (rec.kind === 'reply' && !rec.repliedAt) {
		throw httpError(409, 'this card has no reply on it yet, so there is nothing to answer');
	}
	// Messages: the user may change what they sent until a session has read it.
	if (rec.kind === 'message') {
		if (rec.ackedAt && rec.ackedAt >= (rec.userUpdatedAt || '')) {
			throw httpError(409, 'This message has already been read, so it can no longer be changed: send a new one');
		}
		const text = body.text !== undefined ? String(body.text) : rec.question;
		const media = body.media !== undefined ? ownMedia(proj, body.media) : rec.media || [];
		if (!text.trim() && !media.length) {
			throw httpError(400, 'text or media required');
		}
		rec.question = text;
		if (media.length) {
			rec.media = media;
		} else {
			delete rec.media;
		}
		rec.edited = now();
	} else if (body.clear) {
		delete rec.answer;
		delete rec.note;
		delete rec.stepAnswers;
		delete rec.replyMedia;
	} else if (body.step !== undefined) {
		const idx = Number(body.step);
		if (!Number.isInteger(idx) || idx < 0 || idx >= (rec.steps || []).length) {
			throw httpError(400, 'bad step index');
		}
		const prev = (rec.stepAnswers || {})[idx] || {};
		const st = body.state !== undefined ? body.state : prev.state;
		if (st !== undefined && st !== null && !STEP_STATES.includes(st)) {
			throw httpError(400, `step state must be one of ${STEP_STATES.join(', ')}`);
		}
		rec.stepAnswers = { ...(rec.stepAnswers || {}), [idx]: { state: st || null, note: body.note !== undefined ? String(body.note) : prev.note || '', at: now() } };
		const answered = (rec.steps || []).every((_, i) => rec.stepAnswers[i] && rec.stepAnswers[i].state);
		if (answered) {
			const states = (rec.steps || []).map((_, i) => rec.stepAnswers[i].state);
			rec.answer = states.every((s) => s === 'good') ? 'all good' : 'needs attention';
		} else {
			delete rec.answer;
		}
	} else {
		if (body.answer !== undefined) {
			rec.answer = body.answer === null ? undefined : String(body.answer);
			if (rec.answer === undefined) {
				delete rec.answer;
			}
		}
		if (body.note !== undefined) {
			rec.note = String(body.note);
		}
	}
	// Images the user pasted into a reply, kept with the hand-off as a whole (also when sent with a step's notes).
	if (rec.kind !== 'message' && !body.clear && body.replyMedia !== undefined) {
		const media = ownMedia(proj, body.replyMedia);
		if (media.length) {
			rec.replyMedia = media;
		} else {
			delete rec.replyMedia;
		}
	}
	// userUpdatedAt moves even when nothing is left: the session may be acting on the old answer, so a withdrawn answer
	// stays in the inbox until it is acknowledged.
	rec.userUpdatedAt = now();
	if (isComplete(rec)) {
		rec.answeredAt = rec.userUpdatedAt;
	} else {
		delete rec.answeredAt;
		rec.visible = true; // back to Waiting, even if it was acknowledged with --hide
	}
	rec.updated = rec.userUpdatedAt;
	rec.version = existing.version + 1;
	proj.handoffs.set(id, rec);
	saveRecord(proj, 'handoffs', rec);
	logEvent(proj, { type: 'handoff', action: 'answer', actor: 'user', id, record: rec });
	// An edited message: its reply card quotes the new words.
	const card = rec.kind === 'message' && rec.reply ? proj.handoffs.get(rec.reply) : null;
	if (card && !card.repliedAt && card.context !== quoteOf(rec)) {
		const quoted = { ...card, context: quoteOf(rec), updated: rec.updated, version: card.version + 1 };
		proj.handoffs.set(card.id, quoted);
		saveRecord(proj, 'handoffs', quoted);
		logEvent(proj, { type: 'handoff', action: 'update', actor: 'board', id: card.id, record: quoted });
	}
	automations.noteAnswerOnTask(proj, rec, existing);
	return rec;
}

function ackHandoff(proj, rawId, body) {
	const id = handoffKey(proj, rawId);
	const existing = proj.handoffs.get(id);
	if (!existing) {
		throw httpError(404, `no hand-off ${id}`);
	}
	// The user ticked "Needs a reply": the message is not dealt with until its card has the reply.
	const owed = existing.kind === 'message' && existing.reply ? proj.handoffs.get(existing.reply) : null;
	if (owed && !owed.repliedAt && !owed.withdrawnAt) {
		throw httpError(409, `the user asked for a reply to this message, on card H${owed.num}: answer it with pb reply H${existing.num} "<answer>" (that acknowledges the message too). If you cannot answer yet, say so first: pb reply H${existing.num} --holding "<what you are doing, what may delay it>". A pb without pb reply is older than 1.25.0: pb upgrade`);
	}
	const rec = { ...existing, ackedAt: now(), ackNote: body.note ? String(body.note) : existing.ackNote || '' };
	if (body.hide) {
		rec.visible = false;
	}
	rec.updated = rec.ackedAt;
	rec.version = existing.version + 1;
	proj.handoffs.set(id, rec);
	saveRecord(proj, 'handoffs', rec);
	logEvent(proj, { type: 'handoff', action: 'ack', actor: 'session', id, record: rec });
	return rec;
}

// Withdraw hand-offs that no longer apply, many at once: each one nobody has answered yet is marked finished, hidden and
// given a note, and stays findable in the finished list. One that has an answer is skipped (the answer is the user's, ack it).
function withdrawHandoffs(proj, body, actor) {
	const note = body.note ? String(body.note) : 'withdrawn: no longer applies';
	const before = body.before ? Date.parse(body.before) : null;
	if (before !== null && Number.isNaN(before)) {
		throw httpError(400, `before: "${body.before}" is not a date`);
	}
	let targets;
	if (Array.isArray(body.ids)) {
		targets = body.ids.map((id) => handoffKey(proj, id));
	} else if (body.allPending) {
		// Info notes wait for an ack, not an answer, so they are left to `pb ack`.
		targets = [...proj.handoffs.values()].filter((h) => handoffState(h) === 'pending' && h.kind !== 'info' && (before === null || Date.parse(h.created) < before)).map((h) => h.id);
	} else {
		throw httpError(400, 'send ids: [...] or allPending: true (with an optional before date)');
	}
	const out = { withdrawn: [], skipped: [] };
	for (const id of targets) {
		const h = proj.handoffs.get(id);
		if (!h) {
			out.skipped.push({ id, why: 'no such hand-off' });
		} else if (handoffState(h) !== 'pending' || hasAnswer(h)) {
			out.skipped.push({ id, why: `already ${handoffState(h)}` });
		} else {
			const at = now();
			const rec = { ...h, withdrawnAt: at, ackedAt: at, ackNote: note, visible: false, updated: at, version: h.version + 1 };
			proj.handoffs.set(id, rec);
			saveRecord(proj, 'handoffs', rec);
			logEvent(proj, { type: 'handoff', action: 'withdraw', actor, id, record: rec });
			out.withdrawn.push(id);
		}
	}
	return out;
}

// The card a reply to a message goes on. Made at once when the user asks for a reply (so they see where the answer
// will land, and the session is told its id), or by the first pb reply to a message sent without that.
function quoteOf(msg) {
	const said = String(msg.question || '').trim();
	return said ? `You wrote: ${said.length > 600 ? `${said.slice(0, 600)}…` : said}` : 'You sent pictures.';
}

function makeReplyCard(proj, msg) {
	let id = `reply-to-${msg.id}`.slice(0, 100);
	for (let n = 2; proj.handoffs.has(id); n++) {
		id = `${`reply-to-${msg.id}`.slice(0, 100)}-${n}`;
	}
	const at = now();
	const card = {
		id, kind: 'reply', title: `Reply to H${msg.num}`, question: '',
		context: quoteOf(msg),
		visible: true, order: Date.now(), created: at, updated: at, version: 1, replyTo: msg.id, replyToNum: msg.num,
		...(msg.lane ? { lane: msg.lane } : {}), ...(msg.priority ? { priority: msg.priority } : {}),
	};
	card.num = proj.handoffNum = (proj.handoffNum || 0) + 1;
	proj.handoffs.set(id, card);
	saveRecord(proj, 'handoffs', card);
	logEvent(proj, { type: 'handoff', action: 'create', actor: 'board', id, record: card });
	const linked = { ...msg, reply: id, replyNum: card.num, updated: at, version: msg.version + 1 };
	proj.handoffs.set(msg.id, linked);
	saveRecord(proj, 'handoffs', linked);
	logEvent(proj, { type: 'handoff', action: 'update', actor: 'board', id: msg.id, record: linked });
	return card;
}

// A session answers a message from the user on its reply card: `holding` says an answer is coming and what may delay
// it; without it this is the answer, which also acknowledges the message. The id is the message's or the card's.
function replyHandoff(proj, rawId, body, actor) {
	const id = handoffKey(proj, rawId);
	const h = proj.handoffs.get(id);
	if (!h) {
		throw httpError(404, `no hand-off ${id}`);
	}
	if (h.kind !== 'message' && h.kind !== 'reply') {
		throw httpError(400, `${id} is a "${h.kind}" hand-off: pb reply answers a message from the user (its id, or its reply card's)`);
	}
	const text = String(body.text || '').trim();
	const media = Array.isArray(body.media) ? body.media.filter((m) => m && typeof m.url === 'string').slice(0, 20).map((m) => ({ url: m.url, kind: mediaKind(m), caption: String(m.caption || '').slice(0, 200) })) : [];
	if (!text && !media.length) {
		throw httpError(400, 'a reply needs text (or media)');
	}
	const msg = h.kind === 'message' ? h : proj.handoffs.get(h.replyTo);
	let card = h.kind === 'reply' ? h : h.reply ? proj.handoffs.get(h.reply) : null;
	if (!card) {
		card = makeReplyCard(proj, msg);
	}
	if (hasAnswer(card)) {
		throw httpError(409, `the user has already answered the reply on H${card.num}: read it in pb inbox, and ask anything new with pb ask`);
	}
	const at = now();
	const rec = { ...card, updated: at, version: card.version + 1 };
	if (body.holding) {
		if (card.repliedAt) {
			throw httpError(409, `H${card.num} already has its reply: a holding note comes before it`);
		}
		rec.holding = { text, at };
	} else {
		rec.question = text;
		rec.repliedAt = at;
		rec.choices = [{ label: 'Got it', detail: '' }];
		if (media.length) {
			rec.media = media;
		}
	}
	proj.handoffs.set(card.id, rec);
	saveRecord(proj, 'handoffs', rec);
	logEvent(proj, { type: 'handoff', action: 'update', actor, id: card.id, record: rec });
	const latest = msg ? proj.handoffs.get(msg.id) : null;
	if (!body.holding && latest && handoffState(latest) !== 'acted') {
		ackHandoff(proj, latest.id, { note: `replied on H${rec.num}` });
	}
	return { ...rec, state: handoffState(rec) };
}

// What the user has said that no session has acknowledged yet. High priority first, then oldest first.
function inboxOf(proj) {
	const out = [];
	for (const h of proj.handoffs.values()) {
		// A half-answered set waits for the rest, unless Claude had acted on it before: then the change is news.
		if (h.userUpdatedAt && (!h.ackedAt || h.userUpdatedAt > h.ackedAt) && (isComplete(h) || h.ackedAt || !hasAnswer(h) || h.kind === 'message' || h.kind === 'info')) {
			out.push(h);
		}
	}
	const high = (h) => (h.priority === 'high' ? 0 : 1);
	return out.sort((a, b) => high(a) - high(b) || (a.userUpdatedAt < b.userUpdatedAt ? -1 : 1));
}

function handoffState(h) {
	// Withdrawn by Claude (it no longer applies) before the user answered: finished, though it never had an answer.
	if (h.withdrawnAt && !h.userUpdatedAt) {
		return 'acted';
	}
	if (h.kind === 'message') {
		return h.ackedAt && h.ackedAt >= (h.userUpdatedAt || '') ? 'acted' : 'answered';
	}
	if (h.kind === 'info') {
		return h.ackedAt ? 'acted' : 'pending';
	}
	// A reply card waits on a session until it has the reply; from then on it is a question like any other.
	if (h.kind === 'reply' && !h.repliedAt) {
		return 'answered';
	}
	if (!h.userUpdatedAt || !isComplete(h)) {
		return 'pending';
	}
	if (h.ackedAt && h.ackedAt >= h.userUpdatedAt) {
		return 'acted';
	}
	return 'answered';
}

// ---------------------------------------------------------------------------------------------------------------
// Dependencies: any project or app, registered or not, checks the state of tasks on other projects. A check that
// says who is asking (`from`) is remembered, so the project that owns the task sees who is waiting on it.

const WATCHERS_FILE = path.join(DATA, 'watchers.json');
const WATCH_TTL_MS = 30 * 86400 * 1000; // a watcher that has not checked for this long no longer shows
const WATCH_SAVE_MS = 10 * 60 * 1000; // lastCheck alone is written at most this often
const FROM_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/;
let watchers = fs.existsSync(WATCHERS_FILE) ? readJson(WATCHERS_FILE) : {}; // slug -> selector -> from -> {why, until, first, lastCheck}
let watchersSaved = 0;

// "<project>/<task id>", "<project>/tag:<tag>" or "<project>/*" ("#" works in place of "/").
function parseRef(ref) {
	const s = String(ref || '').trim();
	const m = /^([a-z0-9][a-z0-9-]{0,62})[/#](.+)$/.exec(s);
	if (!m) {
		throw httpError(400, `bad ref "${s}": use <project>/<task id>, <project>/tag:<tag> or <project>/*`);
	}
	return { slug: m[1], selector: m[2] };
}

function selectTasks(proj, selector) {
	if (selector === '*') {
		return [...proj.tasks.values()];
	}
	if (selector.startsWith('tag:')) {
		const tag = selector.slice(4);
		return [...proj.tasks.values()].filter((t) => (t.tags || []).includes(tag));
	}
	const t = proj.tasks.get(selector);
	return t ? [t] : [];
}

// until: "done" (completed, not dropped), "closed" (in Complete either way), "active" (started or finished), or a
// state word such as "ready-for-integration" (that state, or completed).
function taskMeets(t, until) {
	const resolution = resolutionOf(t);
	if (until === 'done') {
		return resolution === 'completed';
	}
	if (until === 'closed') {
		return t.status === 'done';
	}
	if (until === 'active') {
		return t.status !== 'todo';
	}
	return resolution === 'completed' || firstWord(t.state) === until;
}

function noteWatcher(slug, selector, from, dep, at) {
	const bySelector = (watchers[slug] ||= {});
	const byFrom = (bySelector[selector] ||= {});
	const prev = byFrom[from];
	const why = dep.why || (prev && prev.why) || '';
	byFrom[from] = { why, until: dep.until, first: prev ? prev.first : at, lastCheck: at };
	return !prev || prev.why !== why || prev.until !== dep.until;
}

function saveWatchers(changedSlugs) {
	writeJson(WATCHERS_FILE, watchers);
	watchersSaved = Date.now();
	for (const slug of changedSlugs) {
		broadcast(slug, { type: 'watchers', record: neededByMap(slug) });
	}
}

function checkDeps(list, from) {
	if (from && !FROM_RE.test(from)) {
		throw httpError(400, 'from: letters, digits, space . _ -, up to 64 characters');
	}
	const at = now();
	const changed = new Set();
	const deps = list.map((d) => {
		const dep = typeof d === 'string' ? { ref: d } : { ...d };
		const out = { ref: String(dep.ref || '').trim(), until: String(dep.until || 'done').trim().toLowerCase(), why: dep.why ? String(dep.why) : '', met: false, dropped: false, tasks: [] };
		let ref;
		try {
			ref = parseRef(out.ref);
		} catch (e) {
			return { ...out, error: e.message };
		}
		const proj = projects.get(ref.slug);
		if (!proj) {
			return { ...out, error: `no project "${ref.slug}"` };
		}
		if (from && noteWatcher(ref.slug, ref.selector, from, out, at)) {
			changed.add(ref.slug);
		}
		out.tasks = selectTasks(proj, ref.selector)
			.sort((x, y) => String(x.id).localeCompare(String(y.id), undefined, { numeric: true }))
			.map((t) => ({ id: t.id, title: t.title, state: t.state, status: t.status, resolution: resolutionOf(t), met: taskMeets(t, out.until),
				owner: t.owner || '', branch: t.branch || '', results: t.results || '', updated: t.updated, version: t.version }));
		out.met = out.tasks.length > 0 && out.tasks.every((t) => t.met);
		out.dropped = out.tasks.some((t) => t.resolution === 'dropped');
		if (!out.tasks.length) {
			if (ref.selector === '*' || ref.selector.startsWith('tag:')) {
				out.note = `no tasks on ${ref.slug} match ${ref.selector} yet`;
			} else {
				out.error = `no task ${ref.selector} on ${ref.slug}`;
			}
		}
		return out;
	});
	if (changed.size || (from && Date.now() - watchersSaved > WATCH_SAVE_MS)) {
		saveWatchers(changed);
	}
	return { checked: at, from: from || null, met: deps.every((d) => d.met), deps };
}

// Per task id of one project: who is waiting on it ({from, ref, why, until, first, lastCheck}). Watchers of a whole
// project ("*") are left out: they are not waiting on any one task.
function neededByMap(slug) {
	const out = {};
	const proj = projects.get(slug);
	if (!proj) {
		return out;
	}
	const cutoff = Date.now() - WATCH_TTL_MS;
	for (const [selector, byFrom] of Object.entries(watchers[slug] || {})) {
		if (selector === '*') {
			continue;
		}
		const list = Object.entries(byFrom).filter(([, w]) => Date.parse(w.lastCheck) >= cutoff).map(([from, w]) => ({ from, ref: `${slug}/${selector}`, ...w }));
		if (!list.length) {
			continue;
		}
		for (const t of selectTasks(proj, selector)) {
			(out[t.id] ||= []).push(...list);
		}
	}
	return out;
}

function forgetWatcher(refs, from) {
	let removed = 0;
	const changed = new Set();
	for (const r of refs) {
		const { slug, selector } = parseRef(r);
		const byFrom = watchers[slug] && watchers[slug][selector];
		if (byFrom && byFrom[from]) {
			delete byFrom[from];
			removed += 1;
			changed.add(slug);
			if (!Object.keys(byFrom).length) {
				delete watchers[slug][selector];
			}
		}
	}
	if (removed) {
		saveWatchers(changed);
	}
	return { removed };
}

function refsFromQuery(url) {
	return url.searchParams.getAll('ref').flatMap((r) => r.split(',')).map((r) => r.trim()).filter(Boolean);
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP plumbing

function httpError(status, message) {
	const e = new Error(message);
	e.status = status;
	return e;
}

// Big boards send megabytes of JSON, so: gzip it when the client takes gzip, and give a successful GET an ETag, so a
// reload of an unchanged list costs a 304. "private, no-cache" keeps it out of shared caches and checked every time.
const GZIP_MIN = 2048;

function send(res, status, body, headers = {}) {
	const isText = typeof body === 'string';
	let buf = Buffer.from(isText ? body : JSON.stringify(body, null, '\t'));
	const req = res.req;
	const out = {
		'Content-Type': isText ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
		...headers,
	};
	if (req && req.method === 'GET' && status === 200 && !headers['Cache-Control']) {
		const etag = `"${crypto.createHash('sha1').update(buf).digest('base64url')}"`;
		out['Cache-Control'] = 'private, no-cache';
		out.ETag = etag;
		if (req.headers['if-none-match'] === etag) {
			res.writeHead(304, { 'Cache-Control': out['Cache-Control'], ETag: etag });
			res.end();
			return;
		}
	}
	if (req && buf.length >= GZIP_MIN && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
		buf = zlib.gzipSync(buf, { level: 6 });
		out['Content-Encoding'] = 'gzip';
		out.Vary = 'Accept-Encoding';
	}
	out['Content-Length'] = buf.length;
	res.writeHead(status, out);
	res.end(buf);
}

function readBody(req, { raw = false, limit = MAX_BODY } = {}) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let size = 0;
		req.on('data', (c) => {
			size += c.length;
			if (size > limit) {
				reject(httpError(413, 'body too large'));
				req.destroy();
				return;
			}
			chunks.push(c);
		});
		req.on('end', () => {
			const buf = Buffer.concat(chunks);
			if (raw) {
				resolve(buf);
				return;
			}
			req.pbBytes = buf.length;
			if (buf.length === 0) {
				resolve({});
				return;
			}
			try {
				resolve(JSON.parse(buf.toString('utf8')));
			} catch (e) {
				reject(httpError(400, `invalid JSON: ${e.message}`));
			}
		});
		req.on('error', reject);
	});
}

const MIME = {
	'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
	'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
	'.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/mp4', '.ogv': 'video/ogg',
	'.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8',
	'.md': 'text/markdown; charset=utf-8', '.ico': 'image/x-icon', '.wasm': 'application/wasm',
};

// A page, with the sub-path it was reached on put into its asset links and given to its scripts as window.PB_BASE.
function servePage(req, res, file) {
	const base = req.pbBase;
	const html = fs.readFileSync(file, 'utf8')
		.replace('<head>', `<head>\n<script>window.PB_BASE = ${JSON.stringify(base)};</script>`)
		.replace(/(href|src)="\//g, `$1="${base}/`);
	res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
	res.end(html);
}

// The most one open-ended Range request ("from here to the end", how players ask for a video) gets. The player asks for
// the next piece when it needs it; without a limit, a proxy can go on fetching the rest of a video nobody is watching.
const RANGE_MAX = 2 * 1024 * 1024;

function serveFile(res, file, req, { cache = 'no-cache' } = {}) {
	const stat = fs.statSync(file, { throwIfNoEntry: false });
	if (!stat || !stat.isFile()) {
		send(res, 404, { error: 'not found' });
		return;
	}
	const size = stat.size;
	const etag = `"${size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
	const headers = { 'Cache-Control': cache, ETag: etag };
	const asked = (req && req.headers) || {};
	// A proxy that compresses the answer marks the tag weak (W/), and the browser sends it back like that.
	if (String(asked['if-none-match'] || '').split(',').some((t) => t.trim().replace(/^W\//, '') === etag)) {
		res.writeHead(304, headers);
		res.end();
		return;
	}
	headers['Content-Type'] = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
	headers['Accept-Ranges'] = 'bytes';
	// Closes the file when the browser goes away halfway, which pipe() would leave open.
	const stream = (opts) => pipeline(fs.createReadStream(file, opts), res, () => {});
	// Browsers seek in audio and video with Range requests; without an answer the scrub bar of an MP3 does nothing.
	// If-Range: the rest of a copy the browser already has part of, so only good while the file is the same.
	const range = (!asked['if-range'] || asked['if-range'] === etag) && /^bytes=(\d*)-(\d*)$/.exec(asked.range || '');
	if (range && (range[1] || range[2])) {
		const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
		const wanted = range[1] ? (range[2] ? Number(range[2]) : start + RANGE_MAX - 1) : size - 1;
		const end = Math.min(size - 1, wanted);
		if (start > end || start >= size) {
			res.writeHead(416, { 'Content-Range': `bytes */${size}` });
			res.end();
			return;
		}
		res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
		stream({ start, end });
		return;
	}
	res.writeHead(200, { ...headers, 'Content-Length': size });
	stream();
}

// The titles of the tasks the usage reports name, for the page.
function usageTitles() {
	const out = {};
	for (const m of usage.list()) {
		for (const t of m.tasks || []) {
			const proj = projects.get(t.project);
			const task = proj && proj.tasks.get(t.task);
			if (task) {
				out[`${t.project}/${t.task}`] = task.title;
			}
		}
	}
	return out;
}

function getProject(slug) {
	const p = projects.get(slug);
	if (!p) {
		throw httpError(404, `no project "${slug}" (register it: POST /api/projects)`);
	}
	return p;
}

function projectSummary(p) {
	const counts = { todo: 0, active: 0, waitingTasks: 0, done: 0, inbox: inboxOf(p).length, waiting: 0, docs: p.docs.size, reports: reports.newCount(p) };
	counts.archived = 0;
	for (const t of p.tasks.values()) {
		// `waiting` already counts hand-offs waiting on the user, so tasks in the Waiting column go under their own name.
		const key = t.status === 'waiting' ? 'waitingTasks' : t.status;
		counts[key] = (counts[key] || 0) + 1;
		counts.archived += isArchived(t) ? 1 : 0;
	}
	for (const h of p.handoffs.values()) {
		if (h.visible !== false && handoffState(h) === 'pending' && h.kind !== 'info') {
			counts.waiting += 1;
		}
	}
	return { ...p.meta, counts, ...automations.summaryExtra(p) };
}

// The address the request came in on, so printed links work directly and through a TLS proxy (which sends
// X-Forwarded-Proto: https).
function baseUrl(req) {
	const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim() === 'https' ? 'https' : 'http';
	const host = String(req.headers['x-forwarded-host'] || req.headers.host || `${HOST}:${PORT}`).split(',')[0].trim();
	return `${proto}://${host}${req.pbBase || ''}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Docs routes ({p}/docs/...)

function sendRaw(res, rec) {
	const headers = { 'Content-Type': RAW_TYPES[rec.format] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
	if (rec.format === 'html' || rec.format === 'svg') {
		headers['Content-Security-Policy'] = SANDBOX_CSP;
	}
	res.writeHead(200, headers);
	res.end(rec.content);
}

async function docsRoute(req, res, url, method, actor, who, proj, id, c) {
	if (!id && method === 'GET') {
		return send(res, 200, docs.list(proj, { tag: url.searchParams.get('tag'), q: url.searchParams.get('q'), unseen: url.searchParams.get('unseen') === '1' }));
	}
	if (!id && method === 'POST') {
		return send(res, 201, docs.upsert(proj, await readBody(req), actor, { update: false }));
	}
	if (id && !c) {
		if (method === 'GET') {
			// ?section=<heading> answers with just that section, ?toc=1 with the headings and their sizes (markdown docs)
			return send(res, 200, docs.slice(docs.atVersion(proj, id, url.searchParams.get('version')), { section: url.searchParams.get('section'), toc: url.searchParams.get('toc') === '1' }));
		}
		if (method === 'PUT' || method === 'PATCH') {
			return send(res, 200, docs.upsert(proj, { ...(await readBody(req)), id }, actor, { create: method === 'PUT' }));
		}
		if (method === 'DELETE') {
			return send(res, 200, docs.remove(proj, id, actor));
		}
	}
	if (id && c === 'raw' && method === 'GET') {
		return sendRaw(res, docs.slice(docs.atVersion(proj, id, url.searchParams.get('version')), { section: url.searchParams.get('section') }));
	}
	if (id && c === 'history' && method === 'GET') {
		return send(res, 200, docs.history(proj, id));
	}
	if (id && c === 'seen' && method === 'POST') {
		return send(res, 200, docs.markSeen(proj, id));
	}
	if (id && c === 'share') {
		needUser(who);
		if (method === 'POST') {
			return send(res, 200, { url: `${baseUrl(req)}/s/${docs.share(proj, id, actor)}` });
		}
		if (method === 'DELETE') {
			return send(res, 200, docs.unshare(proj, id, actor));
		}
	}
	throw httpError(404, `no route ${method} ${url.pathname}`);
}

// ---------------------------------------------------------------------------------------------------------------
// Procedures routes (/api/procedures/... global, {p}/procedures/... the merged view of a project). pid is the procedure,
// sub what of it (history, files, notes, verify, brief), sid a file name or a finding.

async function proceduresRoute(req, res, url, method, actor, who, pslug, pid, sub, sid) {
	const q = url.searchParams;
	const by = String(req.headers['x-pb-session'] || '').slice(0, 60) || actor;
	if (!pid) {
		if (method === 'GET') {
			return send(res, 200, procs.list(pslug, { tag: q.get('tag'), match: q.get('match'), review: q.get('review') }));
		}
		if (method === 'POST') {
			return send(res, 201, procs.upsert(pslug, await readBody(req), actor, { update: false, by }));
		}
	}
	if (pid === 'suggest' && method === 'GET') {
		return send(res, 200, procs.suggest(pslug, q.get('text') || ''));
	}
	if (pid === 'brief' && method === 'GET') {
		const ids = (q.get('ids') || '').split(',').map((x) => x.trim()).filter(Boolean);
		if (!ids.length) {
			throw httpError(400, 'give ?ids=a,b');
		}
		return sendRaw(res, { format: 'markdown', content: ids.map((x) => procs.briefOf(pslug, x)).join('\n\n') });
	}
	if (pid && !sub) {
		if (method === 'GET') {
			if (q.get('format') === 'markdown') {
				return sendRaw(res, { format: 'markdown', content: procs.markdown(pslug, pid) });
			}
			return send(res, 200, procs.get(pslug, pid, { raw: q.get('raw') === '1' }));
		}
		if (method === 'PUT' || method === 'PATCH') {
			return send(res, 200, procs.upsert(pslug, { ...(await readBody(req)), id: pid }, actor, { create: method === 'PUT', by }));
		}
		if (method === 'DELETE') {
			userOnly(actor);
			return send(res, 200, procs.remove(pslug, pid, actor));
		}
	}
	if (pid && sub === 'brief' && method === 'GET') {
		return sendRaw(res, { format: 'markdown', content: procs.briefOf(pslug, pid) });
	}
	if (pid && sub === 'history' && method === 'GET') {
		return send(res, 200, procs.history(pslug, pid));
	}
	if (pid && sub === 'review' && method === 'POST') {
		userOnly(actor);
		return send(res, 200, procs.review(pslug, pid, await readBody(req), actor));
	}
	if (pid && sub === 'verify' && method === 'POST') {
		return send(res, 200, procs.verify(pslug, pid, await readBody(req), actor, by));
	}
	if (pid && sub === 'notes') {
		if (method === 'POST') {
			return send(res, 201, procs.addNote(pslug, pid, await readBody(req), actor, by));
		}
		if (method === 'PATCH' && sid) {
			userOnly(actor);
			return send(res, 200, procs.answerNote(pslug, pid, sid, await readBody(req), actor));
		}
	}
	if (pid && sub === 'files') {
		if (!sid && method === 'GET') {
			return send(res, 200, { files: procs.listFiles(pslug, pid) });
		}
		if (sid && method === 'PUT') {
			return send(res, 200, procs.putFile(pslug, pid, sid, (await readBody(req)).content, actor));
		}
		if (sid && method === 'DELETE') {
			return send(res, 200, procs.removeFile(pslug, pid, sid, actor));
		}
	}
	throw httpError(404, `no route ${method} ${url.pathname}`);
}

// ---------------------------------------------------------------------------------------------------------------
// Auth routes (/api/auth/...) and what needs no login

// Reachable without signing in, whatever the mode: the health check, signing in itself, getting pb, and the
// instruction pages (they hold no task data).
function isPublic(parts) {
	if (parts[0] === 'api') {
		return ['health', 'auth', 'pb', 'shared', 'ingest'].includes(parts[1]);
	}
	// "s": a doc's share link (the token is the permission); doc.html and render.js are the page that shows it.
	return ['login', 'login.js', 'style.css', 'themes.css', 'themes.js', 'pb', 'install', 'install.ps1', 'install-rhel', 'upgrade', 'enrol', 'enroll', 'onboard', 'deps', 'whatsnew', 's', 'doc.html', 'doc.js', 'render.js'].includes(parts[0]);
}

// Answers and messages are the user's words; an app token must not be able to put them in Claude's inbox.
function userOnly(actor) {
	if (actor !== 'user') {
		throw httpError(403, 'only the user answers hand-offs and sends messages (from the board page, signed in)');
	}
}

function needSession(who) {
	if (!who || who.kind !== 'session') {
		throw httpError(401, 'sign in on the board page first');
	}
}

// Making a doc public is the user's call, so it wants a signed-in browser - except with logins off, where nobody can
// hold a session and the board is open to whoever can reach it anyway. Without this, sharing was impossible there.
function needUser(who) {
	if (auth.mode() !== 'off') {
		needSession(who);
	}
}

// A signed-in browser or an app token (pb), but never an anonymous caller: ingest keys are made by both.
function needAccount(who) {
	if (auth.mode() !== 'off' && !who) {
		throw httpError(401, 'sign in on the board page, or run `pb login`, first');
	}
}

// A token made with scopes (lib/auth.js) is for a process: a git hook, CI, a cron script. It may read (GET), and write
// one kind of thing (tasks, handoffs, docs) in the projects it is limited to; everything else (project settings, rules,
// ingest keys, messages, making tokens) is refused with a message that says which scope was missing. Tokens without
// scopes (pb login, and all made before scopes) skip this entirely.
function scopeGate(who, method, parts) {
	if (!who || who.kind !== 'token' || !who.scopes) {
		return;
	}
	const [top, a, slug, b] = parts;
	const read = method === 'GET' || method === 'HEAD';
	const mine = `this token ("${who.name}") only has the scopes ${who.scopes.join(', ')}${who.onlyProject ? ` and only for project ${who.onlyProject}` : ''}`;
	const refuse = (needs) => httpError(403, `${mine}; ${method} /${parts.join('/')} needs ${needs}. Ask the user for a token with that scope (pb token new --scope ...)`);
	const inProject = (s) => {
		if (who.onlyProject && s !== who.onlyProject) {
			throw httpError(403, `${mine}; ${s} is another project`);
		}
	};
	if (top === 'media') {
		inProject(parts[1]);
		return;
	}
	if (top !== 'api') {
		return;
	}
	// Public or answered by their own checks (the auth routes want a session or a full token anyway).
	if (['health', 'pb', 'shared', 'ingest', 'auth', 'status-of'].includes(a)) {
		return;
	}
	if (a !== 'projects') {
		if (read && who.scopes.includes('read')) {
			return;
		}
		throw refuse(read ? 'the "read" scope' : 'a full token (made by pb login)');
	}
	if (!slug) {
		if (read && who.scopes.includes('read')) {
			return;
		}
		throw refuse(read ? 'the "read" scope' : 'a full token (made by pb login)');
	}
	inProject(slug);
	const area = ['tasks', 'handoffs', 'docs'].includes(b) ? b : '';
	if (read) {
		if (!who.scopes.includes('read') && !(area && who.scopes.includes(area))) {
			throw refuse(`the "read" scope${area ? ` or "${area}"` : ''}`);
		}
		return;
	}
	if (area) {
		if (!who.scopes.includes(area)) {
			throw refuse(`the "${area}" scope`);
		}
		return;
	}
	// Pictures for a hand-off, task or doc go up first as media: any write scope will do.
	if (b === 'media' && who.scopes.some((x) => x !== 'read')) {
		return;
	}
	throw refuse('a full token (made by pb login) or the user signed in');
}

// What goes in a log entry's "by": session for a plain token, "session (ci)" for a limited one (both said "claude"
// before 1.24.0, and old entries still do), so a log says which
// process wrote it. Other code only ever asks whether it is "user", so a longer name changes nothing there.
function tokenActor(who) {
	const name = String(who.name || '').replace(/[\u0000-\u001f()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
	return name ? `session (${name})` : 'session';
}

// Making and revoking limited tokens: a signed-in browser, or a full token (pb login). Never a limited token, which would
// let a process widen itself. With logins off nobody can hold either, and the routes refuse anyway.
function needFull(who) {
	if (!who) {
		throw httpError(401, 'sign in on the board page, or run `pb login`, first');
	}
	if (who.kind === 'token' && who.scopes) {
		throw httpError(403, 'this token has limited scopes and cannot manage tokens');
	}
}

async function authRoute(req, res, url, method, who, [sub, arg, act]) {
	if (sub === 'me' && method === 'GET') {
		return send(res, 200, { mode: auth.mode(), passwordSet: auth.passwordSet(), pinned: !!process.env.PB_AUTH, signedIn: !!who,
			kind: who ? who.kind : null, id: who ? who.id : null, name: who ? who.name : null, scopes: who ? who.scopes || null : null, onlyProject: who ? who.onlyProject || '' : '', server: VERSION,
			setPassword: `node ${CLIENT_ROOT}/bin/pb-admin set-password` });
	}
	if (sub === 'login' && method === 'POST') {
		const body = await readBody(req);
		const cookie = await auth.login(req, String(body.password || ''));
		return send(res, 200, { ok: true }, { 'Set-Cookie': cookie });
	}
	if (sub === 'logout' && method === 'POST') {
		return send(res, 200, { ok: true }, { 'Set-Cookie': auth.logout(req, who) });
	}
	if (sub === 'device' && !arg && method === 'POST') {
		const body = await readBody(req);
		return send(res, 200, auth.startDevice(req, body, baseUrl(req)));
	}
	if (sub === 'device' && arg && !act && method === 'GET') {
		needSession(who);
		return send(res, 200, auth.describeDevice(arg));
	}
	if (sub === 'device' && arg && (act === 'approve' || act === 'deny') && method === 'POST') {
		needSession(who);
		return send(res, 200, auth.decideDevice(arg, act === 'approve'));
	}
	if (sub === 'token' && method === 'POST') {
		const body = await readBody(req);
		return send(res, 200, auth.pollDevice(body.device_code));
	}
	if (sub === 'tokens' && !arg && method === 'GET') {
		needFull(who);
		return send(res, 200, auth.listCredentials(who));
	}
	if (sub === 'tokens' && !arg && method === 'POST') {
		needFull(who);
		auth.requireOn();
		const body = await readBody(req);
		const scopes = [].concat(body.scopes || []).flatMap((x) => String(x).split(',')).map((x) => x.trim().toLowerCase()).filter(Boolean);
		// A full token (pb login) may hand out narrower ones, for a hook or CI, but never a full one: that is the user's.
		if (who.kind !== 'session' && (!scopes.length || scopes.includes('full'))) {
			throw httpError(403, 'only a signed-in browser can make a token without scopes; give scopes (read, tasks, handoffs, docs)');
		}
		if (body.project !== undefined && body.project !== '' && !SLUG_RE.test(String(body.project))) {
			throw httpError(400, 'project: a project slug');
		}
		return send(res, 201, auth.newToken({ name: body.name || 'token made on the page', client: 'manual', via: who.kind === 'session' ? 'page' : 'pb', ip: auth.clientIp(req),
			scopes, onlyProject: body.project ? String(body.project) : '' }));
	}
	if (sub === 'tokens' && arg === 'self' && method === 'DELETE') {
		if (!who || who.kind !== 'token') {
			throw httpError(401, 'send the token to revoke in Authorization: Bearer');
		}
		return send(res, 200, auth.revoke(who.id));
	}
	if (sub === 'tokens' && arg && method === 'DELETE') {
		needFull(who);
		return send(res, 200, auth.revoke(arg, { onlyLimited: who.kind !== 'session' }));
	}
	if (sub === 'settings' && method === 'PATCH') {
		needSession(who);
		const body = await readBody(req);
		return send(res, 200, { mode: auth.setMode(String(body.mode || ''), (data) => writeJson(auth.adminFile, data)) });
	}
	throw httpError(404, `no route ${method} ${url.pathname}`);
}

// ---------------------------------------------------------------------------------------------------------------
// Routes

function cleanBasePath(p) {
	const c = `/${String(p || '').split('/').filter(Boolean).join('/')}`;
	return c !== '/' && /^(\/[\w.~-]+)+$/.test(c) && !/\/\.\.?(\/|$)/.test(c) ? c : '';
}

function under(pathname, base) {
	return pathname === base || pathname.startsWith(`${base}/`);
}

// Which sub-path a request is on, and its path without it. A proxy that strips the sub-path says which with
// X-Forwarded-Prefix, believed only from loopback like the other forwarded headers; otherwise the path shows it.
function locate(req, url) {
	const sock = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
	const told = sock === '127.0.0.1' || sock === '::1' ? cleanBasePath(req.headers['x-forwarded-prefix']) : '';
	const base = told || (BASE_PATH && under(url.pathname, BASE_PATH) ? BASE_PATH : '');
	req.pbBase = base;
	if (base && under(url.pathname, base)) {
		url.pathname = url.pathname.slice(base.length) || '/';
	}
}

async function route(req, res) {
	const url = new URL(req.url, 'http://x');
	locate(req, url);
	const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
	const method = req.method;
	const who = auth.authenticate(req);
	const authMode = auth.mode();
	// An ingest key is write-only: it is never a way into the rest of the board, whatever the login mode is.
	if (/^Bearer\s+pbk_/.test(String(req.headers.authorization || '')) && !(parts[0] === 'api' && parts[1] === 'ingest')) {
		throw httpError(403, 'an ingest key can only POST /api/ingest');
	}
	const info = cliInfo();
	if (info) {
		res.setHeader('X-PB-CLI-Version', info.version);
	}
	// A browser carries its session cookie to any request, including ones another site makes it send; the page marks
	// its own with X-PB-Actor, which a cross-site form cannot set.
	if (!['GET', 'HEAD'].includes(method) && req.headers.cookie && !req.headers.authorization && !req.headers['x-pb-actor']) {
		throw httpError(403, 'a browser request that changes something must come from the board page (X-PB-Actor header)');
	}
	if (authMode === 'required' && !who && !isPublic(parts)) {
		if (parts[0] === 'api' || parts[0] === 'media' || method !== 'GET') {
			throw httpError(401, `login required: run \`pb login\` (pb ${info ? info.version : ''} or newer; install: curl -fsSL ${baseUrl(req)}/install | sh), or sign in at ${baseUrl(req)}/login`);
		}
		res.writeHead(302, { Location: `${req.pbBase}/login?next=${encodeURIComponent(req.pbBase + url.pathname + url.search)}`, 'Cache-Control': 'no-store' });
		res.end();
		return;
	}
	// Once logins are required, only a signed-in browser is the user; before that the page's header says so.
	// A limited token is never the user, whatever header it sends, and its name goes in the logs.
	const limited = !!(who && who.kind === 'token' && who.scopes);
	const actor = limited ? tokenActor(who) : authMode === 'required' ? (who && who.kind === 'session' ? 'user' : 'session') : req.headers['x-pb-actor'] === 'user' ? 'user' : 'session';
	scopeGate(who, method, parts);
	// Which session is calling (pb sends it): it holds leases, and any call from it renews them.
	const session = cleanSession(req.headers['x-pb-session']);
	locks.touch(session);

	if (parts[0] === 'api') {
		const [, a, slug, b, id, c, d] = parts;
		if (a === 'health' && method === 'GET') {
			return send(res, 200, { ok: true, app: 'project-boards', version: VERSION, port: PORT, projects: projects.size, pid: process.pid, auth: authMode, cli: info ? info.version : null });
		}
		if (a === 'auth') {
			return authRoute(req, res, url, method, who, parts.slice(2));
		}
		// A signed-in browser only: never an app token, and never with logins off, when nobody is signed in.
		if (a === 'update' && !slug) {
			userOnly(actor);
			needSession(who);
			if (method === 'GET') {
				return send(res, 200, await updater.check(url.searchParams.get('force') === '1'));
			}
			if (method === 'POST') {
				const body = await readBody(req);
				return send(res, 202, await updater.start(String(body.version || '')));
			}
		}
		if (a === 'status-of' && method === 'POST') {
			const body = await readBody(req);
			return send(res, 200, { statuses: (Array.isArray(body.states) ? body.states : []).map((s) => deriveStatus(s)) });
		}
		if (a === 'shared' && slug && !b && method === 'GET') {
			return send(res, 200, docs.shared(slug, projects));
		}
		// Reports from a build out in the world (lib/reports.js). The only thing an ingest key can do: it names one
		// project, it can only add to it, and it is told nothing back but whether the report was taken.
		if (a === 'ingest' && !slug) {
			const key = reports.keyFrom(req.headers.authorization);
			if (!key) {
				throw httpError(401, 'an ingest key is needed (Authorization: Bearer pbk_...)');
			}
			if (method === 'GET') {
				return send(res, 200, { ok: true }); // a build checking its key works; it learns nothing else
			}
			if (method === 'POST') {
				const proj = projects.get(key.slug);
				if (!proj) {
					throw httpError(404, 'this key has no project any more');
				}
				if (proj.meta.archived) {
					throw httpError(409, 'this project is archived and takes no reports');
				}
				const body = await readBody(req, { limit: reports.MAX_BYTES });
				if (!body || typeof body !== 'object' || Array.isArray(body)) {
					throw httpError(400, 'send a JSON object: {title, kind, summary, app, version, platform, contact, text, data}');
				}
				return send(res, 201, reports.ingest(proj, key, body, auth.clientIp(req), req.pbBytes || 0));
			}
			throw httpError(404, `no route ${method} ${url.pathname}`);
		}
		if (a === 'pb' && !slug && method === 'GET') {
			const cli = cliFor(req);
			if (!cli) {
				throw httpError(404, 'bin/pb is missing on the server');
			}
			return send(res, 200, { version: cli.version, sha256: cli.sha256, size: cli.size, url: `${baseUrl(req)}/pb`, install: `curl -fsSL ${baseUrl(req)}/install | sh`, installWindows: `irm ${baseUrl(req)}/install.ps1 | iex` });
		}
		if (a === 'research' || a === 'locks') {
			const body = ['POST', 'PUT', 'PATCH'].includes(method) ? await readBody(req, { limit: 2 * 1024 * 1024 }) : {};
			const r = (a === 'research' ? research : locks).route(method, parts.slice(2), url.searchParams, body, { actor, session, userOnly });
			return send(res, r.status || 200, r.data);
		}
		if (a === 'resources') {
			const by = actor === 'user' ? 'the user' : [actor, session].filter(Boolean).join(' ');
			return resources.route(req, res, method, parts.slice(2), url.searchParams, { actor, by, userOnly, readBody, serveFile, send });
		}
		if (a === 'usage' && !slug) {
			if (method === 'GET') {
				return send(res, 200, { machines: usage.list(), titles: usageTitles() });
			}
			if (method === 'POST') {
				return send(res, 200, usage.put(await readBody(req, { limit: 4 * 1024 * 1024 })));
			}
		}
		if (a === 'rules' && !slug) {
			if (method === 'GET') {
				return send(res, 200, globalRules);
			}
			if (method === 'PUT') {
				const body = await readBody(req);
				const list = Array.isArray(body) ? body : body.rules;
				if (!Array.isArray(list)) {
					throw httpError(400, 'send {rules: ["text", ...]}');
				}
				const texts = list.map((r) => String(typeof r === 'string' ? r : r.text || '').trim()).filter(Boolean);
				globalRules = { rules: texts.map((text, i) => ({ id: i + 1, text })), updated: now(), version: (globalRules.version || 0) + 1, by: actor };
				writeJson(RULES_FILE, globalRules);
				for (const p of projects.values()) {
					broadcast(p.meta.slug, { type: 'rules', record: globalRules });
				}
				return send(res, 200, globalRules);
			}
		}
		if (a === 'procedures') {
			return proceduresRoute(req, res, url, method, actor, who, null, slug, b, id);
		}
		if (a === 'format-requests' && !slug) {
			const sys = systemProject();
			if (method === 'GET') {
				return send(res, 200, [...sys.tasks.values()].filter((t) => (t.tags || []).includes('format-request')));
			}
			if (method === 'POST') {
				const body = await readBody(req);
				if (!body.name || !body.description) {
					throw httpError(400, 'name and description required (project, sample optional but wanted)');
				}
				const from = String(body.project || 'unknown project');
				const sample = body.sample ? `\n\n## Sample\n\n\`\`\`\n${String(body.sample).slice(0, 20000)}\n\`\`\`\n` : '';
				const t = upsertTask(sys, {
					title: `Import format "${String(body.name)}" for ${from}`,
					state: 'open',
					source: `format request from ${from}`,
					tags: ['format-request'],
					body: `Requested by a Claude session for project \`${from}\` on ${now()}.\n\n## What is needed\n\n${String(body.description)}${sample}`,
				}, actor);
				upsertHandoff(sys, { kind: 'info', title: `New import format requested: ${body.name}`, question: `${from} asked for a native importer for "${body.name}". It is task #${t.id} on this project.`, source: from }, 'session');
				return send(res, 201, { task: t.id, project: SYSTEM_SLUG, url: `/#/${SYSTEM_SLUG}/tasks` });
			}
		}
		if (a === 'deps' && !slug) {
			if (method === 'GET') {
				const refs = refsFromQuery(url);
				if (!refs.length) {
					throw httpError(400, 'give one or more ?ref=<project>/<task id>|tag:<tag>|* (repeat ref, or separate with commas)');
				}
				const until = url.searchParams.get('until') || undefined;
				return send(res, 200, checkDeps(refs.map((ref) => ({ ref, until })), url.searchParams.get('from') || ''));
			}
			if (method === 'POST') {
				const body = await readBody(req);
				const list = Array.isArray(body) ? body : body.deps;
				if (!Array.isArray(list) || !list.length) {
					throw httpError(400, 'send {from?, deps: [{ref, until?, why?}, ...]} (or an array)');
				}
				return send(res, 200, checkDeps(list, Array.isArray(body) ? '' : String(body.from || '')));
			}
			if (method === 'DELETE') {
				const from = url.searchParams.get('from') || '';
				const refs = refsFromQuery(url);
				if (!from || !refs.length) {
					throw httpError(400, 'give ?from=<name>&ref=<ref> to stop being listed as waiting on it');
				}
				return send(res, 200, forgetWatcher(refs, from));
			}
		}
		if (a === 'projects' && !slug) {
			if (method === 'GET') {
				return send(res, 200, [...projects.values()].filter((p) => !who || !who.onlyProject || p.meta.slug === who.onlyProject).map(projectSummary).sort((x, y) => x.name.localeCompare(y.name)));
			}
			if (method === 'POST') {
				const body = await readBody(req);
				const s = String(body.slug || '');
				if (!SLUG_RE.test(s)) {
					throw httpError(400, 'slug: lower-case letters, digits and -, up to 63 characters');
				}
				if (projects.has(s)) {
					throw httpError(409, `project "${s}" exists`);
				}
				const meta = normalizeProject({ ...body, slug: s, maxSubagents: body.maxSubagents ?? 0 });
				const proj = { meta, tasks: new Map(), handoffs: new Map(), docs: new Map(), reports: new Map(), seq: 0 };
				projects.set(s, proj);
				saveProject(proj);
				logEvent(proj, { type: 'project', action: 'create', actor, record: meta });
				return send(res, 201, projectSummary(proj));
			}
		}
		if (a === 'projects' && slug) {
			const proj = getProject(slug);
			automations.touchSession(proj, session);
			if (b === 'archive' || b === 'unarchive') {
				if (method !== 'POST' || id) {
					throw httpError(404, `no route ${method} ${url.pathname}`);
				}
				return send(res, 200, setArchived(proj, b === 'archive', actor));
			}
			if (!b && method === 'DELETE') {
				userOnly(actor);
				const body = await readBody(req);
				if (body.confirm !== slug) {
					throw httpError(400, `send {confirm: "${slug}"} to delete this project`);
				}
				return send(res, 200, deleteProject(proj));
			}
			// Archived means read-only, so a session still working in it finds out rather than losing its writes. The
			// one exception is clearing out: ack and delete still work, or whatever landed on the board by
			// mistake (before it was archived, or from a folder that resolved to it) could never be removed. Anyone signed
			// in can already unarchive, delete and archive again, so holding these back would protect nothing.
			const clearing = (method === 'DELETE' || (method === 'POST' && b === 'handoffs' && c === 'ack'));
			if (proj.meta.archived && method !== 'GET' && !clearing) {
				throw httpError(409, `project "${slug}" is archived: restore it on the board first`);
			}
			if (!b) {
				if (method === 'GET') {
					return send(res, 200, projectSummary(proj));
				}
				if (method === 'PATCH') {
					const body = await readBody(req);
					// A form saved onto the wrong project once overwrote another project's settings: a body that says
					// which project it is for must name the one in the address.
					if (body.slug !== undefined && body.slug !== slug) {
						throw httpError(409, `these settings are for "${body.slug}", not "${slug}": nothing was saved`);
					}
					const m = { ...proj.meta };
					for (const k of ['name', 'path', 'description', 'banner', 'conventions']) {
						if (body[k] !== undefined) {
							m[k] = String(body[k]);
						}
					}
					if (body.paths !== undefined) {
						const paths = machines.merge(m.paths, body.paths);
						if (Object.keys(paths).length) {
							m.paths = paths;
						} else {
							delete m.paths;
						}
					}
					if (body.handover !== undefined) {
						const text = String((typeof body.handover === 'object' ? body.handover && body.handover.text : body.handover) || '').trim();
						if (text) {
							m.handover = { text, at: now(), by: actor };
						} else {
							delete m.handover;
						}
					}
					if (body.maxSubagents !== undefined) {
						m.maxSubagents = clampInt(body.maxSubagents, 0, 10, m.maxSubagents);
					}
					if (body.workerBudget !== undefined) {
						m.workerBudget = workerBudget(body.workerBudget, m.workerBudget);
					}
					if (body.lanes !== undefined) {
						m.lanes = (Array.isArray(body.lanes) ? body.lanes : []).map((l) => (typeof l === 'string' ? { id: slugify(l), name: l } : { id: slugify(l.id || l.name), name: String(l.name || l.id) }));
					}
					if (body.busy !== undefined) {
						m.busy = { ...m.busy };
						for (const [lane, text] of Object.entries(body.busy || {})) {
							if (text) {
								m.busy[lane] = automations.busyEntry(text, body.busyTtlMin, session, m.busy[lane]);
							} else {
								delete m.busy[lane];
							}
						}
					}
					if (body.procedures !== undefined) {
						// The procedures this project pins: pb start lists them first.
						const pins = [...new Set((Array.isArray(body.procedures) ? body.procedures : String(body.procedures).split(',')).map((x) => String(x).trim()).filter(Boolean))];
						if (pins.length) {
							m.procedures = pins;
						} else {
							delete m.procedures;
						}
					}
					if (body.webhooks !== undefined) {
						const urls = automations.normalizeWebhooks(body.webhooks || []);
						if (urls.length) {
							m.webhooks = urls;
						} else {
							delete m.webhooks;
						}
					}
					m.updated = now();
					m.version += 1;
					proj.meta = m;
					saveProject(proj);
					logEvent(proj, { type: 'project', action: 'update', actor, record: m });
					return send(res, 200, projectSummary(proj));
				}
			}
			if (b === 'search' && method === 'GET') {
				return send(res, 200, searchBoard(proj, url.searchParams.get('q'), { limit: url.searchParams.get('limit'), handoffState, research: research.all(), resources: resources.all() }));
			}
			if (b === 'stale' && method === 'GET') {
				return send(res, 200, staleBoard(proj, url.searchParams.get('days') ?? 7, { handoffState }));
			}
			if (b === 'slots') {
				const body = method === 'POST' ? await readBody(req) : {};
				return send(res, method === 'POST' ? 201 : 200, automations.slotsRoute(proj, id, method, body, session, actor));
			}
			if (b === 'tasks' && id && c === 'claim') {
				return send(res, 200, automations.claimRoute(proj, id, method, method === 'POST' ? await readBody(req) : { force: url.searchParams.get('force') === '1' }, session, actor));
			}
			if (b === 'tasks') {
				if (!id && method === 'GET') {
					let list = [...proj.tasks.values()];
					const st = url.searchParams.get('status');
					if (st) {
						list = list.filter((t) => t.status === st);
					}
					// Old finished tasks stay out of the board's list (see isArchived). ?q= searches all of them, and
					// ?archived=1 asks for them all; ?meta=1 wraps the list as {tasks, archived} with how many were left out.
					const q = (url.searchParams.get('q') || '').trim().toLowerCase();
					let archived = 0;
					if (q) {
						list = list.filter((t) => taskMatches(t, q));
					} else if (url.searchParams.get('archived') !== '1' && !url.searchParams.has('updatedSince')) {
						archived = list.filter(isArchived).length;
						list = list.filter((t) => !isArchived(t));
					}
					const needed = neededByMap(slug);
					list = list.map((t) => automations.flagTask(needed[t.id] ? { ...t, neededBy: needed[t.id] } : t));
					const hdrs = {};
					// q is done above (taskMatches), so listQuery only pages, filters by time and picks fields.
					const rest = new URL(url);
					rest.searchParams.delete('q');
					list = url.searchParams.get('full') !== '1' ? list.map(({ body: _b, log: _l, ...r }) => r) : list.map((t) => taskView(t, url.searchParams));
					list = listQuery(list, rest, hdrs);
					return send(res, 200, url.searchParams.get('meta') === '1' ? { tasks: list, archived } : list, hdrs);
				}
				if (!id && method === 'POST') {
					const body = await readBody(req);
					return sendIdem(res, await idempotent(req, slug, 201, () => upsertTask(proj, body, actor, { update: false })));
				}
				if (id === 'import' && method === 'POST' && !c) {
					const body = await readBody(req);
					const list = Array.isArray(body) ? body : body.tasks;
					if (!Array.isArray(list)) {
						throw httpError(400, 'send {tasks: [...]} or an array');
					}
					const out = { created: 0, updated: 0, unchanged: 0, errors: [] };
					for (const t of list) {
						try {
							const before = t.id !== undefined ? proj.tasks.get(String(t.id)) : null;
							if (before && TASK_FIELDS.every((k) => t[k] === undefined || JSON.stringify(t[k]) === JSON.stringify(before[k]))) {
								out.unchanged += 1;
								continue;
							}
							upsertTask(proj, t, actor);
							out[before ? 'updated' : 'created'] += 1;
						} catch (e) {
							out.errors.push({ id: t.id, error: e.message });
						}
					}
					return send(res, 200, out);
				}
				// One log entry: PATCH {text, hidden} edits or hides it, DELETE removes it.
				if (id && c === 'log' && d && (method === 'PATCH' || method === 'DELETE')) {
					return send(res, 200, changeLogEntry(proj, id, d, method === 'PATCH' ? await readBody(req) : {}, actor, method === 'DELETE'));
				}
				if (id) {
					const t = proj.tasks.get(id);
					if (method === 'GET') {
						if (!t) {
							throw httpError(404, `no task ${id}`);
						}
						const needed = neededByMap(slug)[id];
						const view = taskView(t, url.searchParams);
						return send(res, 200, automations.flagTask(taskWithRelations(proj, needed ? { ...view, neededBy: needed } : view)));
					}
					if (method === 'PATCH' || method === 'PUT') {
						return send(res, 200, taskView(upsertTask(proj, { ...(await readBody(req)), id }, actor, { create: method === 'PUT' }), new URLSearchParams()));
					}
					if (method === 'DELETE') {
						if (!t) {
							throw httpError(404, `no task ${id}`);
						}
						proj.tasks.delete(id);
						deleteRecordFile(proj, 'tasks', id);
						logEvent(proj, { type: 'task', action: 'delete', actor, id });
						return send(res, 200, { deleted: id });
					}
				}
			}
			if (b === 'handoffs') {
				if (!id && method === 'GET') {
					let list = [...proj.handoffs.values()].map((h) => automations.flagHandoff({ ...h, state: handoffState(h) }));
					const st = url.searchParams.get('state');
					if (st) {
						list = list.filter((h) => h.state === st);
					}
					list.sort((x, y) => (x.order || 0) - (y.order || 0));
					const hdrs = {};
					list = listQuery(list, url, hdrs);
					// ?acted=N (the page): everything still open, but only the newest N already acted on, and how many
					// there are in all. Most of a busy board's hand-offs are long finished, and sending them all made it slow.
					if (url.searchParams.has('acted')) {
						const n = clampInt(url.searchParams.get('acted'), 0, 5000, 200);
						const acted = list.filter((h) => h.state === 'acted').sort((x, y) => ((x.ackedAt || '') < (y.ackedAt || '') ? 1 : -1));
						const keep = new Set(acted.slice(0, n));
						return send(res, 200, { handoffs: list.filter((h) => h.state !== 'acted' || keep.has(h)).map((h) => (h.state === 'acted' ? trimForList(h) : h)), actedTotal: acted.length });
					}
					return send(res, 200, list, hdrs);
				}
				if (!id && method === 'POST') {
					// With its state, so a client can tell a hand-off that reached the inbox from one that kept an old answer.
					const body = await readBody(req);
					return sendIdem(res, await idempotent(req, slug, 201, () => {
						const rec = upsertHandoff(proj, body, actor);
						return { ...rec, state: handoffState(rec) };
					}));
				}
				if (id === 'import' && method === 'POST' && !c) {
					const body = await readBody(req);
					const list = Array.isArray(body) ? body : body.handoffs;
					if (!Array.isArray(list)) {
						throw httpError(400, 'send {handoffs: [...]} or an array');
					}
					const out = { written: 0, errors: [] };
					for (const h of list) {
						try {
							upsertHandoff(proj, h, 'import');
							out.written += 1;
						} catch (e) {
							out.errors.push({ id: h.id, error: e.message });
						}
					}
					return send(res, 200, out);
				}
				if (id === 'withdraw' && method === 'POST' && !c) {
					return send(res, 200, withdrawHandoffs(proj, await readBody(req), actor));
				}
				if (id && !c) {
					const hid = handoffKey(proj, id);
					const h = proj.handoffs.get(hid);
					if (method === 'GET') {
						if (!h) {
							throw httpError(404, `no hand-off ${id}`);
						}
						return send(res, 200, { ...h, state: handoffState(h) });
					}
					if (method === 'PATCH') {
						if (!h) {
							throw httpError(404, `no hand-off ${id}`);
						}
						return send(res, 200, upsertHandoff(proj, { ...(await readBody(req)), id: hid }, actor));
					}
					if (method === 'DELETE') {
						if (!h) {
							throw httpError(404, `no hand-off ${id}`);
						}
						// The page deletes a message only while no session has read it.
						if (url.searchParams.get('ifUnread') === '1' && h.ackedAt && h.ackedAt >= (h.userUpdatedAt || '')) {
							throw httpError(409, 'This message has already been read, so it can no longer be deleted');
						}
						proj.handoffs.delete(hid);
						deleteRecordFile(proj, 'handoffs', hid);
						logEvent(proj, { type: 'handoff', action: 'delete', actor, id: hid });
						// A message deleted before anyone read it takes its empty reply card with it.
						const card = h.kind === 'message' && h.reply ? proj.handoffs.get(h.reply) : null;
						if (card && !card.repliedAt) {
							proj.handoffs.delete(card.id);
							deleteRecordFile(proj, 'handoffs', card.id);
							logEvent(proj, { type: 'handoff', action: 'delete', actor, id: card.id });
						}
						return send(res, 200, { deleted: hid });
					}
				}
				if (id && c === 'answer' && method === 'POST') {
					userOnly(actor);
					return send(res, 200, answerHandoff(proj, id, await readBody(req)));
				}
				if (id && c === 'ack' && method === 'POST') {
					return send(res, 200, ackHandoff(proj, id, await readBody(req)));
				}
				if (id && c === 'reply' && method === 'POST') {
					if (actor === 'user') {
						throw httpError(403, 'a reply is a session\'s answer to the user: the user writes a message, or answers on the card');
					}
					return send(res, 200, replyHandoff(proj, id, await readBody(req), actor));
				}
			}
			if (b === 'message' && method === 'POST') {
				userOnly(actor);
				const body = await readBody(req);
				// Images pasted into the box come as media: uploaded first (POST media), so only this project's files.
				const media = ownMedia(proj, body.media);
				if (!body.text && !media.length) {
					throw httpError(400, 'text or media required');
				}
				const high = body.priority === 'high';
				let rec = upsertHandoff(proj, { kind: 'message', title: 'Message from the user', question: String(body.text || ''), lane: body.lane, visible: true, ...(media.length ? { media } : {}), ...(high ? { priority: 'high' } : {}) }, 'user');
				// "Needs a reply": the card the answer will land on is made now, and the message names it.
				if (body.reply) {
					makeReplyCard(proj, rec);
					rec = proj.handoffs.get(rec.id);
				}
				// High priority does not wait for the quiet minute or Tell sessions: working sessions hear at their next step.
				if (high) {
					wakeWaiters(proj);
				}
				return send(res, 201, rec);
			}
			// The page's "Tell sessions": wake every pb wait now, with the whole inbox, and let the answers through to
			// sessions with the pb hook at their next step.
			if (b === 'notify' && method === 'POST') {
				userOnly(actor);
				return send(res, 200, { woken: wakeWaiters(proj), sessions: sessionCount(slug), inbox: inboxOf(proj).length });
			}
			// pb hook: a working session checks in. It gets the inbox and the time up to which answers are let through;
			// it keeps track itself of what it has already been told.
			if (b === 'hook' && method === 'GET') {
				const session = String(url.searchParams.get('session') || '').slice(0, 100);
				if (session) {
					seeSession(slug, session);
				}
				return send(res, 200, { released: releasedFor(proj), inbox: inboxOf(proj), sessions: sessionCount(slug) });
			}
			if (b === 'procedures') {
				return proceduresRoute(req, res, url, method, actor, who, slug, id, c, d);
			}
			if (b === 'docs') {
				return docsRoute(req, res, url, method, actor, who, proj, id, c);
			}
			// What ingest keys have sent in. Reading them is as open as the rest of the board (the login mode decides);
			// writing one needs a key, which can do nothing else.
			if (b === 'reports') {
				if (!id && method === 'GET') {
					return send(res, 200, reports.list(proj, { status: url.searchParams.get('status'), q: url.searchParams.get('q'), limit: url.searchParams.get('limit') }));
				}
				if (id && !c && method === 'GET') {
					return send(res, 200, reports.get(proj, id));
				}
				if (id && !c && method === 'PATCH') {
					const body = await readBody(req);
					return send(res, 200, reports.setStatus(proj, id, String(body.status || ''), actor));
				}
				if (id && !c && method === 'DELETE') {
					return send(res, 200, reports.remove(proj, id, actor));
				}
				if (id && c === 'raw' && method === 'GET') {
					const rec = reports.get(proj, id);
					return send(res, 200, rec.data === null || rec.data === undefined ? rec : rec.data);
				}
			}
			if (b === 'keys') {
				needAccount(who);
				if (!id && method === 'GET') {
					return send(res, 200, { keys: reports.listKeys(slug), url: `${baseUrl(req)}/api/ingest`, limits: reports.LIMITS, maxBytes: reports.MAX_BYTES });
				}
				if (!id && method === 'POST') {
					const body = await readBody(req);
					const made = reports.makeKey(slug, body.name, actor);
					logEvent(proj, { type: 'key', action: 'create', actor, id: made.id, record: { id: made.id, name: made.name } });
					return send(res, 201, { ...made, url: `${baseUrl(req)}/api/ingest` });
				}
				if (id && c === 'rotate' && method === 'POST') {
					const made = reports.rotateKey(slug, id);
					logEvent(proj, { type: 'key', action: 'rotate', actor, id, record: { id, name: made.name } });
					return send(res, 200, { ...made, url: `${baseUrl(req)}/api/ingest` });
				}
				if (id && !c && method === 'PATCH') {
					const body = await readBody(req);
					const k = reports.patchKey(slug, id, body);
					logEvent(proj, { type: 'key', action: 'update', actor, id, record: { id, name: k.name, disabled: k.disabled } });
					return send(res, 200, k);
				}
				if (id && !c && method === 'DELETE') {
					const out = reports.revokeKey(slug, id);
					logEvent(proj, { type: 'key', action: 'revoke', actor, id });
					return send(res, 200, out);
				}
			}
			if (b === 'watchers' && method === 'GET') {
				return send(res, 200, { watchers: watchers[slug] || {}, neededBy: neededByMap(slug) });
			}
			if (b === 'inbox' && method === 'GET') {
				return send(res, 200, inboxOf(proj));
			}
			if (b === 'wait' && method === 'GET') {
				const inbox = inboxOf(proj);
				if (inbox.length && url.searchParams.get('fresh') !== '1') {
					return send(res, 200, { woke: false, inbox });
				}
				const timeout = clampInt(url.searchParams.get('timeout'), 1, 3600, 600) * 1000;
				// Headers now and a space every 15 s: proxies drop an idle response.
				// Leading whitespace is still valid JSON.
				res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
				const beat = setInterval(() => res.write(' '), 15000);
				const result = await new Promise((resolve) => {
					const set = waiters.get(slug) || new Set();
					waiters.set(slug, set);
					const w = { resolve, timer: null };
					w.timer = setTimeout(() => {
						set.delete(w);
						broadcast(slug, { type: 'waiters', count: set.size });
						resolve({ woke: false, timeout: true, inbox: inboxOf(proj) });
					}, timeout);
					set.add(w);
					broadcast(slug, { type: 'waiters', count: set.size });
					// The response's close, not the request's: since Node 16 a request emits 'close' once its body is
					// read, which for a GET is at once.
					res.on('close', () => {
						clearTimeout(w.timer);
						if (set.delete(w)) {
							broadcast(slug, { type: 'waiters', count: set.size });
						}
						resolve(null);
					});
				});
				clearInterval(beat);
				if (result && !res.writableEnded) {
					res.end(JSON.stringify(result, null, '\t'));
				}
				return;
			}
			if (b === 'changes' && method === 'GET') {
				return send(res, 200, changesSince(proj, clampInt(url.searchParams.get('since'), 0, Number.MAX_SAFE_INTEGER, 0), url.searchParams.get('slim') === '1'));
			}
			if (b === 'batch' && method === 'POST' && !id) {
				const body = await readBody(req);
				return sendIdem(res, await idempotent(req, slug, 200, () => runBatch(proj, Array.isArray(body) ? body : body.ops, actor)));
			}
			if (b === 'events' && method === 'GET') {
				res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
				res.write(`data: ${JSON.stringify({ type: 'hello', seq: proj.seq, waiters: waiterCount(slug), sessions: sessionCount(slug) })}\n\n`);
				const set = sseClients.get(slug) || new Set();
				sseClients.set(slug, set);
				set.add(res);
				// Under common proxy idle timeouts. A data line, not a comment: the page cannot see
				// comments, and it needs these to notice a connection that died without an error.
				const ping = setInterval(() => res.write('data: {"type":"ping"}\n\n'), 15000);
				res.on('close', () => {
					clearInterval(ping);
					set.delete(res);
				});
				return;
			}
			if (b === 'media' && method === 'POST') {
				const name = path.basename(url.searchParams.get('name') || 'upload.bin').replace(/[^A-Za-z0-9._-]/g, '_');
				const buf = await readBody(req, { raw: true });
				const file = `${Date.now()}-${name}`;
				const dir = path.join(projectDir(slug), 'media');
				fs.mkdirSync(dir, { recursive: true });
				fs.writeFileSync(path.join(dir, file), buf);
				return send(res, 201, { url: `/media/${slug}/${file}`, bytes: buf.length });
			}
		}
		throw httpError(404, `no route ${method} ${url.pathname}`);
	}

	if (parts[0] === 'media' && parts.length === 3 && method === 'GET') {
		const [, slug, file] = parts;
		if (!SLUG_RE.test(slug) || file.includes('/') || file.startsWith('.')) {
			throw httpError(400, 'bad media path');
		}
		// An upload gets a name of its own (its time) and is never changed, so a browser may keep it for good.
		return serveFile(res, path.join(projectDir(slug), 'media', file), req, { cache: 'private, max-age=31536000, immutable' });
	}
	if ((parts[0] === 'enrol' || parts[0] === 'enroll') && method === 'GET') {
		return send(res, 200, enrolText({ base: baseUrl(req), root: CLIENT_ROOT, projects: [...projects.values()].map((p) => p.meta), rules: rulesMarkdown(), cliVersion: info && info.version }), { 'Content-Type': 'text/markdown; charset=utf-8' });
	}
	if (parts[0] === 'pb' && parts.length === 1 && method === 'GET') {
		const c = cliFor(req);
		if (!c) {
			throw httpError(404, 'bin/pb is missing on the server');
		}
		res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-SHA256': c.sha256 });
		res.end(c.buf);
		return;
	}
	if (parts[0] === 's' && parts.length === 2 && method === 'GET') {
		return servePage(req, res, path.join(PUBLIC, 'doc.html'));
	}
	if (parts[0] === 's' && parts.length === 3 && parts[2] === 'raw' && method === 'GET') {
		return sendRaw(res, docs.shared(parts[1], projects).doc);
	}
	if (parts[0] === 'd' && parts.length === 3 && method === 'GET') {
		return servePage(req, res, path.join(PUBLIC, 'doc.html'));
	}
	if (parts[0] === 'install' && parts.length === 1 && method === 'GET') {
		return send(res, 200, installScript({ base: baseUrl(req) }), { 'Content-Type': 'text/plain; charset=utf-8' });
	}
	if (parts[0] === 'install.ps1' && parts.length === 1 && method === 'GET') {
		return send(res, 200, installPs1Script({ base: baseUrl(req) }), { 'Content-Type': 'text/plain; charset=utf-8' });
	}
	if (parts[0] === 'login' && method === 'GET' && (parts.length === 1 || (parts.length === 2 && parts[1] === 'device'))) {
		return servePage(req, res, path.join(PUBLIC, 'login.html'));
	}
	if (parts[0] === 'upgrade' && method === 'GET') {
		return send(res, 200, upgradeText({ base: baseUrl(req), cliVersion: info && info.version }), { 'Content-Type': 'text/markdown; charset=utf-8' });
	}
	if (parts[0] === 'install-rhel' && method === 'GET') {
		return send(res, 200, fs.readFileSync(path.join(ROOT, 'docs', 'install-rhel.md'), 'utf8'), { 'Content-Type': 'text/markdown; charset=utf-8' });
	}
	if (parts[0] === 'whatsnew' && method === 'GET') {
		return send(res, 200, whatsNewText({ base: baseUrl(req), since: parts[1] || '', cliVersion: info && info.version, version: VERSION }), { 'Content-Type': 'text/markdown; charset=utf-8' });
	}
	if (parts[0] === 'deps' && method === 'GET') {
		return send(res, 200, depsText({ base: baseUrl(req), projects: [...projects.values()].map((p) => p.meta), cliVersion: info && info.version }), { 'Content-Type': 'text/markdown; charset=utf-8' });
	}
	if (parts[0] === 'onboard' && method === 'GET') {
		const slug = parts[1] || null;
		const proj = slug ? projects.get(slug) || null : null;
		if (parts[2] === 'short' || parts[1] === 'short') {
			const sheet = shortOnboardingText({ base: baseUrl(req), slug: parts[1] === 'short' ? null : slug, cliVersion: info && info.version });
			// pb asks for JSON: its request helper treats a non-JSON answer as "not the API" and tries the LAN address.
			if (url.searchParams.get('format') === 'json') {
				return send(res, 200, { text: sheet });
			}
			return send(res, 200, sheet, { 'Content-Type': 'text/markdown; charset=utf-8' });
		}
		return send(res, 200, onboardingText({ base: baseUrl(req), slug, project: proj ? proj.meta : null, root: CLIENT_ROOT, projects: [...projects.values()].map((p) => p.meta), rules: rulesMarkdown(), cliVersion: info && info.version }), { 'Content-Type': 'text/markdown; charset=utf-8' });
	}
	if (method === 'GET') {
		const rel = parts.length === 0 || parts[0] === 'p' ? 'index.html' : parts.join('/');
		const file = path.join(PUBLIC, rel);
		if (!file.startsWith(PUBLIC)) {
			throw httpError(400, 'bad path');
		}
		if (file.endsWith('.html') && fs.existsSync(file)) {
			return servePage(req, res, file);
		}
		return serveFile(res, file, req);
	}
	throw httpError(404, 'not found');
}

loadAll();
procs.seed();

// The board's own project: format requests (and anything else about this server) land here as tasks.
const SYSTEM_SLUG = 'project-boards';
function systemProject() {
	let proj = projects.get(SYSTEM_SLUG);
	if (!proj) {
		const meta = normalizeProject({ slug: SYSTEM_SLUG, name: 'Project Boards (this server)', path: CLIENT_ROOT, description: 'Requests for this server: import formats, features', maxSubagents: 0 });
		proj = { meta, tasks: new Map(), handoffs: new Map(), docs: new Map(), reports: new Map(), seq: 0 };
		projects.set(SYSTEM_SLUG, proj);
		saveProject(proj);
	}
	return proj;
}
systemProject();

const server = http.createServer((req, res) => {
	route(req, res).catch((e) => {
		if (!res.headersSent) {
			send(res, e.status || 500, { error: e.message });
		} else {
			res.end();
		}
		if (!e.status) {
			console.error(e);
		}
	});
});

server.on('error', (e) => {
	if (e.code === 'EADDRINUSE') {
		console.error(`port ${PORT} is in use (another Project Boards server?); exiting`);
		process.exit(3);
	}
	throw e;
});

for (const sig of ['SIGINT', 'SIGTERM']) {
	process.on(sig, () => {
		resources.flush();
		reports.flush(); // lastUsed/count for ingest keys is batched: write what is pending
		process.exit(0);
	});
}

server.listen(PORT, HOST, () => {
	console.log(`${now()} Project Boards ${VERSION} on http://${HOST}:${PORT} (data ${DATA}, ${projects.size} projects)`);
	resources.start();
	automations.start(); // the one timer: leases expire, quiet work is flagged
});
