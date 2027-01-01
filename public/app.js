'use strict';
// Project Boards page. Plain script, no build step. Everything the user does is sent with X-PB-Actor: user, which is
// what puts it in the project's inbox for its sessions.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
	projects: [],
	slug: null,
	project: null,
	tasks: new Map(),
	handoffs: new Map(),
	tab: 'handoffs',
	es: null,
	showAllDone: false,
	openTask: null,
	drafts: new Map(), // "<handoff id>:<field>" -> text being typed, kept across re-renders
	neededBy: {}, // task id -> [{from, why, until, lastCheck}]: other projects waiting on it
	docs: new Map(), // id -> doc without content
	doc: null, // the open doc: {id, version (null = latest), record (with content)}
	docEdit: null, // while editing: {id (null = new), baseVersion, dirty, conflict}
	reports: new Map(), // id -> report without its payload (what a build sent in)
	report: null, // the open report, payload and all
};

// ---------------------------------------------------------------------------------------------------------------
// Helpers

function esc(s) {
	return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Who wrote a log entry. Entries from before 1.24.0 say "claude" (or "claude (ci)" for a limited token).
function who(actor) {
	return String(actor ?? '').replace(/^claude\b/, 'session');
}

// A hand-off's short id (H12), for naming it in a message. Older servers gave none.
function handoffRef(h) {
	return h.num ? `H${h.num}` : '';
}

function el(html) {
	const t = document.createElement('template');
	t.innerHTML = html.trim();
	return t.content.firstElementChild;
}

// How long until a time ("25 min"), for leases that run out.
function untilTime(iso) {
	const s = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
	if (!iso || !Number.isFinite(s)) {
		return '';
	}
	return s <= 0 ? 'now' : s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 129600 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`;
}

// A busy lane, slot or claim whose time has run out still comes in the data until the server's next sweep; do not show it.
function leaseLive(item) {
	return !!item && (!item.expires || new Date(item.expires).getTime() > Date.now());
}

// Quiet for too long, by the limits the server sends (events carry records, not the server's `stale` flag, so this is worked out here).
function isStaleTask(t) {
	const days = state.project && state.project.staleAfter ? state.project.staleAfter.taskDays : 7;
	return t.status === 'active' && Date.now() - Date.parse(t.updated || 0) > days * 86400000;
}

function isStaleHandoff(h) {
	const days = state.project && state.project.staleAfter ? state.project.staleAfter.handoffDays : 3;
	return h.visible !== false && h.kind !== 'info' && handoffState(h) === 'pending' && Date.now() - Date.parse(h.updated || h.created || 0) > days * 86400000;
}

function ago(iso) {
	if (!iso) {
		return '';
	}
	const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
	if (s < 60) {
		return 'just now';
	}
	if (s < 3600) {
		return `${Math.round(s / 60)} min ago`;
	}
	if (s < 86400) {
		return `${Math.round(s / 3600)} h ago`;
	}
	return `${Math.round(s / 86400)} d ago`;
}

async function api(method, path, body) {
	const res = await fetch(BASE + path, {
		method,
		headers: { 'Content-Type': 'application/json', 'X-PB-Actor': 'user' },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const data = await res.json().catch(() => ({}));
	if (res.status === 401 && !path.startsWith('/api/auth/')) {
		// The session expired or was revoked (logins are required): sign in again and come back here.
		location.href = `${BASE}/login?next=${encodeURIComponent(location.pathname)}${location.hash}`;
		throw new Error('signing in again');
	}
	if (!res.ok) {
		const err = new Error(data.error || `${res.status}`);
		err.status = res.status;
		throw err;
	}
	return data;
}

function P(path = '') {
	return `/api/projects/${encodeURIComponent(state.slug)}${path}`;
}

function debounce(fn, ms) {
	let t = null;
	return (...a) => {
		clearTimeout(t);
		t = setTimeout(() => fn(...a), ms);
	};
}

function idCompare(a, b) {
	return String(a).localeCompare(String(b), undefined, { numeric: true });
}

// md() and renderDoc(): render.js (shared with the full-page doc view).

// ---------------------------------------------------------------------------------------------------------------
// Loading and live updates

async function loadProjects() {
	state.projects = await api('GET', '/api/projects');
	renderPicker();
}

// The picker's per-project number: hand-offs waiting on the user. The open project shows what the page itself holds
// (it follows events at once); the others show the server's summary, which refreshCounts keeps current.
function pickerLabel(p) {
	const n = p.slug === state.slug && state.project && state.project.slug === p.slug ? localCounts().waiting : p.counts.waiting;
	return `${p.name}${n ? ` (${n})` : ''}`;
}

// What waits for the user on every project: the other ones as links above this project's, the total in the title.
function renderElsewhere() {
	const count = (p) => (p.slug === state.slug && state.project && state.project.slug === p.slug ? localCounts().waiting : p.counts.waiting);
	const open = state.projects.filter((p) => !p.archived && count(p));
	const total = open.reduce((n, p) => n + count(p), 0);
	document.title = total ? `(${total}) Project Boards` : 'Project Boards';
	const others = open.filter((p) => p.slug !== state.slug).sort((a, b) => count(b) - count(a));
	const html = others.length ? `<span>Also waiting for you:</span>${others.map((p) => `<a href="#/${encodeURIComponent(p.slug)}/handoffs">${esc(p.name)} <span class="badge">${count(p)}</span></a>`).join('')}` : '';
	const box = $('#elsewhere');
	if (box.dataset.html !== html) { // left alone when nothing changed, so a focused link keeps its focus
		box.dataset.html = html;
		box.innerHTML = html;
		box.hidden = !html;
	}
}

function renderPicker() {
	renderElsewhere();
	const sel = $('#project');
	const active = state.projects.filter((p) => !p.archived);
	const archived = state.projects.filter((p) => p.archived);
	// Same projects as the options already there: only change their text, so an open dropdown is not rebuilt under the user.
	const same = [...sel.options].filter((o) => o.value !== '__add').map((o) => o.value + (o.parentNode.tagName === 'OPTGROUP' ? '*' : '')).join()
		=== [...active.map((p) => p.slug), ...archived.map((p) => `${p.slug}*`)].join();
	if (same) {
		for (const p of state.projects) {
			const o = [...sel.options].find((x) => x.value === p.slug);
			if (o && o.textContent !== pickerLabel(p)) {
				o.textContent = pickerLabel(p);
			}
		}
		return;
	}
	const option = (p) => `<option value="${esc(p.slug)}">${esc(pickerLabel(p))}</option>`;
	sel.innerHTML = active.map(option).join('') + '<option value="__add">+ Add a project...</option>' +
		(archived.length ? `<optgroup label="Archived">${archived.map(option).join('')}</optgroup>` : '');
	if (state.slug) {
		sel.value = state.slug;
	}
}

const TABS = ['handoffs', 'tasks', 'docs', 'procedures', 'reports', 'research', 'resources', 'usage'];

// #/<project>/<tab>, and #/<project>/docs/<doc id> for an open doc (resources/<id> likewise).
function routeFromHash() {
	const [, slug, tab, docId] = location.hash.split('/');
	return { slug: slug ? decodeURIComponent(slug) : null, tab: tab || null, docId: docId ? decodeURIComponent(docId) : null };
}

function setHash() {
	const h = `#/${encodeURIComponent(state.slug)}/${state.tab}${state.tab === 'docs' && state.doc && state.doc.id ? `/${encodeURIComponent(state.doc.id)}` : state.tab === 'resources' && shelfAt() ? `/${encodeURIComponent(shelfAt())}` : ''}`;
	if (location.hash !== h) {
		history.replaceState(null, '', h);
	}
	try {
		localStorage.setItem('pb.project', state.slug);
		localStorage.setItem('pb.tab', state.tab);
	} catch {
		// Storage can be unavailable; the hash still carries the choice.
	}
}

async function selectProject(slug) {
	// A settings form filled in for the project we are leaving must not be saved after the switch.
	if ($('#settings').open) {
		$('#settings').close();
	}
	settingsFor = null;
	if (state.es) {
		state.es.close();
		state.es = null;
	}
	state.slug = slug;
	state.tasks.clear();
	state.handoffs.clear();
	state.docs.clear();
	state.reports.clear();
	state.report = null;
	state.openTask = null;
	state.doc = null;
	state.docEdit = null;
	closeDrawer();
	$('#project').value = slug;
	setHash();
	await loadProject(slug);
	$('#empty').hidden = true;
	connectEvents();
	renderAll();
	refreshCounts();
}

// Fill state from the server. False if the user moved to another project while this was loading.
async function loadProject(slug) {
	const [project, tasks, handoffs, watchers, docs, reports] = await Promise.all([api('GET', P()), api('GET', P('/tasks?meta=1')), api('GET', P(`/handoffs?acted=${ACTED_SHOWN}`)),
		api('GET', P('/watchers')), api('GET', P('/docs')), api('GET', P('/reports'))]);
	if (slug !== state.slug) {
		return false;
	}
	state.reports = new Map(reports.map((r) => [String(r.id), r]));
	const known = state.tasks;
	state.project = project;
	state.neededBy = watchers.neededBy || {};
	state.docs = new Map(docs.map((d) => [String(d.id), d]));
	// The list leaves task bodies out; keep the ones already fetched.
	// Done tasks untouched for a month are not in the list; the done column has a search for them.
	state.tasks = new Map(tasks.tasks.map((t) => [String(t.id), { ...t, body: t.body ?? known.get(String(t.id))?.body }]));
	state.archivedTasks = tasks.archived;
	state.olderTasks = null;
	// Only the newest finished hand-offs come with the board; the search below the list asks the server for older ones.
	state.handoffs = new Map(handoffs.handoffs.map((h) => [String(h.id), h]));
	state.actedTotal = handoffs.actedTotal;
	state.actedSearch = null;
	return true;
}

// Catch up on whatever happened while the page was not listening. Goes through scheduleRender, so a half-typed answer
// is not rebuilt; an open doc editor gets the usual conflict notice from docChanged.
async function resync() {
	const slug = state.slug;
	if (!slug || !(await loadProject(slug))) {
		return;
	}
	for (const what of ['header', 'handoffs', 'tasks', 'docs', 'reports']) {
		scheduleRender(what);
	}
	refreshLocks();
	if (research.loadedAt) {
		loadResearch();
	}
	loadShelf();
	if (state.openTask) {
		openTask(state.openTask, true);
	}
	if (state.doc && state.docs.has(state.doc.id)) {
		docChanged(state.doc.id, { record: state.docs.get(state.doc.id) });
	} else if (state.doc) {
		docChanged(state.doc.id, { action: 'delete' });
	}
}

const STALE_MS = 40000; // the server pings every 15 s
const RETRY_MS = 5000;
let connected = false; // has this project's stream said hello yet?
let lastHeard = 0;
let retryTimer = null;

function connectEvents(reconnecting = false) {
	clearTimeout(retryTimer);
	connected = reconnecting;
	lastHeard = Date.now();
	const es = new EventSource(BASE + P('/events'));
	state.es = es;
	es.onerror = () => {
		// The browser retries a dropped stream itself, but gives up for good on an error answer, like the proxy's 503
		// during a restart.
		if (es === state.es && es.readyState === EventSource.CLOSED) {
			reconnectEvents();
		}
	};
	es.onmessage = (m) => {
		lastHeard = Date.now();
		const ev = JSON.parse(m.data);
		if (ev.type === 'hello') {
			state.waiters = ev.waiters || 0;
			state.sessions = ev.sessions || 0;
			renderNotify();
			if (connected) {
				// Then the counts of every project: the stream was down, so the other boards may have moved too.
				resync().catch(() => {}).then(refreshCounts);
			}
			connected = true;
		} else if (ev.type === 'waiters') {
			state.waiters = ev.count;
			renderNotify();
		} else if (ev.type === 'sessions') {
			state.sessions = ev.count;
			renderNotify();
		} else if (ev.type === 'task') {
			if (ev.action === 'delete') {
				state.tasks.delete(String(ev.id));
			} else {
				const prev = state.tasks.get(String(ev.id));
				// Events carry the full record; keep a body we already fetched if this one has it too.
				state.tasks.set(String(ev.id), { ...ev.record, body: ev.record.body ?? (prev && prev.body) });
			}
			scheduleRender('tasks');
			if (state.openTask === String(ev.id)) {
				openTask(state.openTask, true);
			}
		} else if (ev.type === 'handoff') {
			if (ev.action === 'delete') {
				const gone = state.handoffs.get(String(ev.id));
				if (gone && handoffState(gone) === 'acted') {
					state.actedTotal -= 1;
				}
				state.handoffs.delete(String(ev.id));
			} else {
				const before = state.handoffs.get(String(ev.id));
				const st = handoffState(ev.record);
				state.actedTotal += (st === 'acted') - Boolean(before && handoffState(before) === 'acted');
				state.handoffs.set(String(ev.id), { ...ev.record, state: st });
			}
			scheduleRender('handoffs');
		} else if (ev.type === 'doc') {
			if (ev.action === 'delete') {
				state.docs.delete(String(ev.id));
			} else {
				state.docs.set(String(ev.id), ev.record);
			}
			docChanged(String(ev.id), ev);
			scheduleRender('docs');
		} else if (ev.type === 'procedure') {
			procedureChanged();
		} else if (ev.type === 'report') {
			if (ev.action === 'delete') {
				state.reports.delete(String(ev.id));
				if (state.report && state.report.id === String(ev.id)) {
					state.report = null;
				}
			} else {
				state.reports.set(String(ev.id), ev.record);
				if (state.report && state.report.id === String(ev.id)) {
					state.report = { ...state.report, ...ev.record };
				}
			}
			scheduleRender('reports');
		} else if (ev.type === 'research' || ev.type === 'locks') {
			researchEvent(ev);
		} else if (ev.type === 'resource') {
			shelfChanged();
		} else if (ev.type === 'usage') {
			usageChanged();
		} else if (ev.type === 'watchers') {
			state.neededBy = ev.record || {};
			scheduleRender('tasks');
			if (state.openTask) {
				openTask(state.openTask);
			}
		} else if (ev.type === 'project' && ev.action === 'delete') {
			projectGone().catch(() => {});
		} else if (ev.type === 'project' && ev.record) {
			state.project = { ...state.project, ...ev.record, archived: ev.record.archived };
			scheduleRender('header');
			scheduleRender('handoffs');
			loadProjects().catch(() => {});
		}
	};
}

// This project was deleted, here or in another tab: move to another one.
async function projectGone() {
	if (state.es) {
		state.es.close();
		state.es = null;
	}
	await loadProjects();
	const next = state.projects.filter((p) => !p.archived)[0];
	if (next) {
		await selectProject(next.slug);
	} else {
		location.hash = '';
		location.reload();
	}
}

function reconnectEvents() {
	if (state.es) {
		state.es.close();
		state.es = null;
	}
	clearTimeout(retryTimer);
	retryTimer = setTimeout(async () => {
		try {
			await api('GET', P()); // a lapsed sign-in goes to the login page from here
			if (!state.es) {
				connectEvents(true);
			}
		} catch (e) {
			if (e.status === 404) {
				projectGone().catch(() => {});
			} else {
				reconnectEvents();
			}
		}
	}, RETRY_MS);
}

// A stream can die without an error (a sleeping laptop, a frozen tab, a dropped network).
function checkEvents() {
	if (state.es && Date.now() - lastHeard > STALE_MS) {
		reconnectEvents();
	}
}
setInterval(checkEvents, 10000);
document.addEventListener('visibilitychange', () => {
	if (!document.hidden) {
		checkEvents();
		refreshCounts();
	}
});

// The counts go stale when events are missed (a sleeping laptop, a restart) and for every project but the open one,
// which has no event stream. So ask GET /api/projects now and then: the server answers an unchanged list with a 304
// and no body (ETag), so this is cheap. The open project's numbers are checked against what the page holds; a
// difference means an event was lost, and the board is loaded again.
const COUNTS_MS = 45000;
let countsBusy = false;
let mismatchSeen = '';
async function refreshCounts() {
	if (countsBusy || !state.slug) {
		return;
	}
	countsBusy = true;
	try {
		state.projects = await api('GET', '/api/projects');
		const here = state.projects.find((p) => p.slug === state.slug);
		const mine = localCounts();
		const diff = here && state.project && state.project.slug === state.slug ? ['waiting', 'active', 'docs', 'reports'].filter((k) => mine[k] !== here.counts[k]) : [];
		renderPicker();
		const sig = diff.map((k) => `${k}:${mine[k]}/${here.counts[k]}`).join();
		// Once per difference: if the page and the server disagree on what a count means, loading again would not fix it.
		if (sig && sig !== mismatchSeen) {
			mismatchSeen = sig;
			await resync();
			renderBadges();
		} else if (!sig) {
			mismatchSeen = '';
		}
	} catch {
		// Offline or restarting: the stream's reconnect and the next tick try again.
	} finally {
		countsBusy = false;
	}
}
setInterval(() => {
	if (!document.hidden) {
		refreshCounts();
	}
}, COUNTS_MS);
window.addEventListener('online', refreshCounts);

function renderNotify() {
	const answered = [...state.handoffs.values()].filter((h) => handoffState(h) === 'answered').length;
	$('#notify-bar').hidden = answered === 0;
	// Waiting: blocked in pb wait. Working: running the pb hook, told at their next step.
	const w = state.waiters || 0;
	const s = state.sessions || 0;
	const plural = (n, one, many) => `${n} session${n === 1 ? ` ${one}` : `s ${many}`}`;
	const parts = [w ? plural(w, 'is', 'are') + ' waiting' : '', s ? plural(s, 'is', 'are') + ' working on this project' : ''].filter(Boolean);
	$('#notify-sessions').disabled = w + s === 0;
	$('#notify-status').textContent = parts.length
		? `${parts.join(', ')}. They are told anyway a minute after your last answer.`
		: 'No session is working on this project right now. Sessions see these the next time they check their inbox.';
}

const pending = new Set();
let handoffsDeferred = false;
document.addEventListener('focusout', (e) => {
	if (handoffsDeferred && e.target.matches('.card textarea')) {
		scheduleRender('handoffs');
	}
});
function scheduleRender(what) {
	pending.add(what);
	requestAnimationFrame(() => {
		if (pending.size === 0) {
			return;
		}
		const w = new Set(pending);
		pending.clear();
		if (w.has('header')) {
			renderHeader();
		}
		if (w.has('handoffs')) {
			// A save can move a card to another section (pending -> answered), which would rebuild it and drop focus,
			// so hold handoff renders while a card's textarea is being typed in and catch up on focusout.
			if (document.activeElement && document.activeElement.matches('.card textarea')) {
				handoffsDeferred = true;
			} else {
				renderHandoffs();
			}
		}
		if (w.has('tasks')) {
			renderTasks();
		}
		if (w.has('docs')) {
			renderDocList();
		}
		if (w.has('reports')) {
			renderReports();
		}
		renderBadges();
	});
}

// Keep in step with hasAnswer() in server.js.
function hasAnswer(h) {
	const said = (v) => String(v ?? '').trim() !== '';
	return said(h.answer) || said(h.note) || (h.replyMedia || []).length > 0 || Object.values(h.stepAnswers || {}).some((s) => s && (s.state || said(s.note)));
}

// Answered in full: a hands-on set (several questions in one hand-off) only once every step has an answer, so it is not
// sent to the sessions, or shown as answered, after the first one. Keep in step with isComplete() in server.js.
function isComplete(h) {
	if (h.kind === 'steps' && (h.steps || []).length) {
		return h.steps.every((_, i) => h.stepAnswers && h.stepAnswers[i] && h.stepAnswers[i].state);
	}
	return hasAnswer(h);
}

function handoffState(h) {
	// Withdrawn before the user answered: finished (server.js has the same rule, so the counts agree).
	if (h.withdrawnAt && !h.userUpdatedAt) {
		return 'acted';
	}
	if (h.kind === 'message') {
		return h.ackedAt && h.ackedAt >= (h.userUpdatedAt || '') ? 'acted' : 'answered';
	}
	if (h.kind === 'info') {
		return h.ackedAt ? 'acted' : 'pending';
	}
	// A reply card waits on a session until it has the reply (server.js has the same rule).
	if (h.kind === 'reply' && !h.repliedAt) {
		return 'answered';
	}
	if (!h.userUpdatedAt || !isComplete(h)) {
		return 'pending';
	}
	return h.ackedAt && h.ackedAt >= h.userUpdatedAt ? 'acted' : 'answered';
}

// ---------------------------------------------------------------------------------------------------------------
// Rendering

function renderAll() {
	renderHeader();
	renderTabs();
	renderHandoffs();
	renderTasks();
	renderDocs();
	renderReports();
	renderBadges();
}

function renderHeader() {
	const p = state.project;
	if (!p) {
		return;
	}
	const note = $('#handover-note');
	note.hidden = !(p.handover && p.handover.text);
	if (!note.hidden) {
		$('summary', note).textContent = `Hand-over note, ${ago(p.handover.at)}`;
		$('.md', note).innerHTML = md(p.handover.text);
	}
	const banner = $('#banner');
	banner.hidden = !p.banner;
	banner.textContent = p.banner || '';
	const active = [...state.tasks.values()].filter((t) => t.status === 'active');
	const slots = Object.values(p.slots || {}).filter(leaseLive);
	$('#agents').textContent = `Sub-agents: up to ${p.maxSubagents}  |  ${active.length} being worked on${slots.length ? `  |  ${slots.length} slot${slots.length === 1 ? '' : 's'} taken` : ''}`;
	$('#agents').title = slots.map((x) => `${x.session || '?'}${x.label ? `: ${x.label}` : ''} (runs out in ${untilTime(x.expires)})`).join('\n');
	document.body.classList.toggle('archived', !!p.archived);
	$('#archived-banner').hidden = !p.archived;
	renderLocks();
}

function renderTabs() {
	for (const b of $$('.tab')) {
		b.classList.toggle('active', b.dataset.tab === state.tab);
		b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
	}
	$('#tab-handoffs').hidden = state.tab !== 'handoffs';
	$('#tab-tasks').hidden = state.tab !== 'tasks';
	$('#tab-docs').hidden = state.tab !== 'docs';
	$('#tab-reports').hidden = state.tab !== 'reports';
	$('#tab-research').hidden = state.tab !== 'research';
	if (state.tab === 'research') {
		researchShown();
	}
	$('#tab-resources').hidden = state.tab !== 'resources';
	if (state.tab === 'resources') {
		shelfShown();
	}
	$('#tab-usage').hidden = state.tab !== 'usage';
	if (state.tab === 'usage') {
		usageShown();
	}
	renderProcedures(); // public/procs.js
}

// The counts on the tabs and in the picker, worked out here the way projectSummary does on the server (server.js), so a
// refresh never moves them. refreshCounts compares the two.
function localCounts() {
	return {
		waiting: [...state.handoffs.values()].filter((h) => h.visible !== false && handoffState(h) === 'pending' && h.kind !== 'info').length,
		active: [...state.tasks.values()].filter((t) => t.status === 'active').length,
		docs: state.docs.size,
		reports: [...state.reports.values()].filter((r) => r.status === 'new').length,
	};
}

function renderBadges() {
	const { waiting, active, docs, reports } = localCounts();
	$('#badge-handoffs').textContent = waiting || '';
	$('#badge-tasks').textContent = active ? `${active} active` : '';
	$('#badge-docs').textContent = docs || '';
	$('#badge-reports').textContent = reports || '';
	renderPicker();
}

// Replace a container's children with rendered items, reusing a node when its record's version is unchanged and
// never replacing a node being typed in (so typing is not lost when an update arrives). A focused button does not
// count: it holds focus after every click, and keeping its card would show the answer from before the click.
function renderKeyed(container, items, key, version, render) {
	const old = new Map($$(':scope > [data-key]', container).map((n) => [n.dataset.key, n]));
	const nodes = [];
	for (const item of items) {
		const k = key(item);
		const v = version(item);
		const prev = old.get(k);
		if (prev && (prev.dataset.ver === v || (prev.contains(document.activeElement) && document.activeElement.matches('textarea, input')))) {
			nodes.push(prev);
			continue;
		}
		const n = render(item);
		n.dataset.key = k;
		n.dataset.ver = v;
		nodes.push(n);
	}
	placeChildren(container, nodes);
}

// Make container's children exactly `nodes`, in order, only touching the ones out of place. replaceChildren would
// detach every child first, and detaching the focused element blurs it even if it is put straight back.
function placeChildren(container, nodes) {
	let cursor = container.firstChild;
	for (const n of nodes) {
		if (n === cursor) {
			cursor = cursor.nextSibling;
			continue;
		}
		container.insertBefore(n, cursor);
	}
	while (cursor) {
		const next = cursor.nextSibling;
		cursor.remove();
		cursor = next;
	}
}

function lanes() {
	return (state.project && state.project.lanes) || [];
}

// How many finished hand-offs the board loads; older ones come from a search.
const ACTED_SHOWN = 200;
// They are drawn only while Done is open, this many at a time: a board can hold hundreds of pictures and videos, and
// drawing them all at once starts downloads that hold up everything else on a slow link.
const ACTED_STEP = 20;
let actedDrawn = ACTED_STEP;
let actedFor = ''; // the project and filter actedDrawn counts for

// A video or sound fetches nothing until it has been near the screen for a moment (browsers have no loading="lazy" for
// them), so scrolling past a hundred of them does not fetch a hundred.
const MEDIA_DWELL_MS = 250;
const mediaTimers = new WeakMap();
const mediaNear = new IntersectionObserver((entries) => {
	for (const { target: m, isIntersecting } of entries) {
		clearTimeout(mediaTimers.get(m));
		if (isIntersecting) {
			mediaTimers.set(m, setTimeout(() => {
				mediaNear.unobserve(m);
				m.preload = 'metadata';
			}, MEDIA_DWELL_MS));
		}
	}
}, { rootMargin: '300px 0px' });

const actedNear = new IntersectionObserver((entries) => {
	if (entries.some((e) => e.isIntersecting)) {
		drawMoreActed();
	}
}, { rootMargin: '600px 0px' });

function drawMoreActed() {
	actedDrawn += ACTED_STEP;
	renderHandoffs();
}

async function searchActed() {
	const q = $('#done-filter').value.trim().toLowerCase();
	renderHandoffs();
	if (!q || (state.actedSearch && state.actedSearch.q === q)) {
		return;
	}
	const r = await api('GET', P(`/handoffs?state=acted&acted=${ACTED_SHOWN}&q=${encodeURIComponent(q)}`)).catch(() => null);
	if (r && $('#done-filter').value.trim().toLowerCase() === q) {
		for (const h of r.handoffs) {
			if (!state.handoffs.has(String(h.id))) {
				state.handoffs.set(String(h.id), h);
			}
		}
		state.actedSearch = { q, more: r.actedTotal > r.handoffs.length };
		renderHandoffs();
	}
}

function renderHandoffs() {
	renderNotify();
	handoffsDeferred = false;
	if (!state.project) {
		return;
	}
	const all = [...state.handoffs.values()].map((h) => ({ ...h, state: handoffState(h) }));
	// An edit of a message that a session has read (or that is gone) meanwhile can no longer be saved.
	for (const key of [...state.drafts.keys()].filter((k) => k.endsWith(':edit'))) {
		const h = state.handoffs.get(key.slice(0, -5));
		if (!h || handoffState(h) !== 'answered') {
			state.drafts.delete(key);
		}
	}
	const visible = all.filter((h) => h.visible !== false);
	const byOrder = (a, b) => (a.order || 0) - (b.order || 0) || idCompare(a.id, b.id);
	const waiting = visible.filter((h) => h.state === 'pending').sort(byOrder);
	// A reply card still waiting for its reply has no answer of the user's: it sorts by when it was made, beside its message.
	const sentAt = (h) => h.userUpdatedAt || h.created || '';
	const answered = all.filter((h) => h.state === 'answered').sort((a, b) => (sentAt(a) < sentAt(b) ? 1 : -1));
	const filter = $('#done-filter').value.trim().toLowerCase();
	const matches = (h) => !filter || JSON.stringify([h.id, handoffRef(h), h.title, h.question, h.answer, h.note]).toLowerCase().includes(filter);
	// A search also covers the finished hand-offs the board did not load: searchActed fetches them into state.handoffs.
	const acted = all.filter((h) => h.state === 'acted' && matches(h))
		.sort((a, b) => ((a.ackedAt || '') < (b.ackedAt || '') ? 1 : -1));

	// Chrome's scroll anchoring holds the focused element in place: when the card with the button just pressed (Send,
	// a choice) moves to another section, the page would follow it down to Answered. Let go of the focus first, so the
	// view stays where the user is working.
	const focusCard = document.activeElement && document.activeElement.closest('.card[data-key]');
	if (focusCard) {
		const now = all.find((h) => h.id === focusCard.dataset.key);
		const section = focusCard.closest('#waiting, #answered, #acted');
		const was = section && { waiting: 'pending', answered: 'answered', acted: 'acted' }[section.id];
		if (was && (!now || now.state !== was)) {
			document.activeElement.blur();
		}
	}

	// Waiting: one column per lane (plus "Shared" for items without one), or a single list.
	const wrap = $('#waiting');
	const ls = lanes();
	const groups = ls.length ? [...ls.map((l) => ({ id: l.id, name: l.name })), { id: '', name: 'Shared' }] : [{ id: '', name: '' }];
	const busy = Object.fromEntries(Object.entries(state.project.busy || {}).filter(([, b]) => leaseLive(b)));
	const laneNodes = groups.map((g) => {
		const items = waiting.filter((h) => (ls.length ? (h.lane || '') === g.id || (!g.id && !ls.some((l) => l.id === h.lane)) : true));
		if (ls.length && !g.id && items.length === 0 && !busy.all) {
			return null;
		}
		let lane = wrap.querySelector(`:scope > .lane[data-lane="${CSS.escape(g.id)}"]`);
		if (!lane) {
			lane = el(`<div class="lane" data-lane="${esc(g.id)}">${g.name ? `<h3>${esc(g.name)}</h3>` : ''}<div class="busy" hidden></div><div class="cards"></div></div>`);
		}
		const b = busy[g.id] || (g.id === '' ? busy.all : null);
		const bn = $('.busy', lane);
		bn.hidden = !b;
		const when = b ? [b.since ? `since ${ago(b.since)}` : '', b.expires ? `runs out in ${untilTime(b.expires)}` : ''].filter(Boolean).join(', ') : '';
		bn.textContent = b ? `${b.session ? `Session ${b.session}` : 'A session'} is using this: ${b.text}${when ? ` (${when})` : ''}. Please leave it alone.` : '';
		const cards = $('.cards', lane);
		renderKeyed(cards, items, (h) => h.id, (h) => `${h.version}:${h.state}:${isStaleHandoff(h)}`, renderHandoffCard);
		if (items.length === 0) {
			cards.replaceChildren(el('<div class="none">Nothing waiting.</div>'));
		}
		return lane;
	}).filter(Boolean);
	placeChildren(wrap, laneNodes);
	wrap.classList.toggle('single', !ls.length);
	$('#count-waiting').textContent = waiting.length ? `(${waiting.length})` : '';

	renderKeyed($('#answered'), answered, (h) => h.id, (h) => `${h.version}:${h.state}`, renderHandoffCard);
	if (!answered.length) {
		$('#answered').replaceChildren(el('<div class="none">Nothing waiting to be picked up.</div>'));
	}
	$('#count-answered').textContent = answered.length ? `(${answered.length})` : '';
	const listed = acted.slice(0, ACTED_SHOWN);
	if (actedFor !== `${state.slug} ${filter}`) {
		actedFor = `${state.slug} ${filter}`;
		actedDrawn = ACTED_STEP;
	}
	const shown = $('.done-section').open ? listed.slice(0, actedDrawn) : [];
	renderKeyed($('#acted'), shown, (h) => h.id, (h) => `${h.version}:${h.state}:${h.trimmed ? 'cut' : ''}`, renderHandoffCard);
	const more = $('#acted-more');
	more.hidden = shown.length === 0 || shown.length === listed.length;
	more.textContent = `Show more (${listed.length - shown.length} left)`;
	// Observed afresh each time: the observer only reports changes, and the button may still be near after a short batch.
	actedNear.unobserve(more);
	if (!more.hidden) {
		actedNear.observe(more);
	}
	$('#count-acted').textContent = `(${filter && state.actedSearch && state.actedSearch.q === filter ? `${acted.length}${state.actedSearch.more ? '+' : ''} of ` : ''}${state.actedTotal ?? all.filter((h) => h.state === 'acted').length})`;
}

function statusLine(h) {
	if (h.kind === 'reply' && !h.repliedAt) {
		return `<div class="status-line">${h.holding ? 'The reply itself is still to come' : 'Waiting for a session to reply'}; asked ${ago(h.created)}</div>`;
	}
	if (h.kind === 'message') {
		const edited = h.edited ? ` (edited ${ago(h.edited)})` : '';
		return h.state === 'acted' ? `<div class="status-line ok">Read ${ago(h.ackedAt)}${edited}${h.ackNote ? `: ${esc(h.ackNote)}` : ''}</div>` : `<div class="status-line">Sent ${ago(h.created || h.userUpdatedAt)}${edited}; not read yet, so you can still edit or delete it</div>`;
	}
	if (h.state === 'acted') {
		return `<div class="status-line ok">Picked up ${ago(h.ackedAt)}${h.ackNote ? `: ${esc(h.ackNote)}` : ''}</div><div class="status-line">Changing or clearing this tells the sessions again.</div>`;
	}
	if (h.state === 'answered') {
		return `<div class="status-line">Answered ${ago(h.userUpdatedAt)}; not picked up yet (you can still change or clear it)</div>`;
	}
	if (h.kind === 'steps' && hasAnswer(h)) {
		const steps = (h.steps || []).length;
		const done = (h.steps || []).filter((_, i) => h.stepAnswers && h.stepAnswers[i] && h.stepAnswers[i].state).length;
		// A session acted on it before: a change after that reaches the sessions at once (see inboxOf in server.js).
		const told = h.ackedAt && h.userUpdatedAt > h.ackedAt;
		return `<div class="status-line">Saved: ${done} of ${steps} steps answered. ${told ? 'The sessions are told about this change.' : 'This is sent once every step has an answer.'}</div>`;
	}
	if (h.userUpdatedAt && (!h.ackedAt || h.userUpdatedAt > h.ackedAt)) {
		return `<div class="status-line">You cleared your answer ${ago(h.userUpdatedAt)}; no session has seen that yet</div>`;
	}
	return '';
}

const stepsOpen = new Set(); // step lists the user has opened, kept when a card is drawn again

function renderHandoffCard(h) {
	const n = el(`<article class="card ${h.state} ${h.kind === 'message' ? 'message' : ''}"></article>`);
	const replyCard = h.kind === 'message' && h.reply ? state.handoffs.get(h.reply) : null;
	const meta = [h.kind !== 'choice' ? `<span class="tag">${esc(h.kind)}</span>` : '', h.priority === 'high' ? '<span class="tag high">high priority</span>' : '',
		h.kind === 'message' && h.reply ? `<span class="tag" title="The reply to this message goes on that card">reply on ${esc(replyCard && handoffRef(replyCard) ? handoffRef(replyCard) : h.replyNum ? `H${h.replyNum}` : 'its card')}</span>` : '', h.lane ? `<span class="tag">${esc((lanes().find((l) => l.id === h.lane) || {}).name || h.lane)}</span>` : '',
		h.source ? `<span>${esc(h.source)}</span>` : '', `<span>${esc(ago(h.created))}</span>`,
		h.task ? `<span class="tag">task #${esc(h.task)}</span>` : '', isStaleHandoff(h) ? `<span class="tag stale" title="Waiting on you since ${esc(ago(h.updated || h.created))}">stale</span>` : ''].filter(Boolean).join('');
	const title = esc(h.title || (h.kind === 'message' ? 'Message' : h.question));
	let html = `<h4><button type="button" class="collapse" aria-expanded="true" title="Collapse to the title"></button>${handoffRef(h) ? `<button type="button" class="hid" title="Hand-off ${handoffRef(h)}: click to copy this id, to name it in a message or to a session">${handoffRef(h)}</button>` : ''}<span class="htitle">${title}</span>${h.kind === 'message' && h.question ? `<span class="hshort">${esc(h.question.split('\n').find((l) => l.trim()) || '')}</span>` : ''}</h4><div class="meta">${meta}</div>`;
	if (h.question && h.title) {
		html += `<div class="question">${esc(h.question)}</div>`;
	} else if (h.question && h.kind === 'message') {
		html += `<div class="question">${esc(h.question)}</div>`;
	}
	if (h.kind === 'reply' && !h.repliedAt && h.holding) {
		html += `<div class="holding">A session is on it (${esc(ago(h.holding.at))}): ${esc(h.holding.text)}</div>`;
	}
	if (h.context) {
		html += `<div class="context">${esc(h.context)}</div>`;
	}
	if (h.media && h.media.length) {
		// Videos get wide columns (their controls disappear when narrow) and an Enlarge button; several videos also get
		// a side-by-side comparison, since a click on a video belongs to its own controls.
		const videos = h.media.filter((m) => m.url && mediaKind(m) === 'video').length;
		const images = h.media.filter((m) => m.url && mediaKind(m) === 'image').length;
		const figure = (m) => {
			if (!m.url) {
				return `<figure><div class="none">(media not available)</div>${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`;
			}
			if (mediaKind(m) === 'audio') {
				// Wide, like a video, so the player's controls and time stay usable; no autoplay, so it is silent until played.
				return `<figure class="aud"><audio src="${esc(mediaUrl(m.url))}" controls preload="none"></audio>${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`;
			}
			if (mediaKind(m) === 'video') {
				// Videos start muted (browsers only autoplay muted ones, and a page of them should not blare), so say so and
				// give a one-click unmute; the native mute button is easy to miss and a muted video looks like one with no sound.
				return `<figure class="vid" data-caption="${esc(m.caption)}"><video src="${esc(mediaUrl(m.url))}" muted controls playsinline preload="none"></video><figcaption>${esc(m.caption)}<button type="button" class="unmute" title="Videos start muted. Click to hear this one.">Sound is off: click to unmute</button><button type="button" class="enlarge">Enlarge</button></figcaption></figure>`;
			}
			return `<figure><img src="${esc(mediaUrl(m.url))}" alt="${esc(m.caption)}" loading="lazy">${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`;
		};
		html += `<div class="media${videos || h.media.some((m) => m.url && mediaKind(m) === 'audio') ? ' has-video' : ''}">${h.media.map(figure).join('')}${videos > 1 ? `<button type="button" class="compare">Compare the ${videos} videos side by side</button>` : ''}${images > 1 ? `<button type="button" class="compare-img">Compare the ${images} images${images === 2 ? ' (side by side or with a slider)' : ' side by side'}</button>` : ''}</div>`;
	}
	if (h.trimmed) {
		html += '<button type="button" class="untrim">Some of this was too long to load with the board: show all of it</button>';
	}
	n.innerHTML = html;
	$$('.media video, .media audio', n).forEach((m) => mediaNear.observe(m));
	if (h.trimmed) {
		$('.untrim', n).addEventListener('click', async () => {
			const full = await api('GET', P(`/handoffs/${encodeURIComponent(h.id)}`)).catch((e) => alert(e.message));
			if (full) {
				state.handoffs.set(String(h.id), full);
				renderHandoffs();
			}
		});
	}

	// A reply card with its reply on it is answered like a choice: Got it, and a note to say more.
	const replied = h.kind === 'reply' && h.repliedAt;
	if (h.kind === 'choice' || h.kind === 'look' || replied) {
		const box = el('<div class="choices"></div>');
		for (const c of h.choices || []) {
			const isDefault = h.default && c.label === h.default;
			const b = el(`<button type="button" class="choice${isDefault ? ' default' : ''}${h.answer === c.label ? ' selected' : ''}">${esc(c.label)}${isDefault ? ' <span class="tag default">default</span>' : ''}${c.detail ? `<span class="detail">${esc(c.detail)}</span>` : ''}</button>`);
			// A click is a decision, so it sends now, with the note typed so far.
			b.addEventListener('click', async () => {
				await attachmentsToMedia(state.drafts.get(`${h.id}:replyMedia`) || []);
				answer(h.id, { answer: h.answer === c.label ? null : c.label, ...draftBody(h.id, ['note', 'replyMedia']) }, [`${h.id}:note`, `${h.id}:replyMedia`]);
			});
			box.append(b);
		}
		n.append(box);
		n.append(noteBox(h, 'note', replied ? 'Say more (optional; paste or drop images here too)' : 'Note (optional; paste or drop images here too)'));
	} else if (h.kind === 'text') {
		n.append(noteBox(h, 'answer', 'Your answer'));
		n.append(noteBox(h, 'note', 'Note (optional; paste or drop images here too)'));
	} else if (h.kind === 'steps') {
		const ol = el('<ol class="steps"></ol>');
		(h.steps || []).forEach((s, i) => {
			const a = (h.stepAnswers || {})[i] || {};
			const li = el(`<li class="step"><div class="do">${i + 1}. ${esc(s.do)}</div>${s.expect ? `<div class="expect">Should happen: ${esc(s.expect)}</div>` : ''}<div class="step-buttons"></div></li>`);
			for (const [st, label] of [['good', 'Looks good'], ['blocked', 'Blocked, see notes'], ['work', 'Needs work, see notes']]) {
				const b = el(`<button type="button" class="${a.state === st ? `sel-${st}` : ''}">${label}</button>`);
				b.addEventListener('click', () => answer(h.id, { step: i, state: a.state === st ? null : st, ...draftBody(h.id, [`step:${i}`]) }, [`${h.id}:step:${i}`]));
				$('.step-buttons', li).append(b);
			}
			li.append(noteBox(h, `step:${i}`, 'Notes for this step', a.note || ''));
			ol.append(li);
		});
		// With several waiting, the steps of one not started yet are folded away, so the list can be looked over.
		const fold = el(`<details class="step-fold"><summary>${(h.steps || []).length} step${(h.steps || []).length === 1 ? '' : 's'}</summary></details>`);
		const started = hasAnswer(h) || [...state.drafts.keys()].some((k) => k.startsWith(`${h.id}:`));
		fold.open = started || stepsOpen.has(h.id) || h.state !== 'pending' || localCounts().waiting < 2;
		fold.addEventListener('toggle', () => (fold.open ? stepsOpen.add(h.id) : stepsOpen.delete(h.id)));
		fold.append(ol);
		if ((h.steps || []).length) {
			n.append(fold);
		}
	} else if (h.kind === 'info') {
		const row = el('<div class="actions"><button type="button">Dismiss</button></div>');
		$('button', row).addEventListener('click', () => api('PATCH', P(`/handoffs/${encodeURIComponent(h.id)}`), { visible: false }).catch(alert));
		n.append(row);
	}
	if (['choice', 'look', 'text', 'steps'].includes(h.kind) || replied) {
		// Images pasted or dropped into any of the card's boxes: sent with the reply, shown (and removable) here.
		const strip = el(`<div class="media message-media reply-media" data-h="${esc(h.id)}" hidden></div>`);
		n.append(strip);
		for (const ta of $$('textarea.note', n)) {
			acceptImages(ta, () => replyDraft(h.id), (list) => replyChanged(h.id, list));
		}
		renderAttachments(strip, replyList(h.id), (list) => replyChanged(h.id, list));
		// Typed text is a draft until Send (or Ctrl+Enter): leaving the box does not send it or move the card.
		const row = el(`<div class="actions">${hasAnswer(h) ? '<button type="button" class="clear">Clear answer</button>' : ''}<button type="button" class="primary send-reply" title="Send what you typed (Ctrl+Enter)">Send</button></div>`);
		$('.clear', row)?.addEventListener('click', () => clearAnswer(h));
		$('.send-reply', row).addEventListener('click', () => sendDrafts(h.id));
		n.append(row);
		n.append(el('<div class="unsent" hidden>Not sent yet: it goes to the project once you press Send.</div>'));
	}
	if (h.kind === 'message' && h.state === 'answered') {
		messageEditing(n, h);
	}
	n.insertAdjacentHTML('beforeend', statusLine(h));
	updateUnsent(n, h.id);
	setCollapsed(n, isCollapsed(h.id));
	$('h4', n).addEventListener('click', (e) => {
		// The id copies itself and leaves the card as it is.
		if (e.target.closest('.hid')) {
			copyText(handoffRef(h), e.target.closest('.hid'));
			return;
		}
		// The title row is the toggle; a text selection in it is not a click.
		if (!e.target.closest('.collapse') && String(getSelection())) {
			return;
		}
		const now = !n.classList.contains('collapsed');
		setCollapsed(n, now);
		saveCollapsed(h.id, now);
	});
	return n;
}

// Cards collapsed to their titles, per project, remembered in this browser only (a viewing convenience, not shared).
// Hand-offs are kept by id, tasks as "t:<id>".
function collapsedSet() {
	try {
		const all = JSON.parse(localStorage.getItem('pb.collapsed') || '{}');
		return new Set(all[state.slug] || []);
	} catch {
		return new Set();
	}
}

function isCollapsed(id) {
	return collapsedSet().has(id);
}

function saveCollapsed(id, on) {
	try {
		const all = JSON.parse(localStorage.getItem('pb.collapsed') || '{}');
		const ids = new Set(all[state.slug] || []);
		if (on) {
			ids.add(id);
		} else {
			ids.delete(id);
		}
		// Forget tasks that are gone, so the list does not grow for ever. Old finished hand-offs are not loaded with the
		// board, so for those keep the newest 500 instead.
		const kept = [...ids].filter((x) => !x.startsWith('t:') || state.tasks.has(x.slice(2)));
		const hs = kept.filter((x) => !x.startsWith('t:'));
		all[state.slug] = kept.filter((x) => x.startsWith('t:') || hs.indexOf(x) >= hs.length - 500);
		localStorage.setItem('pb.collapsed', JSON.stringify(all));
	} catch {
		// Storage can be unavailable: the card still collapses until the page is reloaded.
	}
}

function setCollapsed(n, on) {
	n.classList.toggle('collapsed', on);
	const b = $('.collapse', n);
	b.setAttribute('aria-expanded', String(!on));
	b.title = on ? 'Show the whole card' : 'Collapse to the title';
	b.setAttribute('aria-label', b.title);
}

// A message no session has read yet can be changed or deleted. While editing, the draft {text, media} lives in
// state.drafts under "<id>:edit", so a re-render (or a session reading it meanwhile) does not lose it.
function messageEditing(n, h) {
	const key = `${h.id}:edit`;
	const draft = state.drafts.get(key);
	if (!draft) {
		const row = el('<div class="actions"><button type="button" class="delete-message">Delete</button><button type="button" class="edit-message">Edit</button></div>');
		$('.edit-message', row).addEventListener('click', () => {
			state.drafts.set(key, { text: h.question || '', media: savedAttachments(h.media) });
			scheduleRender('handoffs');
			rerenderCard(h.id);
		});
		$('.delete-message', row).addEventListener('click', async () => {
			if (!confirm('Delete this message? It has not been read yet, so no session will ever see it.')) {
				return;
			}
			try {
				await api('DELETE', P(`/handoffs/${encodeURIComponent(h.id)}?ifUnread=1`));
			} catch (e) {
				alert(`Could not delete: ${e.message}`);
			}
		});
		n.append(row);
		return;
	}
	// Hide what was sent; the editor stands in for it.
	for (const x of $$(':scope > .question, :scope > .media', n)) {
		x.hidden = true;
	}
	const ta = el('<textarea class="note" rows="3" placeholder="Message (paste or drop images here too)"></textarea>');
	ta.value = draft.text;
	ta.addEventListener('input', () => {
		draft.text = ta.value;
	});
	const strip = el('<div class="media message-media" hidden></div>');
	const redraw = () => renderAttachments(strip, draft.media, redraw);
	acceptImages(ta, () => draft.media, redraw);
	redraw();
	const row = el('<div class="actions"><button type="button" class="cancel">Cancel</button><button type="button" class="primary save" title="Ctrl+Enter">Save</button></div>');
	const save = async () => {
		$('.save', row).disabled = true;
		try {
			const media = await attachmentsToMedia(draft.media);
			if (!draft.text.trim() && !media.length) {
				alert('A message needs some text or an image. To take it back, use Delete.');
				return;
			}
			await api('POST', P(`/handoffs/${encodeURIComponent(h.id)}/answer`), { text: draft.text.trim(), media });
			state.drafts.delete(key);
			scheduleRender('handoffs');
		} catch (e) {
			alert(`Could not save: ${e.message}`);
			if (/already read/.test(e.message)) {
				state.drafts.delete(key);
				scheduleRender('handoffs');
			}
		} finally {
			$('.save', row).disabled = false;
		}
	};
	$('.save', row).addEventListener('click', save);
	ta.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			save();
		}
	});
	$('.cancel', row).addEventListener('click', () => {
		state.drafts.delete(key);
		rerenderCard(h.id);
	});
	n.append(ta, strip, row);
	setTimeout(() => {
		if (n.isConnected && !n.contains(document.activeElement)) {
			ta.focus();
		}
	});
}

// Draw one hand-off card again now (its version did not change, so renderKeyed would keep it).
function rerenderCard(id) {
	for (const card of $$('.card[data-key]')) {
		if (card.dataset.key === id) {
			card.dataset.ver = '';
		}
	}
	scheduleRender('handoffs');
}

// A hand-off's reply images: the draft list while it differs from what was sent, else (a copy of) the sent ones.
function replyList(id) {
	return state.drafts.get(`${id}:replyMedia`) || savedAttachments((state.handoffs.get(id) || {}).replyMedia);
}
function replyDraft(id) {
	const key = `${id}:replyMedia`;
	if (!state.drafts.has(key)) {
		state.drafts.set(key, replyList(id));
	}
	return state.drafts.get(key);
}
// `list` changed (image added, uploaded, failed or removed): keep it as the draft unless it is back to what was sent.
function replyChanged(id, list) {
	const key = `${id}:replyMedia`;
	const h = state.handoffs.get(id);
	const sig = (l) => l.map((m) => `${m.url}|${m.name}`).join('\n');
	const sent = sig(savedAttachments(h && h.replyMedia));
	if (!list.some((m) => !m.url) && sig(list) === sent) {
		state.drafts.delete(key);
	} else {
		state.drafts.set(key, list);
	}
	for (const strip of $$('.reply-media')) {
		if (strip.dataset.h === id) {
			renderAttachments(strip, replyList(id), (l) => replyChanged(id, l));
			const card = strip.closest('.card');
			if (card) {
				updateUnsent(card, id);
			}
		}
	}
}

function draftKeys(id) {
	return [...state.drafts.keys()].filter((k) => k.startsWith(`${id}:`));
}

// The unsent text for some of a hand-off's fields, as answer-call fields.
function draftBody(id, fields) {
	const body = {};
	for (const f of fields) {
		const key = `${id}:${f}`;
		if (state.drafts.has(key)) {
			const v = state.drafts.get(key);
			if (f === 'replyMedia') {
				body.replyMedia = v.filter((m) => m.url).map((m) => ({ url: m.url, kind: m.kind || 'image', caption: m.name }));
			} else {
				body[f.startsWith('step:') ? 'note' : f] = v;
			}
		}
	}
	return body;
}

function updateUnsent(card, id) {
	const dirty = draftKeys(id).length > 0;
	const send = $('.send-reply', card);
	if (send) {
		send.disabled = !dirty;
	}
	const hint = $('.unsent', card);
	if (hint) {
		hint.hidden = !dirty;
	}
	card.classList.toggle('has-unsent', dirty);
}

// Send every unsent box of a hand-off: answer and note in one call, each step's notes in its own.
async function sendDrafts(id) {
	await attachmentsToMedia(state.drafts.get(`${id}:replyMedia`) || []);
	const keys = draftKeys(id).filter((k) => !k.endsWith(':edit'));
	if (!keys.length) {
		return;
	}
	const fields = keys.map((k) => k.slice(id.length + 1));
	const plain = fields.filter((f) => !f.startsWith('step:'));
	if (plain.length && !(await answer(id, draftBody(id, plain), plain.map((f) => `${id}:${f}`)))) {
		return;
	}
	for (const f of fields.filter((x) => x.startsWith('step:'))) {
		if (!(await answer(id, { step: Number(f.slice(5)), ...draftBody(id, [f]) }, [`${id}:${f}`]))) {
			return;
		}
	}
}

// A note/answer textarea. What is typed stays a draft (kept across re-renders) until the card's Send, Ctrl+Enter, or a
// choice/step button sends it; typing it back to what was sent drops the draft.
function noteBox(h, field, placeholder, current) {
	const key = `${h.id}:${field}`;
	const saved = String(current ?? (field === 'answer' ? h.answer : h.note) ?? '');
	const ta = el(`<textarea class="note" rows="${field === 'answer' ? 3 : 2}" placeholder="${esc(placeholder)}"></textarea>`);
	ta.value = state.drafts.has(key) ? state.drafts.get(key) : saved;
	ta.addEventListener('input', () => {
		if (ta.value === saved) {
			state.drafts.delete(key);
		} else {
			state.drafts.set(key, ta.value);
		}
		const card = ta.closest('.card');
		if (card) {
			updateUnsent(card, h.id);
		}
	});
	ta.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			sendDrafts(h.id);
		}
	});
	return ta;
}

function clearAnswer(h) {
	if (!confirm('Clear your answer and notes on this hand-off? It goes back to Waiting, and the sessions are told.')) {
		return;
	}
	for (const key of [...state.drafts.keys()]) {
		if (key.startsWith(`${h.id}:`)) {
			state.drafts.delete(key);
		}
	}
	answer(h.id, { clear: true });
}

// Send an answer; the drafts it carried are dropped once it is saved (and kept, to try again, if it is not).
async function answer(id, body, sentDrafts = []) {
	const sent = sentDrafts.map((k) => [k, state.drafts.get(k)]);
	try {
		await api('POST', P(`/handoffs/${encodeURIComponent(id)}/answer`), body);
	} catch (e) {
		alert(`Could not send: ${e.message}`);
		return false;
	}
	for (const [k, v] of sent) {
		if (state.drafts.get(k) === v) {
			state.drafts.delete(k); // unless more was typed while it was sending
		}
	}
	for (const card of $$('.card[data-key]')) {
		if (card.dataset.key === id) {
			updateUnsent(card, id);
		}
	}
	scheduleRender('handoffs');
	return true;
}

function renderTasks() {
	if (!state.project) {
		return;
	}
	const filter = $('#task-filter').value.trim().toLowerCase();
	const tasks = [...state.tasks.values()].filter((t) => !filter || `${t.id} ${t.title} ${t.owner} ${t.state} ${t.branch} ${t.waitingOn || ''}`.toLowerCase().includes(filter));
	for (const col of $$('.column')) {
		const status = col.dataset.status;
		let items = tasks.filter((t) => t.status === status);
		if (status === 'todo') {
			items.sort((a, b) => idCompare(a.id, b.id));
		} else {
			items.sort((a, b) => ((a.updated || '') < (b.updated || '') ? 1 : -1));
		}
		$('.count', col).textContent = `(${items.length})`;
		const more = $('.more', col);
		if (more) {
			const limit = 60;
			more.hidden = state.showAllDone || items.length <= limit || !!filter;
			more.textContent = `Show all ${items.length}`;
			if (!state.showAllDone && !filter) {
				items = items.slice(0, limit);
			}
		}
		renderKeyed($('.col-cards', col), items, (t) => String(t.id), (t) => `${t.version}:${neededBy(t).map((w) => w.from).join(',')}:${isStaleTask(t)}:${leaseLive(t.claim) ? t.claim.session : ''}`, renderTaskCard);
		if (!items.length) {
			$('.col-cards', col).replaceChildren(el('<div class="none">None.</div>'));
		}
	}
	renderOlder();
	renderHeader();
}

// Older finished tasks (archived on the server) are not loaded with the board; this box asks the server for matches,
// the same way the finished hand-offs' search does. Results sit under the column and are not added to the board.
async function searchOlder() {
	const q = $('#older-filter').value.trim();
	if (!q) {
		state.olderTasks = null;
		renderOlder();
		return;
	}
	if (state.olderTasks && state.olderTasks.q === q) {
		return;
	}
	const r = await api('GET', P(`/tasks?meta=1&q=${encodeURIComponent(q)}`)).catch(() => null);
	if (r && $('#older-filter').value.trim() === q) {
		state.olderTasks = { q, tasks: r.tasks.filter((t) => !state.tasks.has(String(t.id))).sort((a, b) => ((a.updated || '') < (b.updated || '') ? 1 : -1)) };
		renderOlder();
	}
}

function renderOlder() {
	const box = $('.older');
	const n = state.archivedTasks || 0;
	// Shown while there is something archived or a search is open, so it is there when needed and absent when not.
	box.hidden = !n && !state.olderTasks;
	$('#older-filter').placeholder = `Search ${n} older done task${n === 1 ? '' : 's'}`;
	const r = state.olderTasks;
	const shown = r ? r.tasks.slice(0, 50) : [];
	const cards = $('.older-cards', box);
	renderKeyed(cards, shown, (t) => String(t.id), (t) => `${t.version}`, renderTaskCard);
	if (r && !shown.length) {
		cards.replaceChildren(el('<div class="none">No older task matches.</div>'));
	} else if (r && r.tasks.length > shown.length) {
		cards.append(el(`<div class="none">${r.tasks.length - shown.length} more: search for something narrower.</div>`));
	}
}

function neededBy(t) {
	return state.neededBy[String(t.id)] || [];
}

function renderTaskCard(t) {
	// Finished work stays listed in the drawer; the card tag is for what someone is still waiting on.
	const from = t.status === 'done' ? [] : [...new Set(neededBy(t).map((w) => w.from))];
	const waitsOn = t.status === 'waiting' && t.waitingOn ? `<span class="tag waiting-on" title="What this waits on">${esc(t.waitingOn)}</span>` : '';
	const sub = t.parent !== undefined ? `<span class="tag" title="A subtask of #${esc(t.parent)}">under #${esc(t.parent)}</span>` : '';
	const needed = from.length ? `<span class="tag needed" title="${esc(neededBy(t).map((w) => `${w.from}${w.why ? `: ${w.why}` : ''}`).join('\n'))}">needed by ${esc(from.join(', '))}</span>` : '';
	const held = leaseLive(t.claim) ? `<span class="tag claim" title="Claimed by ${esc(t.claim.session)}, runs out in ${esc(untilTime(t.claim.expires))}">held by ${esc(t.claim.session)}</span>` : '';
	const stale = isStaleTask(t) ? `<span class="tag stale" title="Active, but nothing has changed for ${esc(ago(t.updated))}">stale</span>` : '';
	const n = el(`<div class="task" tabindex="0">
		<div class="thead"><button type="button" class="collapse" aria-expanded="true" title="Collapse to the title"></button><span class="tid">#${esc(t.id)}</span><span class="ttitle">${esc(t.title)}</span></div>
		<div class="tmeta"><span class="state" title="${esc(t.state)}">${esc(t.state || t.status)}</span>${t.owner ? `<span>${esc(t.owner)}</span>` : ''}<span>${esc(ago(t.updated))}</span>${sub}${needed}${waitsOn}${held}${stale}</div>
	</div>`);
	const key = `t:${t.id}`;
	setCollapsed(n, isCollapsed(key));
	$('.collapse', n).addEventListener('click', (e) => {
		// Folds the card; a click anywhere else on it still opens the task.
		e.stopPropagation();
		const now = !n.classList.contains('collapsed');
		setCollapsed(n, now);
		saveCollapsed(key, now);
	});
	const open = () => openTask(String(t.id));
	n.addEventListener('click', open);
	n.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && e.target === n) {
			open();
		}
	});
	return n;
}

// How many log entries the task panel shows before "Show earlier entries".
const LOG_SHOWN = 20;

const COLUMN_NAMES = { todo: 'Not started', active: 'Being worked on', waiting: 'Waiting on a person', done: 'Complete' };

// The task panel's list of related tasks, each a link that opens that task: its parent, its subtasks, and what it blocks,
// is blocked by or relates to. Worked out from the tasks the page already holds, so it stays right as they change; a
// task that is gone shows as its bare number.
function taskLinksHtml(t) {
	const all = [...state.tasks.values()];
	const id = String(t.id);
	const item = (x, rel) => {
		const known = state.tasks.get(String(x));
		return `<li><a class="task-link" href="#" data-task="${esc(x)}">#${esc(x)} ${known ? esc(known.title) : ''}</a>${known ? `<span class="lstatus">${esc(COLUMN_NAMES[known.status] || '')}</span>` : ''}${rel ? `<span class="lstatus">${esc(rel)}</span>` : ''}</li>`;
	};
	const groups = [
		['Part of', t.parent !== undefined ? [item(t.parent)] : []],
		['Subtasks', all.filter((x) => x.parent !== undefined && String(x.parent) === id).map((x) => item(x.id))],
		['Blocks', (t.links || []).filter((l) => l.rel === 'blocks').map((l) => item(l.id))],
		['Blocked by', all.filter((x) => (x.links || []).some((l) => l.rel === 'blocks' && String(l.id) === id)).map((x) => item(x.id))],
		['Related', [...(t.links || []).filter((l) => l.rel !== 'blocks').map((l) => String(l.id)),
			...all.filter((x) => (x.links || []).some((l) => l.rel !== 'blocks' && String(l.id) === id)).map((x) => String(x.id))]
			.filter((x, i, a) => a.indexOf(x) === i).map((x) => item(x))],
	].filter(([, rows]) => rows.length);
	return groups.length ? `<div class="task-links">${groups.map(([name, rows]) => `<h3>${esc(name)}</h3><ul>${rows.join('')}</ul>`).join('')}</div>` : '';
}

// What a waiting task waits for: the hand-offs about it that are still open, each a link to its card.
function waitingForHtml(t) {
	if (t.status !== 'waiting') {
		return '';
	}
	const open = [...state.handoffs.values()].filter((h) => String(h.task ?? '') === String(t.id) && handoffState(h) === 'pending');
	return `<div class="waiting-for"><strong>Waiting for</strong> ${open.length ? open.map((h) => `<button type="button" class="link" data-handoff="${esc(h.id)}">${esc(`${handoffRef(h)} ${h.title || h.question || ''}`.trim())}</button>`).join('') : `<span>${esc(t.waitingOn || 'No hand-off is attached. The details and log below may say.')}</span>`}</div>`;
}

function showHandoff(id) {
	closeDrawer();
	state.tab = 'handoffs';
	renderTabs();
	setHash();
	const card = $(`#tab-handoffs .card[data-key="${CSS.escape(id)}"]`);
	if (card) {
		card.scrollIntoView({ block: 'start' });
		$('button', card)?.focus({ preventScroll: true });
	}
}

let drawerFrom = null; // what had the focus when the drawer opened, to give it back

async function openTask(id, refresh = false) {
	state.openTask = id;
	if (!refresh) {
		state.logAll = false;
		state.logHidden = false;
	}
	let t = state.tasks.get(id);
	if (!t || t.body === undefined || refresh) {
		try {
			// hidden=1: the page gets the hidden log entries too, so they can be shown again or unhidden.
			t = await api('GET', P(`/tasks/${encodeURIComponent(id)}?hidden=1`));
			// A task from the older-tasks search is not put on the board: it would sit in the done column until a reload.
			if (state.tasks.has(id)) {
				state.tasks.set(id, t);
			}
		} catch (e) {
			alert(e.message);
			return;
		}
	}
	const drawer = $('#drawer');
	$('#drawer-title').textContent = `#${t.id} ${t.title}`;
	const kv = [['Column', COLUMN_NAMES[t.status]], ['State', t.state], ['Waiting on', t.status === 'waiting' ? t.waitingOn : ''], ['Owner', t.owner], ['Claimed', t.claimed], ['Held by', leaseLive(t.claim) ? `${t.claim.session} (runs out in ${untilTime(t.claim.expires)})` : ''],
		['Branch', t.branch], ['Results', t.results], ['Needs', t.needs], ['Needed by', neededBy(t).map((w) => `${w.from}${w.until !== 'done' ? ` (until ${w.until})` : ''}${w.why ? `: ${w.why}` : ''} (checked ${ago(w.lastCheck)})`).join('\n')],
		['File', t.file], ['Updated', t.updated ? `${new Date(t.updated).toLocaleString()} (${ago(t.updated)})` : '']]
		.filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
	const entries = t.log || [];
	const hiddenCount = entries.filter((l) => l.hidden).length;
	// Hidden entries stay in the file but are out of the way; a long log shows its newest entries, the summary above it
	// standing in for the rest.
	const shownEntries = entries.filter((l) => state.logHidden || !l.hidden);
	const cutAt = state.logAll ? 0 : Math.max(0, shownEntries.length - LOG_SHOWN);
	const log = shownEntries.slice(cutAt).map((l) => `<div class="logrow${l.hidden ? ' is-hidden' : ''}" data-entry="${esc(l.id || '')}"><span class="logtext">${esc(new Date(l.at).toLocaleString())} &middot; ${esc(who(l.by))}: ${esc(l.text)}${l.edited ? ` <span class="hint">(edited ${esc(ago(l.edited))})</span>` : ''}${l.hidden ? ' <span class="hint">(hidden)</span>' : ''}</span>${l.id ? `<span class="logact"><button type="button" class="link" data-act="edit">edit</button><button type="button" class="link" data-act="hide">${l.hidden ? 'unhide' : 'hide'}</button><button type="button" class="link" data-act="remove">remove</button></span>` : ''}</div>`).join('');
	const logTools = [cutAt ? `<button type="button" class="link" id="log-earlier">Show ${cutAt} earlier entr${cutAt === 1 ? 'y' : 'ies'}</button>` : '',
		hiddenCount ? `<button type="button" class="link" id="log-hidden">${state.logHidden ? 'Hide' : 'Show'} ${hiddenCount} hidden entr${hiddenCount === 1 ? 'y' : 'ies'}</button>` : ''].filter(Boolean).join(' ');
	const summary = `<div class="summary"><div class="summary-head"><strong>Summary</strong> <button type="button" class="link" id="edit-summary">${t.summary ? 'edit' : 'add a summary'}</button></div>${t.summary ? `<div class="md">${md(t.summary)}</div>` : '<p class="hint">Where it stands, what was decided, what is left: read before the log.</p>'}</div>`;
	$('#drawer-body').innerHTML = `${waitingForHtml(t)}<dl class="kv">${kv}</dl>${taskLinksHtml(t)}
		<div class="edit-row"><input name="state" value="${esc(t.state)}" aria-label="State"><button type="button" id="save-state">Set state</button>
		<select id="set-status" aria-label="Column"><option value="">Column from state</option><option value="todo">Not started</option><option value="active">Being worked on</option><option value="waiting">Waiting on a person</option><option value="done">Complete</option></select></div>
		${summary}
		<div class="md">${t.body ? md(t.body) : '<p class="hint">No details.</p>'}</div>
		${log || logTools ? `<h3>Log</h3><div class="log">${logTools ? `<div class="logtools">${logTools}</div>` : ''}${log}</div>` : ''}`;
	for (const b of $$('button[data-handoff]', drawer)) {
		b.addEventListener('click', () => showHandoff(b.dataset.handoff));
	}
	$('#set-status').value = t.statusLocked ? t.status : '';
	const taskUrl = P(`/tasks/${encodeURIComponent(t.id)}`);
	const again = () => openTask(id, true);
	$('#edit-summary').addEventListener('click', () => {
		const box = $('.summary', drawer);
		const ta = el('<textarea class="note" rows="5" aria-label="Summary"></textarea>');
		ta.value = t.summary || '';
		const save = el('<button type="button">Save summary</button>');
		const cancel = el('<button type="button">Cancel</button>');
		box.replaceChildren(el('<strong>Summary</strong>'), ta, el('<div class="edit-row"></div>'));
		$('.edit-row', box).append(save, cancel);
		ta.focus();
		save.addEventListener('click', () => api('PATCH', taskUrl, { summary: ta.value }).then(again).catch((e) => alert(e.message)));
		cancel.addEventListener('click', again);
	});
	if ($('#log-earlier')) {
		$('#log-earlier').addEventListener('click', () => {
			state.logAll = true;
			again();
		});
	}
	if ($('#log-hidden')) {
		$('#log-hidden').addEventListener('click', () => {
			state.logHidden = !state.logHidden;
			again();
		});
	}
	for (const row of $$('.logrow', drawer)) {
		const entryUrl = `${taskUrl}/log/${encodeURIComponent(row.dataset.entry)}`;
		const entry = entries.find((l) => l.id === row.dataset.entry);
		for (const b of $$('button[data-act]', row)) {
			b.addEventListener('click', () => {
				const act = b.dataset.act;
				if (act === 'remove') {
					if (confirm('Remove this log entry for good? Hide keeps it.')) {
						api('DELETE', entryUrl).then(again).catch((e) => alert(e.message));
					}
				} else if (act === 'hide') {
					api('PATCH', entryUrl, { hidden: !entry.hidden }).then(again).catch((e) => alert(e.message));
				} else {
					const ta = el('<textarea class="note" rows="3" aria-label="Log entry"></textarea>');
					ta.value = entry.text;
					const save = el('<button type="button">Save</button>');
					const cancel = el('<button type="button">Cancel</button>');
					row.replaceChildren(ta, save, cancel);
					ta.focus();
					save.addEventListener('click', () => api('PATCH', entryUrl, { text: ta.value }).then(again).catch((e) => alert(e.message)));
					cancel.addEventListener('click', again);
				}
			});
		}
	}
	for (const a of $$('a.task-link', drawer)) {
		a.addEventListener('click', (e) => {
			e.preventDefault();
			openTask(a.dataset.task);
		});
	}
	$('#save-state').addEventListener('click', () => {
		const body = { state: $('input[name="state"]', drawer).value };
		const st = $('#set-status').value;
		if (st) {
			body.status = st;
		} else {
			body.statusLocked = false;
		}
		api('PATCH', P(`/tasks/${encodeURIComponent(t.id)}`), body).catch((e) => alert(e.message));
	});
	if (drawer.hidden) {
		drawerFrom = document.activeElement;
		drawer.hidden = false;
		drawer.focus();
	}
}

function closeDrawer() {
	const within = $('#drawer').contains(document.activeElement);
	$('#drawer').hidden = true;
	state.openTask = null;
	if (within && drawerFrom && drawerFrom.isConnected) {
		drawerFrom.focus();
	}
}

// ---------------------------------------------------------------------------------------------------------------
// Settings, adding projects and tasks

// The project the settings form was filled in for, and what it held. Saving goes to that project, never to whichever
// one is selected by then, and sends only what was edited.
let settingsFor = null;
let settingsBase = null;

function openSettings() {
	const p = state.project;
	// state.slug moves on the moment another project is picked, but state.project only once it has loaded: in that
	// gap the form would hold one project's values under the other's address.
	if (!p || p.slug !== state.slug) {
		return false;
	}
	const f = $('#settings-form');
	f.name.value = p.name;
	f.path.value = p.path || '';
	f.description.value = p.description || '';
	f.maxSubagents.innerHTML = Array.from({ length: 11 }, (_, i) => `<option value="${i}">${i}${i === 0 ? ' (none)' : ''}</option>`).join('');
	f.maxSubagents.value = String(p.maxSubagents);
	f.workerCalls.value = p.workerBudget.calls;
	f.workerContext.value = p.workerBudget.context;
	f.lanes.value = (p.lanes || []).map((l) => l.name).join(', ');
	f.banner.value = p.banner || '';
	f.conventions.value = p.conventions || '';
	f.handover.value = (p.handover && p.handover.text) || '';
	$('#onboard-url').textContent = `${location.origin}${BASE}/onboard/${p.slug}`;
	$('#new-key').hidden = true; // a key shown earlier is not shown again
	renderKeys().catch(() => {});
	settingsFor = p.slug;
	settingsBase = settingsValues(f);
	$('#settings').showModal();
	return true;
}

function settingsValues(f) {
	return { name: f.name.value, path: f.path.value, description: f.description.value, maxSubagents: Number(f.maxSubagents.value), workerCalls: f.workerCalls.value, workerContext: f.workerContext.value, banner: f.banner.value,
		conventions: f.conventions.value, handover: f.handover.value };
}

async function saveSettings() {
	const f = $('#settings-form');
	const slug = settingsFor;
	if (!slug || !settingsBase) {
		throw new Error('The settings form is not open for a project: open it again.');
	}
	const now = settingsValues(f);
	const body = { slug };
	for (const k of Object.keys(now)) {
		if (now[k] !== settingsBase[k]) {
			body[k] = now[k];
		}
	}
	if (body.workerCalls !== undefined || body.workerContext !== undefined) {
		body.workerBudget = { calls: body.workerCalls, context: body.workerContext };
		delete body.workerCalls;
		delete body.workerContext;
	}
	const lanesText = f.lanes.value.split(',').map((s) => s.trim()).filter(Boolean);
	const known = state.slug === slug ? state.project : state.projects.find((p) => p.slug === slug);
	const prev = ((known && known.lanes) || []).map((l) => l.name).join(',');
	if (lanesText.join(',') !== prev) {
		body.lanes = lanesText;
	}
	settingsFor = null;
	const saved = await api('PATCH', `/api/projects/${encodeURIComponent(slug)}`, body);
	if (state.slug === slug) {
		state.project = saved;
	}
	await loadProjects();
	renderAll();
}

async function init() {
	for (const n of $$('.enrol-url')) {
		n.textContent = `${location.origin}${BASE}/enrol`;
	}
	for (const b of $$('.copy-enrol')) {
		b.addEventListener('click', () => copyText(`${location.origin}${BASE}/enrol`, b));
	}
	await renderSignInOut().catch(() => {});
	await loadProjects();
	const r = routeFromHash();
	let stored = null;
	try {
		stored = { slug: localStorage.getItem('pb.project'), tab: localStorage.getItem('pb.tab') };
	} catch {
		stored = {};
	}
	state.tab = r.tab || stored.tab || 'handoffs';
	if (!TABS.includes(state.tab)) {
		state.tab = 'handoffs';
	}
	const slug = [r.slug, stored.slug].find((s) => s && state.projects.some((p) => p.slug === s)) || (state.projects.filter((p) => !p.archived)[0] && state.projects[0].slug);
	renderTabs();
	if (!slug) {
		$('#tab-handoffs').hidden = true;
		$('#empty').hidden = false;
		$('#empty').innerHTML = `No projects yet. Add one from the menu, or give a session <code>${esc(location.origin + BASE)}/enrol</code>.`;
		return;
	}
	await selectProject(slug);
	if (state.tab === 'docs' && r.docId) {
		await openDoc(r.docId);
	}
	if (state.tab === 'resources' && r.docId) {
		await shelfGo(r.docId);
	}
}

$('#project').addEventListener('change', (e) => {
	if (e.target.value === '__add') {
		e.target.value = state.slug || '';
		$('#add-project').showModal();
		return;
	}
	selectProject(e.target.value).catch((err) => alert(err.message));
});
for (const b of $$('.tab')) {
	b.addEventListener('click', () => {
		if (state.tab === 'docs' && b.dataset.tab !== 'docs' && !leaveEditor()) {
			return;
		}
		state.tab = b.dataset.tab;
		setHash();
		renderTabs();
	});
}
// Below 1100 px the header tools (Rules, Access, settings...) live behind one menu button.
function setMenu(open) {
	document.body.classList.toggle('menu-open', open);
	$('#menu-btn').setAttribute('aria-expanded', String(open));
}
$('#menu-btn').addEventListener('click', (e) => {
	e.stopPropagation();
	setMenu(!document.body.classList.contains('menu-open'));
});
document.addEventListener('click', (e) => {
	if (document.body.classList.contains('menu-open') && (!e.target.closest('#tools-menu') || e.target.closest('#tools-menu button'))) {
		setMenu(false);
	}
});
document.addEventListener('keydown', (e) => {
	if (e.key === 'Escape' && document.body.classList.contains('menu-open')) {
		setMenu(false);
		$('#menu-btn').focus();
	}
});
$('#open-settings').addEventListener('click', () => {
	if (!openSettings()) {
		return; // the project is still loading
	}
	$('#danger-zone').hidden = state.slug === 'project-boards';
	$('#archive-project').textContent = state.project.archived ? 'Restore project' : 'Archive project';
});

async function setArchived(archived) {
	await api('POST', P(archived ? '/archive' : '/unarchive'), {});
	state.project = await api('GET', P());
	await loadProjects();
	renderHeader();
	renderHandoffs();
}
$('#archive-project').addEventListener('click', () => {
	$('#settings').close();
	setArchived(!state.project.archived).catch((err) => alert(err.message));
});
$('#restore-project').addEventListener('click', () => setArchived(false).catch((err) => alert(err.message)));
$('#open-delete-project').addEventListener('click', () => {
	const n = (count, word) => `${count || 0} ${word}${count === 1 ? '' : 's'}`;
	$('#delete-project-name').textContent = state.project.name;
	$('#delete-project-counts').textContent = `${n(state.tasks.size, 'task')}, ${n([...state.handoffs.values()].filter((h) => handoffState(h) !== 'acted').length + (state.actedTotal || 0), 'hand-off')}, ${n(state.docs.size, 'doc')} and ${n(state.reports.size, 'report')}`;
	$('#delete-project-slug').textContent = state.slug;
	$('#delete-project-form').confirm.value = '';
	$('#delete-project-confirm').disabled = true;
	$('#settings').close();
	$('#delete-project').showModal();
});
$('#delete-project-form').confirm.addEventListener('input', (e) => {
	$('#delete-project-confirm').disabled = e.target.value !== state.slug;
});
$('#delete-project-form').addEventListener('submit', async (e) => {
	if (e.submitter && e.submitter.value === 'delete') {
		const confirm = e.target.confirm.value;
		e.preventDefault();
		try {
			await api('DELETE', P(), { confirm });
			$('#delete-project').close();
			await projectGone();
		} catch (err) {
			alert(err.message);
		}
	}
});

// ---------------------------------------------------------------------------------------------------------------
// Reports: what builds out in the world sent in on an ingest key, and the keys themselves

const REPORT_STATUS = { new: 'New', kept: 'Kept', done: 'Done' };

function reportWhere(r) {
	return [r.app, r.version, r.platform].filter(Boolean).join(' · ');
}

function renderReports() {
	renderReportList();
	renderReportPane();
}

function renderReportList() {
	const filter = $('#report-filter').value.trim().toLowerCase();
	const status = $('#report-status').value;
	const list = [...state.reports.values()]
		.filter((r) => (!status || r.status === status) && (!filter || `${r.id} ${r.title} ${r.kind} ${r.summary} ${reportWhere(r)} ${r.contact}`.toLowerCase().includes(filter)))
		.sort((a, b) => String(b.id).localeCompare(String(a.id)));
	const open = state.report && state.report.id;
	const nodes = list.map((r) => {
		const n = el(`<button type="button" class="doc-item${r.id === open ? ' active' : ''}">
			<span class="doc-title">${esc(r.title)}</span>
			<span class="doc-meta">${r.status === 'new' ? '<span class="tag needed">new</span>' : `<span class="tag">${esc(REPORT_STATUS[r.status] || r.status)}</span>`}<span class="tag">${esc(r.kind)}</span><span>${esc(ago(r.received))}${reportWhere(r) ? ` · ${esc(reportWhere(r))}` : ''}</span></span>
		</button>`);
		n.addEventListener('click', () => openReport(r.id));
		return n;
	});
	const none = state.reports.size
		? 'No report matches.'
		: 'No reports yet. A build out in the world sends them with an ingest key (Project settings &gt; Ingest keys): crash reports, diagnostics, a tester’s notes.';
	$('#report-list').replaceChildren(...(nodes.length ? nodes : [el(`<div class="none">${none}</div>`)]));
}

async function openReport(id) {
	try {
		state.report = await api('GET', P(`/reports/${encodeURIComponent(id)}`));
	} catch (e) {
		state.report = null;
		alert(e.message);
	}
	state.tab = 'reports';
	setHash();
	renderTabs();
	renderReports();
}

function renderReportPane() {
	const pane = $('#report-pane');
	if (!state.report) {
		pane.replaceChildren(el('<div class="none doc-empty">Pick a report on the left.<br>Reports come from builds out in the world (crash reports, diagnostics, a tester’s notes). They arrive on an ingest key, which can only add reports to this project and can read nothing. Sessions read them with <code>pb reports</code>.</div>'));
		return;
	}
	const r = state.report;
	const rows = [['Received', `${new Date(r.received).toLocaleString()} (${ago(r.received)})`], ['Kind', r.kind], ['App', [r.app, r.version].filter(Boolean).join(' ')],
		['Platform', r.platform], ['Contact', r.contact], ['Key', `${r.key ? r.key.name : ''}`], ['From', r.from], ['Size', `${Math.ceil((r.size || 0) / 1024)} KB`]]
		.filter(([, v]) => v).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
	const head = el(`<div class="doc-head">
		<div class="doc-head-text"><h2>${esc(r.title)}</h2>
			<div class="doc-meta"><span class="tag">${esc(REPORT_STATUS[r.status] || r.status)}</span><span>${esc(r.id)}</span></div>
			${r.summary ? `<div class="hint">${esc(r.summary)}</div>` : ''}
		</div>
		<div class="doc-actions">
			${r.status === 'done' ? '<button type="button" data-ract="new">Mark unread</button>' : '<button type="button" data-ract="done">Mark done</button>'}
			${r.status === 'kept' ? '' : '<button type="button" data-ract="keep">Keep</button>'}
			<button type="button" data-ract="task">Make a task</button>
			<button type="button" data-ract="copy">Copy JSON</button>
			<button type="button" data-ract="delete">Delete</button>
		</div>
	</div>`);
	const parts = [head, el(`<table class="access-table report-fields">${rows}</table>`)];
	if (r.text) {
		parts.push(el(`<pre class="report-text">${esc(r.text)}</pre>`));
	}
	if (r.data !== null && r.data !== undefined) {
		parts.push(el(`<pre class="report-text">${esc(JSON.stringify(r.data, null, 2))}</pre>`));
	}
	pane.replaceChildren(...parts);
	pane.onclick = (e) => {
		const act = e.target.closest('[data-ract]');
		if (act) {
			reportAction(act.dataset.ract).catch((err) => alert(err.message));
		}
	};
}

async function reportAction(act) {
	const r = state.report;
	const path = P(`/reports/${encodeURIComponent(r.id)}`);
	if (act === 'done' || act === 'keep' || act === 'new') {
		await api('PATCH', path, { status: act });
		state.report = { ...r, status: act };
		renderReports();
	} else if (act === 'copy') {
		copyText(JSON.stringify(r, null, 2));
	} else if (act === 'task') {
		const title = prompt('Task title:', r.title);
		if (title) {
			const t = await api('POST', P('/tasks'), { title, state: 'open', body: `From report ${r.id} (${reportWhere(r)})\n\n${r.summary || ''}\n\n${r.text || ''}` });
			await api('PATCH', path, { status: 'done' });
			state.tab = 'tasks';
			setHash();
			renderTabs();
			openTask(String(t.id));
		}
	} else if (act === 'delete') {
		if (confirm('Delete this report? This cannot be undone.')) {
			await api('DELETE', path);
			state.report = null;
			renderReports();
		}
	}
}

$('#report-filter').addEventListener('input', debounce(renderReportList, 100));
$('#report-status').addEventListener('change', renderReportList);

// Ingest keys, in Project settings: made and rotated here, and by a session with pb key new.
async function renderKeys() {
	const box = $('#keys-table');
	try {
		const r = await api('GET', P('/keys'));
		const rows = r.keys.map((k) => {
			const tr = el(`<tr><td>${esc(k.name)}${k.disabled ? ' <span class="tag">off</span>' : ''}</td><td>${k.count || 0} sent</td><td>${esc(k.lastUsed ? ago(k.lastUsed) : 'never used')}</td>
				<td><button type="button" data-kact="rotate">Rotate</button> <button type="button" data-kact="${k.disabled ? 'enable' : 'disable'}">${k.disabled ? 'Turn on' : 'Turn off'}</button> <button type="button" data-kact="revoke" class="danger">Revoke</button></td></tr>`);
			tr.addEventListener('click', (e) => {
				const b = e.target.closest('[data-kact]');
				if (b) {
					keyAction(b.dataset.kact, k).catch((err) => alert(err.message));
				}
			});
			return tr;
		});
		box.replaceChildren(el('<tr><th>Name</th><th>Reports</th><th>Last used</th><th></th></tr>'), ...rows);
		if (!r.keys.length) {
			box.append(el(`<tr><td colspan="4" class="none">No keys yet. A build sends reports to <code>${esc(r.url)}</code>, up to ${Math.round(r.maxBytes / 1024)} KB each.</td></tr>`));
		}
	} catch (e) {
		box.replaceChildren(el(`<tr><td class="none">${esc(e.message)}</td></tr>`));
	}
}

function showNewKey(k) {
	const box = $('#new-key');
	box.replaceChildren(el('<div>Copy it now; it is never shown again. It belongs in the build’s environment or your secret store, not in the repo.</div>'),
		el(`<code>${esc(k.key)}</code>`),
		el(`<div class="hint">It can only add reports to this project: <code>POST ${esc(k.url)}</code> with <code>Authorization: Bearer &lt;key&gt;</code>.</div>`));
	box.hidden = false;
}

async function keyAction(act, k) {
	if (act === 'rotate') {
		if (confirm(`Rotate "${k.name}"? Whatever is sending with the old key stops working at once.`)) {
			const made = await api('POST', P(`/keys/${encodeURIComponent(k.id)}/rotate`), {});
			await renderKeys();
			showNewKey(made);
		}
	} else if (act === 'revoke') {
		if (confirm(`Revoke "${k.name}"? It can never be used again.`)) {
			await api('DELETE', P(`/keys/${encodeURIComponent(k.id)}`));
			await renderKeys();
		}
	} else if (act === 'disable' || act === 'enable') {
		await api('PATCH', P(`/keys/${encodeURIComponent(k.id)}`), { disabled: act === 'disable' });
		await renderKeys();
	}
}

$('#make-key').addEventListener('click', async () => {
	try {
		const made = await api('POST', P('/keys'), { name: $('#key-name').value.trim() || undefined });
		$('#key-name').value = '';
		await renderKeys();
		showNewKey(made);
	} catch (e) {
		alert(e.message);
	}
});

// ---------------------------------------------------------------------------------------------------------------
// Docs: the list, the viewer (any version), the editor, history and share links

const DOC_FORMATS = ['markdown', 'html', 'svg', 'json', 'csv', 'code', 'text'];

function docRawUrl(id, version) {
	return BASE + P(`/docs/${encodeURIComponent(id)}/raw?version=${version}`);
}

function byWhom(actor) {
	return actor === 'user' ? 'you' : who(actor);
}

// The user edited it and no session has read it since (pb inbox lists these).
function unseenBySession(d) {
	return d.userUpdatedAt && (!d.seenAt || d.userUpdatedAt > d.seenAt);
}

function renderDocs() {
	renderDocList();
	renderDocPane();
}

function renderDocList() {
	const filter = $('#doc-filter').value.trim().toLowerCase();
	const docs = [...state.docs.values()].filter((d) => !filter || `${d.id} ${d.title} ${d.summary} ${(d.tags || []).join(' ')}`.toLowerCase().includes(filter))
		.sort((a, b) => (a.updated < b.updated ? 1 : -1));
	const open = state.doc && state.doc.id;
	const nodes = docs.map((d) => {
		const n = el(`<button type="button" class="doc-item${d.id === open ? ' active' : ''}">
			<span class="doc-title">${esc(d.title)}</span>
			<span class="doc-meta"><span class="tag">${esc(d.format === 'code' && d.language ? d.language : d.format)}</span>${(d.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}${d.share ? '<span class="tag shared">shared</span>' : ''}${unseenBySession(d) ? '<span class="tag needed">Your edit has not been read yet</span>' : ''}<span>v${d.version} · ${esc(ago(d.updated))} · ${esc(byWhom(d.updatedBy))}</span></span>
		</button>`);
		n.addEventListener('click', () => openDoc(d.id));
		return n;
	});
	$('#doc-list').replaceChildren(...(nodes.length ? nodes : [el(`<div class="none">${state.docs.size ? 'No doc matches.' : 'No docs yet. Make one with New doc; sessions add them with <code>pb doc put &lt;file&gt;</code>.'}</div>`)]));
}

async function openDoc(id, version = null) {
	if (!leaveEditor()) {
		return;
	}
	state.docEdit = null;
	try {
		const rec = await api('GET', P(`/docs/${encodeURIComponent(id)}${version ? `?version=${version}` : ''}`));
		state.doc = { id, version, record: rec };
	} catch (e) {
		state.doc = null;
		alert(e.message);
	}
	state.tab = 'docs';
	setHash();
	renderTabs();
	renderDocs();
}

// A live event for a doc: refresh what is shown, but never under an open editor (say so instead).
function docChanged(id, ev) {
	if (!state.doc || state.doc.id !== id) {
		return;
	}
	if (ev.action === 'delete') {
		if (state.docEdit) {
			state.docEdit.conflict = 'deleted';
			showEditConflict();
		} else {
			state.doc = null;
			renderDocPane();
		}
		return;
	}
	if (state.docEdit) {
		// Our own save's echo can arrive before its answer does.
		if (!state.docEdit.saving && ev.record.version !== state.docEdit.baseVersion) {
			state.docEdit.conflict = ev.record;
			showEditConflict();
		}
		return;
	}
	if (!state.doc.version) {
		openDoc(id);
	}
}

function renderDocPane() {
	const pane = $('#doc-pane');
	if (state.docEdit) {
		return; // the editor stays as the user left it
	}
	if (!state.doc) {
		pane.replaceChildren(el(`<div class="none doc-empty">Pick a doc on the left, or make one with <strong>New doc</strong>.<br>Docs are documents for this project: specs, reports, notes, diagrams (SVG), pages (HTML), data (JSON, CSV). Sessions write them with <code>pb doc put</code>; you can edit them here and present or share them.</div>`));
		return;
	}
	const d = state.doc.record;
	const latest = state.docs.get(state.doc.id) || d;
	const signedIn = state.me && state.me.signedIn && state.me.kind === 'session';
	const head = el(`<div class="doc-head">
		<div class="doc-head-text"><h2>${esc(d.title)}</h2>
			<div class="doc-meta"><span class="tag">${esc(d.format === 'code' && d.language ? d.language : d.format)}</span>${(d.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}<span>version ${d.version} · ${esc(ago(d.updated))} by ${esc(byWhom(d.updatedBy))} · ${Math.ceil((d.size || 0) / 1024)} KB</span></div>
			${d.summary ? `<div class="hint">${esc(d.summary)}</div>` : ''}
		</div>
		<div class="doc-actions">
			<button type="button" data-act="edit">Edit</button>
			<a class="button" href="${BASE}/d/${encodeURIComponent(state.slug)}/${encodeURIComponent(d.id)}" target="_blank" rel="noopener">Present</a>
			<a class="button" href="${esc(docRawUrl(d.id, d.version))}" target="_blank" rel="noopener">Raw</a>
			<button type="button" data-act="history">History</button>
			${signedIn ? `<button type="button" data-act="share">${latest.share ? 'Shared' : 'Share'}</button>` : ''}
			<button type="button" data-act="delete">Delete</button>
		</div>
	</div>`);
	const parts = [head];
	if (d.old) {
		const banner = el(`<div class="doc-banner">You are looking at version ${d.version}; the latest is ${d.latest}. <button type="button" data-act="latest">Back to the latest</button> <button type="button" data-act="restore">Restore this version</button></div>`);
		parts.push(banner);
	}
	if (latest.share) {
		parts.push(el(`<div class="doc-banner share">Anyone with this link can read it, without signing in: <code>${esc(location.origin + BASE)}/s/${esc(latest.share)}</code> <button type="button" data-act="copy-share">Copy</button> <button type="button" data-act="unshare">Stop sharing</button></div>`));
	}
	parts.push(el(`<div class="doc-body format-${esc(d.format)}">${renderDoc(d, docRawUrl(d.id, d.version))}</div>`));
	pane.replaceChildren(...parts);
	pane.onclick = (e) => {
		const act = e.target.closest('[data-act]');
		if (act) {
			docAction(act.dataset.act).catch((err) => alert(err.message));
		}
	};
}

async function docAction(act) {
	const d = state.doc.record;
	const id = state.doc.id;
	if (act === 'edit') {
		const latest = d.old ? await api('GET', P(`/docs/${encodeURIComponent(id)}`)) : d;
		startEdit(latest);
	} else if (act === 'history') {
		await showDocHistory(id);
	} else if (act === 'latest') {
		await openDoc(id);
	} else if (act === 'restore') {
		await api('PUT', P(`/docs/${encodeURIComponent(id)}`), { title: d.title, format: d.format, language: d.language, content: d.content, note: `restored version ${d.version}` });
		await openDoc(id);
	} else if (act === 'share') {
		const latest = state.docs.get(id);
		if (!latest.share) {
			await api('POST', P(`/docs/${encodeURIComponent(id)}/share`));
		}
	} else if (act === 'copy-share') {
		copyText(`${location.origin}${BASE}/s/${state.docs.get(id).share}`);
	} else if (act === 'unshare') {
		await api('DELETE', P(`/docs/${encodeURIComponent(id)}/share`));
	} else if (act === 'delete') {
		if (confirm(`Delete "${d.title}" and its history? This cannot be undone.`)) {
			await api('DELETE', P(`/docs/${encodeURIComponent(id)}`));
			state.doc = null;
			setHash();
			renderDocs();
		}
	}
}

async function showDocHistory(id) {
	const list = await api('GET', P(`/docs/${encodeURIComponent(id)}/history`));
	$('#doc-history-title').textContent = `History: ${state.docs.get(id).title}`;
	const rows = list.map((h) => {
		const tr = el(`<tr><td>v${h.version}</td><td>${esc(new Date(h.at).toLocaleString())} (${esc(ago(h.at))})</td><td>${esc(byWhom(h.by))}</td><td>${esc(h.note || '')}</td><td>${Math.ceil(h.size / 1024)} KB</td><td><button type="button">View</button></td></tr>`);
		$('button', tr).addEventListener('click', () => {
			$('#doc-history').close();
			openDoc(id, h.version);
		});
		return tr;
	});
	$('#doc-history-table').replaceChildren(el('<tr><th>Version</th><th>Saved</th><th>By</th><th>Note</th><th>Size</th><th></th></tr>'), ...rows);
	$('#doc-history').showModal();
}

function startEdit(rec) {
	state.docEdit = { id: rec ? rec.id : null, baseVersion: rec ? rec.version : null, dirty: false, conflict: null };
	const r = rec || { title: '', format: 'markdown', language: '', tags: [], content: '' };
	const pane = $('#doc-pane');
	pane.onclick = null;
	const form = el(`<form class="doc-edit">
		<div class="edit-grid">
			<label>Title <input name="title" required value="${esc(r.title)}"></label>
			<label>Format <select name="format">${DOC_FORMATS.map((f) => `<option${f === r.format ? ' selected' : ''}>${f}</option>`).join('')}</select></label>
			<label class="lang">Language <input name="language" value="${esc(r.language || '')}" placeholder="e.g. gdscript"></label>
			<label>Tags <input name="tags" value="${esc((r.tags || []).join(', '))}" placeholder="comma separated"></label>
		</div>
		<div class="edit-conflict" hidden></div>
		<div class="edit-split"><textarea name="content" spellcheck="false"></textarea><div class="doc-preview doc-body" hidden></div></div>
		<div class="edit-bar">
			<input name="note" placeholder="What changed (optional, kept in the history)">
			<label class="inline"><input type="checkbox" name="preview"> Preview</label>
			<span class="spacer"></span>
			<button type="button" data-act="cancel">Cancel</button>
			<button type="submit" class="primary">${rec ? 'Save' : 'Create'}</button>
		</div>
	</form>`);
	form.content.value = r.content || '';
	const syncLang = () => {
		$('.lang', form).hidden = form.format.value !== 'code';
	};
	syncLang();
	const preview = debounce(() => {
		const box = $('.doc-preview', form);
		box.hidden = !form.preview.checked;
		if (!form.preview.checked) {
			return;
		}
		const doc = { title: form.title.value, format: form.format.value, language: form.language.value, content: form.content.value };
		if (doc.format === 'html') {
			// srcdoc in a sandbox without allow-same-origin: an opaque origin, like the saved doc's frame.
			box.replaceChildren(el('<iframe class="doc-frame" sandbox="allow-scripts allow-popups allow-forms allow-modals"></iframe>'));
			$('iframe', box).srcdoc = doc.content;
		} else if (doc.format === 'svg') {
			box.innerHTML = `<div class="doc-svg"><img alt="" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(doc.content)}"></div>`;
		} else {
			box.innerHTML = renderDoc(doc, '');
		}
	}, 250);
	form.addEventListener('input', () => {
		state.docEdit.dirty = true;
		preview();
	});
	form.format.addEventListener('change', syncLang);
	form.preview.addEventListener('change', preview);
	form.content.addEventListener('keydown', (e) => {
		if (e.key === 'Tab' && !e.shiftKey) {
			e.preventDefault();
			form.content.setRangeText('\t', form.content.selectionStart, form.content.selectionEnd, 'end');
			state.docEdit.dirty = true;
		}
		if (e.key === 's' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			form.requestSubmit();
		}
	});
	$('[data-act="cancel"]', form).addEventListener('click', () => {
		if (state.docEdit.dirty && !confirm('Discard your changes?')) {
			return;
		}
		state.docEdit = null;
		renderDocPane();
	});
	form.addEventListener('submit', (e) => {
		e.preventDefault();
		saveDoc(form, false).catch((err) => alert(err.message));
	});
	pane.replaceChildren(form);
	form.content.focus();
}

function editorFields(form) {
	return {
		title: form.title.value.trim(), format: form.format.value, language: form.format.value === 'code' ? form.language.value.trim() : '',
		tags: form.tags.value.split(',').map((t) => t.trim()).filter(Boolean), content: form.content.value, note: form.note.value.trim() || undefined,
	};
}

async function saveDoc(form, overwrite) {
	const body = editorFields(form);
	const ed = state.docEdit;
	let rec;
	ed.saving = true;
	try {
		if (ed.id) {
			rec = await api('PUT', P(`/docs/${encodeURIComponent(ed.id)}`), { ...body, ifVersion: overwrite ? undefined : ed.baseVersion });
		} else {
			rec = await api('POST', P('/docs'), body);
		}
	} catch (e) {
		ed.saving = false;
		if (e.status === 409 && ed.id) {
			ed.conflict = (await api('GET', P(`/docs/${encodeURIComponent(ed.id)}`)).catch(() => 'deleted'));
			showEditConflict();
			return;
		}
		throw e;
	}
	state.docEdit = null;
	state.docs.set(rec.id, (({ content: _c, ...m }) => m)(rec));
	await openDoc(rec.id);
}

// Someone else saved (or deleted) the doc while it was open in the editor: keep the user's text, offer the choices.
function showEditConflict() {
	const form = $('#doc-pane form.doc-edit');
	const ed = state.docEdit;
	if (!form || !ed || !ed.conflict) {
		return;
	}
	const box = $('.edit-conflict', form);
	if (ed.conflict === 'deleted') {
		box.innerHTML = 'This doc was deleted while you were editing. <button type="button" data-c="recreate">Save mine as a new doc</button>';
	} else {
		box.innerHTML = `${esc(byWhom(ed.conflict.updatedBy))} saved version ${ed.conflict.version} while you were editing version ${ed.baseVersion}. Your text is still here. <button type="button" data-c="overwrite">Save mine over theirs</button> <button type="button" data-c="theirs">Discard mine, load theirs</button>`;
	}
	box.hidden = false;
	box.onclick = async (e) => {
		const c = e.target.dataset.c;
		try {
			if (c === 'overwrite') {
				await saveDoc(form, true);
			} else if (c === 'theirs') {
				state.docEdit = null;
				await openDoc(ed.id);
			} else if (c === 'recreate') {
				ed.id = null;
				await saveDoc(form, false);
			}
		} catch (err) {
			alert(err.message);
		}
	};
}

// True when it is fine to leave the editor (nothing unsaved, or the user said to discard it).
function leaveEditor() {
	if (!state.docEdit || !state.docEdit.dirty) {
		return true;
	}
	if (confirm('You have unsaved changes to this doc. Discard them?')) {
		state.docEdit = null;
		return true;
	}
	return false;
}

$('#new-doc').addEventListener('click', () => {
	if (!leaveEditor()) {
		return;
	}
	state.doc = null;
	setHash();
	startEdit(null);
});
$('#doc-filter').addEventListener('input', debounce(renderDocList, 150));
window.addEventListener('beforeunload', (e) => {
	// Also unsent hand-off text and an unsent message: neither is saved anywhere until it is sent.
	if ((state.docEdit && state.docEdit.dirty) || state.drafts.size || $('#message-text').value.trim() || messageMedia.length) {
		e.preventDefault();
	}
});

// ---------------------------------------------------------------------------------------------------------------
// Access: signing in and out, the login mode, app tokens and browser sessions

let updateInfo = null;

// Fills the Updates dialog, and marks the button when there is something new.
async function checkUpdates(force) {
	updateInfo = await api('GET', `/api/update${force ? '?force=1' : ''}`);
	const u = updateInfo;
	$('#open-updates').textContent = u.available ? 'Update available' : 'Updates';
	$('#updates-summary').textContent = u.available ? `Version ${u.latest} is available. This server is on ${u.current}.` : `This server is up to date (${u.current}).`;
	$('#updates-notes').hidden = !u.available;
	$('#updates-notes').textContent = u.notes;
	$('#updates-install').hidden = !u.available || !u.mode;
	const detail = $('#updates-detail');
	const failed = u.status && u.status.state === 'failed' && u.status.version === u.latest;
	detail.hidden = !(failed || (u.available && !u.mode));
	detail.textContent = failed ? `The last try failed${u.status.error ? `: ${u.status.error}` : '; see the server log'}.` : 'This server is not set up to update from the page. Rerun its install command.';
}

// The progress bar: pct null shows it moving without a value (a step whose length is not known).
function showUpdateProgress(pct, text) {
	const box = $('#updates-progress');
	box.hidden = pct === undefined;
	const bar = $('progress', box);
	if (pct === null || pct === undefined) {
		bar.removeAttribute('value');
	} else {
		bar.value = Math.max(0, Math.min(100, pct));
	}
	$('.hint', box).textContent = text || '';
}

const MB = (n) => (n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
// Where an update is, as [percent or null, words]: download is most of the bar, then the short steps, then the restart.
function updateStage(u, version) {
	const p = u && u.progress && u.progress.version === version ? u.progress : null;
	if (!p) {
		// The systemd installer only says it is running.
		return u && u.status && u.status.state === 'running' && u.status.version === version ? [null, 'Installing...'] : [2, 'Starting...'];
	}
	switch (p.step) {
		case 'downloading':
			return p.total ? [5 + (75 * p.done) / p.total, `Downloading ${MB(p.done)} of ${MB(p.total)}`] : [null, `Downloading ${MB(p.done || 0)}`];
		case 'verifying':
			return [82, 'Checking the download'];
		case 'unpacking':
			return [86, 'Unpacking'];
		case 'installing':
			return [90, 'Installing the new files'];
		case 'restarting':
			return [95, 'Restarting the server'];
		default:
			return [3, 'Starting...'];
	}
}

async function installUpdate() {
	const version = updateInfo.latest;
	if (!confirm(`Update this server to ${version}? It will restart, and open pages reconnect by themselves.`)) {
		return;
	}
	const b = $('#updates-install');
	// Nothing else to press while it runs: a check would redraw the dialog over the progress.
	b.disabled = true;
	$('#updates-check').disabled = true;
	try {
		const started = new Date().toISOString();
		await api('POST', '/api/update', { version });
		$('#updates-summary').textContent = `Updating to ${version}...`;
		$('#updates-notes').hidden = true;
		showUpdateProgress(2, 'Starting...');
		const deadline = Date.now() + 600000;
		let gone = false; // the old server has stopped answering: it is restarting
		while (Date.now() < deadline) {
			await new Promise((r) => setTimeout(r, 1000));
			const h = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => null);
			if (h && h.version === version) {
				showUpdateProgress(100, `Updated to ${version}. Reloading...`);
				await new Promise((r) => setTimeout(r, 600));
				location.reload();
				return;
			}
			if (!h) {
				gone = true;
				showUpdateProgress(97, 'Restarting the server');
				continue;
			}
			const now = await api('GET', '/api/update').catch(() => null);
			if (!gone) {
				showUpdateProgress(...updateStage(now, version));
			}
			if (now && now.status && now.status.state === 'failed' && now.status.version === version && now.status.at > started) {
				await checkUpdates(false);
				$('#updates-summary').textContent = `The update to ${version} failed. This server is still on ${now.current}.`;
				showUpdateProgress(undefined);
				return;
			}
		}
		$('#updates-summary').textContent = 'The update has not finished. Check the server log.';
		showUpdateProgress(undefined);
	} catch (e) {
		$('#updates-summary').textContent = `Could not update: ${e.message}`;
		showUpdateProgress(undefined);
	} finally {
		b.disabled = false;
		$('#updates-check').disabled = false;
	}
}

async function renderSignInOut() {
	const me = await api('GET', '/api/auth/me');
	state.me = me;
	const b = $('#sign-in-out');
	b.hidden = me.mode === 'off';
	b.textContent = me.signedIn && me.kind === 'session' ? 'Sign out' : 'Sign in';
	$('#open-updates').hidden = !(me.signedIn && me.kind === 'session');
	if (!$('#open-updates').hidden) {
		checkUpdates(false).catch(() => {});
	}
	return me;
}

$('#sign-in-out').addEventListener('click', async () => {
	if (state.me && state.me.signedIn && state.me.kind === 'session') {
		await api('POST', '/api/auth/logout').catch(() => {});
		location.href = state.me.mode === 'required' ? `${BASE}/login` : location.href;
		await renderSignInOut();
	} else {
		location.href = `${BASE}/login?next=${encodeURIComponent(location.pathname)}${location.hash}`;
	}
});

function credentialRow(cells, rec, current) {
	const tr = document.createElement('tr');
	tr.className = current ? 'current' : '';
	for (const c of cells) {
		const td = document.createElement('td');
		td.textContent = c;
		tr.append(td);
	}
	const td = document.createElement('td');
	const b = el('<button type="button">Revoke</button>');
	b.addEventListener('click', async () => {
		try {
			await api('DELETE', `/api/auth/tokens/${encodeURIComponent(rec.id)}`);
			if (current) {
				location.href = `${BASE}/login`;
				return;
			}
			await openAccess();
		} catch (e) {
			alert(e.message);
		}
	});
	td.append(b);
	tr.append(td);
	return tr;
}

function headRow(names) {
	return el(`<tr>${names.map((n) => `<th>${esc(n)}</th>`).join('')}<th></th></tr>`);
}

async function openAccess() {
	const me = await renderSignInOut();
	const signedIn = me.signedIn && me.kind === 'session';
	$('#access-signed-out').hidden = signedIn;
	$('#access-body').hidden = !signedIn;
	$('#install-cmd').textContent = `curl -fsSL ${location.origin}${BASE}/install | sh`;
	$('#password-cmd').textContent = me.setPassword;
	const f = $('#access-form');
	f.mode.value = me.mode;
	f.mode.disabled = me.pinned;
	$('#access-mode-note').textContent = me.pinned ? 'Pinned by PB_AUTH in the server\'s environment.' : me.passwordSet ? '' : 'Set a password before requiring logins.';
	if (signedIn) {
		const c = await api('GET', '/api/auth/tokens');
		const when = (iso) => (iso ? ago(iso) : 'never');
		// Limited tokens (for a hook or CI) say what they may do; the rest are full, as pb login makes them.
		$('#tokens-table').replaceChildren(headRow(['Name', 'Machine', 'Project', 'Access', 'Last used', 'From', 'Made']),
			...c.tokens.map((t) => credentialRow([t.name, t.machine, t.onlyProject ? `only ${t.onlyProject}` : t.project, t.scopes ? t.scopes.join(', ') : 'full', when(t.lastUsed), t.lastIp, `${when(t.created)}${t.via === 'page' ? ' (on the page)' : ''}`], t, false)));
		if (!c.tokens.length) {
			$('#tokens-table').append(el('<tr><td colspan="8" class="none">No apps signed in yet.</td></tr>'));
		}
		$('#sessions-table').replaceChildren(headRow(['Browser', 'Last used', 'From', 'Signed in']),
			...c.sessions.map((s) => credentialRow([`${s.current ? 'this browser: ' : ''}${(s.agent || '').replace(/^Mozilla\/5\.0 /, '').slice(0, 70)}`, when(s.lastUsed), s.lastIp, when(s.created)], s, s.current)));
	}
	$('#new-token').hidden = true;
	if (!$('#access').open) {
		$('#access').showModal();
	}
}

$('#open-access').addEventListener('click', () => openAccess().catch((e) => alert(e.message)));
$('#access-form').mode.addEventListener('change', async (e) => {
	const m = e.target.value;
	if (m === 'off' && !confirm('Turn logins off? Anyone who can reach the board could then read and change everything.')) {
		e.target.value = state.me.mode;
		return;
	}
	try {
		await api('PATCH', '/api/auth/settings', { mode: m });
		await openAccess();
	} catch (err) {
		alert(err.message);
		e.target.value = state.me.mode;
	}
});
$('#token-access').addEventListener('change', () => {
	const limited = $('#token-access').value === 'limited';
	$('#token-scopes').hidden = !limited;
	$('#token-project').hidden = !limited;
	$('#token-project').replaceChildren(el('<option value="">all projects</option>'), ...state.projects.filter((p) => !p.archived).map((p) => {
		const o = el('<option></option>');
		o.value = p.slug;
		o.textContent = `only ${p.slug}`;
		return o;
	}));
});
$('#make-token').addEventListener('click', async () => {
	try {
		const body = { name: $('#token-name').value.trim() || undefined };
		if ($('#token-access').value === 'limited') {
			body.scopes = [...$('#token-scopes').querySelectorAll('input:checked')].map((i) => i.value);
			if (!body.scopes.length) {
				alert('Tick at least one thing the token may do, or choose Full access.');
				return;
			}
			body.project = $('#token-project').value || undefined;
		}
		const t = await api('POST', '/api/auth/tokens', body);
		await openAccess();
		const box = $('#new-token');
		box.replaceChildren(el('<div>Copy it now; it is not shown again. Use it as <code>PB_TOKEN</code> for pb, or the header <code>Authorization: Bearer &lt;token&gt;</code>.</div>'),
			el(`<code>${esc(t.token)}</code>`));
		box.hidden = false;
		$('#token-name').value = '';
	} catch (e) {
		alert(e.message);
	}
});

async function openRules() {
	const r = await api('GET', '/api/rules');
	const list = $('#rules-list');
	list.replaceChildren(...r.rules.map((x) => ruleBox(x.text)));
	$('#rules').showModal();
}

function ruleBox(text) {
	const ta = el('<textarea rows="3"></textarea>');
	ta.value = text;
	return ta;
}

$('#open-updates').addEventListener('click', () => {
	$('#updates').showModal();
	checkUpdates(true).catch((e) => {
		$('#updates-summary').textContent = e.message;
	});
});
$('#updates-check').addEventListener('click', () => checkUpdates(true).catch((e) => {
	$('#updates-summary').textContent = e.message;
}));
$('#updates-install').addEventListener('click', installUpdate);
$('#open-rules').addEventListener('click', () => openRules().catch((e) => alert(e.message)));
$('#add-rule').addEventListener('click', () => {
	const ta = ruleBox('');
	$('#rules-list').append(ta);
	ta.focus();
});
$('#rules-form').addEventListener('submit', (e) => {
	if (e.submitter && e.submitter.value === 'save') {
		api('PUT', '/api/rules', { rules: $$('#rules-list textarea').map((t) => t.value) }).catch((err) => alert(err.message));
	}
});
$('#settings-form').addEventListener('submit', (e) => {
	if (e.submitter && e.submitter.value === 'save') {
		saveSettings().catch((err) => alert(err.message));
	}
});
$('#copy-onboard').addEventListener('click', (e) => copyText($('#onboard-url').textContent, e.currentTarget));

// navigator.clipboard needs a secure context, which a plain-http LAN address is not: fall back to execCommand.
function copyText(text, button) {
	const done = () => {
		if (button) {
			const old = button.textContent;
			button.textContent = 'Copied';
			setTimeout(() => (button.textContent = old), 1200);
		}
	};
	if (navigator.clipboard && window.isSecureContext) {
		navigator.clipboard.writeText(text).then(done, () => legacyCopy(text) && done());
		return;
	}
	if (legacyCopy(text)) {
		done();
	} else {
		prompt('Copy this:', text);
	}
}

function legacyCopy(text) {
	const ta = document.createElement('textarea');
	ta.value = text;
	ta.style.position = 'fixed';
	ta.style.opacity = '0';
	document.body.append(ta);
	ta.select();
	let ok = false;
	try {
		ok = document.execCommand('copy');
	} catch {
		ok = false;
	}
	ta.remove();
	return ok;
}
$('#add-project-form').addEventListener('submit', async (e) => {
	if (!e.submitter || e.submitter.value !== 'add') {
		return;
	}
	const f = e.target;
	try {
		await api('POST', '/api/projects', { slug: f.slug.value.trim(), name: f.name.value.trim(), path: f.path.value.trim() });
		await loadProjects();
		await selectProject(f.slug.value.trim());
		f.reset();
	} catch (err) {
		alert(err.message);
	}
});
$('#add-task').addEventListener('click', () => $('#add-task-dialog').showModal());
$('#add-task-form').addEventListener('submit', async (e) => {
	if (!e.submitter || e.submitter.value !== 'add') {
		return;
	}
	const f = e.target;
	try {
		await api('POST', P('/tasks'), { title: f.title.value.trim(), state: f.state.value.trim() || 'open', body: f.body.value, source: 'added on the board' });
		f.reset();
	} catch (err) {
		alert(err.message);
	}
});
// Images pasted or dropped into a box upload straight away (POST media) and go with what is sent as its media. Used by
// the message box, hand-off replies and editing a message. Each entry: {name, preview, url (once uploaded), promise}.
const messageMedia = [];
let mediaSeq = 0;

async function uploadMedia(file, name) {
	const res = await fetch(`${BASE}${P(`/media?name=${encodeURIComponent(name)}`)}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/octet-stream', 'X-PB-Actor': 'user' },
		body: file,
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		throw new Error(data.error || `${res.status}`);
	}
	return data.url;
}

// Sent media as attachment entries (already uploaded).
function savedAttachments(media) {
	return (media || []).filter((m) => m.url).map((m) => ({ name: m.caption || m.url.split('/').pop(), preview: mediaUrl(m.url), url: m.url, kind: m.kind || 'image' }));
}

// Attachment entries as media to send; waits for uploads first (failed ones drop out of the list).
async function attachmentsToMedia(list) {
	await Promise.all(list.map((m) => m.promise).filter(Boolean));
	return list.filter((m) => m.url).map((m) => ({ url: m.url, kind: m.kind || 'image', caption: m.name }));
}

// Upload image files into `list`; onChange(list) runs on every change (added, uploaded, failed). Returns how many were
// images.
function addImages(list, files, onChange) {
	const images = [...files].filter((f) => f && f.type.startsWith('image/'));
	for (const file of images) {
		const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '');
		// Pasted screenshots are all called "image.png"; give each its own name.
		const name = file.name && file.name !== 'image.png' ? file.name : `pasted-${Date.now().toString(36)}-${++mediaSeq}.${ext}`;
		const m = { name, preview: URL.createObjectURL(file), url: null, kind: 'image' };
		m.promise = uploadMedia(file, name).then((url) => {
			m.url = url;
			delete m.promise;
			onChange(list);
		}, (err) => {
			const i = list.indexOf(m);
			if (i >= 0) {
				list.splice(i, 1);
			}
			onChange(list);
			alert(`Could not upload ${name}: ${err.message}`);
		});
		list.push(m);
	}
	if (images.length) {
		onChange(list);
	}
	return images.length;
}

// Thumbnails of `list` in `box`, each with a label that can be renamed (it goes with the image as its caption, e.g.
// "Before" and "After") and a remove button.
function renderAttachments(box, list, onChange) {
	box.hidden = list.length === 0;
	// An upload finishing redraws the strip; keep the label being typed in focused, with its caret.
	const active = box.contains(document.activeElement) && document.activeElement.matches('input.caption') ? document.activeElement : null;
	const keep = active ? { i: Number(active.dataset.i), s: active.selectionStart, e: active.selectionEnd } : null;
	box.replaceChildren(...list.map((m, i) => {
		const f = el(`<figure class="${m.url ? '' : 'uploading'}"><img src="${esc(m.preview)}" alt="${esc(m.name)}"><figcaption><input class="caption" data-i="${i}" maxlength="200" title="Label for this image (sent with it as its caption)" aria-label="Label for this image"><span class="hint">${m.url ? '' : 'Uploading…'}</span></figcaption><button type="button" class="remove" title="Remove this image" aria-label="Remove this image">&times;</button></figure>`);
		const input = $('input.caption', f);
		input.value = m.name;
		input.addEventListener('input', () => {
			m.name = input.value;
		});
		input.addEventListener('change', () => {
			m.name = input.value.trim() || m.name;
			onChange(list);
		});
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				input.blur();
			}
		});
		$('.remove', f).addEventListener('click', () => {
			const i2 = list.indexOf(m);
			if (i2 >= 0) {
				list.splice(i2, 1);
				onChange(list);
			}
		});
		return f;
	}));
	if (keep) {
		const again = box.querySelector(`input.caption[data-i="${keep.i}"]`);
		if (again) {
			again.focus();
			again.setSelectionRange(keep.s, keep.e);
		}
	}
}

// Put words in at the caret (over any selection), spaced from what is around them. execCommand, so Ctrl+Z takes them out
// again and the box's own input listeners run; setRangeText where a browser refuses it.
function insertAtCaret(ta, words) {
	const before = ta.value.slice(0, ta.selectionStart);
	const after = ta.value.slice(ta.selectionEnd);
	const text = `${before && !/\s$/.test(before) ? ' ' : ''}${words}${/^\s/.test(after) ? '' : ' '}`;
	if (!document.execCommand('insertText', false, text)) {
		ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
		ta.dispatchEvent(new Event('input', { bubbles: true }));
	}
}

// Paste and drop images into a textarea; getList() gives the list to add to. A pasted image's filename also
// goes in at the caret, so the words around it can say which image they mean.
function acceptImages(ta, getList, onChange) {
	ta.addEventListener('paste', (e) => {
		const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file').map((i) => i.getAsFile());
		const added = addImages(getList(), files, onChange);
		if (added) {
			// Text pasted along with an image (some apps put both on the clipboard) still goes in.
			const text = e.clipboardData.getData('text/plain');
			if (!text) {
				e.preventDefault();
			}
			// A file manager's text is often the file's name or path already: not twice.
			const fresh = getList().slice(-added).map((m) => m.name).filter((name) => !text.includes(name));
			if (fresh.length) {
				insertAtCaret(ta, fresh.join(' '));
			}
		}
	});
	ta.addEventListener('dragover', (e) => {
		if ([...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file')) {
			e.preventDefault();
			ta.classList.add('dragging');
		}
	});
	ta.addEventListener('dragleave', () => ta.classList.remove('dragging'));
	ta.addEventListener('drop', (e) => {
		ta.classList.remove('dragging');
		if (e.dataTransfer?.files?.length) {
			e.preventDefault();
			addImages(getList(), e.dataTransfer.files, onChange);
		}
	});
}

function renderMessageMedia() {
	renderAttachments($('#message-media'), messageMedia, renderMessageMedia);
}
acceptImages($('#message-text'), () => messageMedia, renderMessageMedia);
$('#message-text').addEventListener('keydown', (e) => {
	if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
		e.preventDefault();
		if (!$('#message-send').disabled) {
			$('#message-send').click();
		}
	}
});

$('#message-send').addEventListener('click', async (e) => {
	const button = e.currentTarget;
	const ta = $('#message-text');
	if (!ta.value.trim() && !messageMedia.length) {
		return;
	}
	button.disabled = true;
	try {
		const media = await attachmentsToMedia(messageMedia);
		if (!ta.value.trim() && !media.length) {
			return;
		}
		await api('POST', P('/message'), { text: ta.value.trim(), media, reply: $('#message-reply').checked, ...($('#message-high').checked ? { priority: 'high' } : {}) });
		ta.value = '';
		// Per message, so the next one is not high priority (or owed a reply) by accident.
		$('#message-reply').checked = false;
		$('#message-high').checked = false;
		for (const m of messageMedia.splice(0)) {
			URL.revokeObjectURL(m.preview);
		}
		renderMessageMedia();
	} catch (err) {
		alert(err.message);
	} finally {
		button.disabled = false;
	}
});
$('#drawer-close').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => {
	if (e.key === 'Escape') {
		closeDrawer();
		closeLightbox();
	}
});
$('#task-filter').addEventListener('input', debounce(renderTasks, 150));
$('#done-filter').addEventListener('input', debounce(searchActed, 200));
$('.done-section').addEventListener('toggle', () => renderHandoffs());
$('#acted-more').addEventListener('click', drawMoreActed);
$('#older-filter').addEventListener('input', debounce(searchOlder, 250));
$('.column[data-status="done"] .more').addEventListener('click', () => {
	state.showAllDone = true;
	renderTasks();
});
// Emptied rather than only hidden, so a video in it stops playing.
function closeLightbox() {
	const lb = $('#lightbox');
	lb.hidden = true;
	lb.replaceChildren();
	gallery = null;
}

// One video (Enlarge) or all of a card's videos (Compare), large, each with its own controls, in a grid of up to two
// columns (one for very wide ones); "Play all from start" restarts them together so a before and an after can be
// watched in step.
function openVideos(list) {
	// Very wide recordings (a strip of a page) read better stacked full width than side by side.
	const wide = list.some((v) => v.aspect > 2.5);
	const cols = wide ? 1 : Math.min(2, list.length);
	const rows = Math.ceil(list.length / cols);
	const grid = el(`<div class="lb-videos" style="--cols: ${cols}; --rows: ${rows}"></div>`);
	for (const v of list) {
		const f = el(`<figure><video src="${esc(v.src)}" controls playsinline preload="auto"></video>${v.caption ? `<figcaption>${esc(v.caption)}</figcaption>` : ''}</figure>`);
		$('video', f).currentTime = v.time || 0;
		grid.append(f);
	}
	const bar = el(`<div class="lb-bar">${list.length > 1 ? '<button type="button" class="primary lb-play">Play all from start</button>' : ''}<button type="button" class="lb-close">Close (Esc)</button></div>`);
	const lb = $('#lightbox');
	lb.replaceChildren(grid, bar);
	lb.hidden = false;
	const vids = $$('video', grid);
	if (list.length === 1) {
		vids[0].play().catch(() => {});
	}
	const play = $('.lb-play', bar);
	if (play) {
		play.addEventListener('click', () => {
			for (const v of vids) {
				v.currentTime = 0;
				v.play().catch(() => {});
			}
		});
	}
	$('.lb-close', bar).addEventListener('click', closeLightbox);
}

// Two or more images of one hand-off next to each other, large. Scroll zooms and dragging moves all of them together, so
// the same spot stays under the pointer in each; two images can also be laid over one another with a slider, which shows
// a small change (a shadow, a shifted edge) far better than looking from one to the other.
function openImageCompare(list) {
	const z = { s: 1, x: 0, y: 0 };
	let mode = 'side';
	let split = 50;
	const lb = $('#lightbox');
	const stage = el('<div class="lb-compare"></div>');
	const bar = el(`<div class="lb-bar">${list.length === 2 ? '<button type="button" class="lb-mode" data-mode="side">Side by side</button><button type="button" class="lb-mode" data-mode="slider">Slider</button>' : ''}<button type="button" class="lb-reset">Reset zoom</button><button type="button" class="lb-close">Close (Esc)</button></div>`);
	const imgs = () => $$('.cmp-view img', stage);
	const apply = () => {
		for (const img of imgs()) {
			img.style.transform = z.s === 1 ? '' : `translate(${z.x}px, ${z.y}px) scale(${z.s})`;
		}
		for (const v of $$('.cmp-view', stage)) {
			v.classList.toggle('zoomed', z.s !== 1);
		}
	};
	const setSplit = (v) => {
		split = Math.min(100, Math.max(0, v));
		const top = $('.cmp-layer.over', stage);
		if (top) {
			top.style.clipPath = `inset(0 0 0 ${split}%)`;
			$('.cmp-handle', stage).style.left = `${split}%`;
			$('.cmp-range', stage).value = split;
		}
	};
	const wire = (view) => {
		let drag = null;
		view.addEventListener('wheel', (e) => {
			e.preventDefault();
			const box = view.getBoundingClientRect();
			const px = e.clientX - box.left;
			const py = e.clientY - box.top;
			const s2 = Math.min(20, Math.max(1, z.s * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015))));
			if (s2 === 1) {
				Object.assign(z, { s: 1, x: 0, y: 0 });
			} else {
				z.x = px - (px - z.x) * (s2 / z.s);
				z.y = py - (py - z.y) * (s2 / z.s);
				z.s = s2;
			}
			apply();
		}, { passive: false });
		view.addEventListener('pointerdown', (e) => {
			if (z.s !== 1 && e.button === 0) {
				drag = { x: e.clientX - z.x, y: e.clientY - z.y };
				view.setPointerCapture(e.pointerId);
			}
		});
		view.addEventListener('pointermove', (e) => {
			if (drag) {
				z.x = e.clientX - drag.x;
				z.y = e.clientY - drag.y;
				apply();
			}
		});
		view.addEventListener('pointerup', () => {
			drag = null;
		});
		view.addEventListener('dblclick', () => {
			Object.assign(z, { s: 1, x: 0, y: 0 });
			apply();
		});
	};
	const draw = () => {
		stage.replaceChildren();
		if (mode === 'slider') {
			stage.className = 'lb-compare slider';
			const [a, b] = list;
			const view = el(`<div class="cmp-view"><div class="cmp-layer"><img src="${esc(a.src)}" alt="${esc(a.caption)}" draggable="false"></div><div class="cmp-layer over"><img src="${esc(b.src)}" alt="${esc(b.caption)}" draggable="false"></div><div class="cmp-handle" title="Drag to compare"></div><span class="cmp-tag left">${esc(a.caption)}</span><span class="cmp-tag right">${esc(b.caption)}</span></div>`);
			const range = el('<input type="range" class="cmp-range" min="0" max="100" step="0.5" aria-label="Where the two images meet">');
			stage.append(view, range);
			wire(view);
			range.addEventListener('input', () => setSplit(Number(range.value)));
			// Dragging the divider itself; the view's own drag (pan) is for when zoomed in and starts elsewhere.
			$('.cmp-handle', view).addEventListener('pointerdown', (e) => {
				e.stopPropagation();
				const move = (ev) => {
					const box = view.getBoundingClientRect();
					setSplit(((ev.clientX - box.left) / box.width) * 100);
				};
				const up = () => {
					window.removeEventListener('pointermove', move);
					window.removeEventListener('pointerup', up);
				};
				window.addEventListener('pointermove', move);
				window.addEventListener('pointerup', up);
				e.preventDefault();
			});
			setSplit(split);
		} else {
			const cols = list.length <= 3 ? list.length : 2;
			stage.className = 'lb-compare';
			stage.style.cssText = `--cols: ${cols}; --rows: ${Math.ceil(list.length / cols)}`;
			for (const it of list) {
				const cell = el(`<figure class="cmp-cell"><div class="cmp-view"><img src="${esc(it.src)}" alt="${esc(it.caption)}" draggable="false"></div>${it.caption ? `<figcaption>${esc(it.caption)}</figcaption>` : ''}</figure>`);
				wire($('.cmp-view', cell));
				stage.append(cell);
			}
		}
		for (const b of $$('.lb-mode', bar)) {
			b.classList.toggle('primary', b.dataset.mode === mode);
		}
		apply();
	};
	for (const b of $$('.lb-mode', bar)) {
		b.addEventListener('click', () => {
			mode = b.dataset.mode;
			draw();
		});
	}
	$('.lb-reset', bar).addEventListener('click', () => {
		Object.assign(z, { s: 1, x: 0, y: 0 });
		apply();
	});
	$('.lb-close', bar).addEventListener('click', closeLightbox);
	lb.replaceChildren(stage, bar);
	lb.hidden = false;
	draw();
}

// The images of one hand-off (its own and the ones in your reply), shown large one at a time: Previous/Next buttons
// and the arrow keys move through them, wrapping round at either end.
let gallery = null; // { items: [{src, caption}], i }

function imageCaption(img) {
	const fig = img.closest('figure');
	const input = fig && $('input.caption', fig);
	const cap = fig && $('figcaption', fig);
	return (input && input.value) || (cap && cap.textContent.trim()) || img.alt || '';
}

function showGalleryImage() {
	const { items, i } = gallery;
	const it = items[i];
	const lb = $('#lightbox');
	const many = items.length > 1;
	lb.replaceChildren(el(`<div class="lb-gallery">${many ? '<button type="button" class="lb-nav lb-prev" title="Previous (Left arrow)" aria-label="Previous image">&#8249;</button>' : ''}<img src="${esc(it.src)}" alt="${esc(it.caption)}">${many ? '<button type="button" class="lb-nav lb-next" title="Next (Right arrow)" aria-label="Next image">&#8250;</button>' : ''}</div>`),
		el(`<div class="lb-caption">${many ? `<span class="lb-count">${i + 1} / ${items.length}</span>` : ''}${esc(it.caption)}</div>`));
	$('.lb-prev', lb)?.addEventListener('click', () => stepGallery(-1));
	$('.lb-next', lb)?.addEventListener('click', () => stepGallery(1));
	zoomable($('.lb-gallery img', lb));
	lb.hidden = false;
}

// Scroll to zoom an enlarged image, about the point under the mouse; drag to move it while zoomed; double-click puts
// it back. A click on an image at normal size still closes the view.
function zoomable(img) {
	const z = { s: 1, x: 0, y: 0 };
	let drag = null;
	let moved = false;
	img.style.transformOrigin = '0 0';
	img.draggable = false;
	const apply = () => {
		img.style.transform = z.s === 1 ? '' : `translate(${z.x}px, ${z.y}px) scale(${z.s})`;
		img.style.cursor = z.s === 1 ? 'zoom-in' : drag ? 'grabbing' : 'grab';
		img.classList.toggle('zoomed', z.s !== 1);
	};
	img.addEventListener('wheel', (e) => {
		e.preventDefault();
		// The point under the mouse, in the image's own (unscaled) box, stays put: t' = p - (p - t) * s' / s.
		const box = img.getBoundingClientRect();
		const px = e.clientX - (box.left - z.x);
		const py = e.clientY - (box.top - z.y);
		const s2 = Math.min(20, Math.max(1, z.s * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015))));
		if (s2 === 1) {
			Object.assign(z, { s: 1, x: 0, y: 0 });
		} else {
			z.x = px - (px - z.x) * (s2 / z.s);
			z.y = py - (py - z.y) * (s2 / z.s);
			z.s = s2;
		}
		apply();
	}, { passive: false });
	img.addEventListener('pointerdown', (e) => {
		moved = false;
		if (z.s !== 1) {
			drag = { x: e.clientX - z.x, y: e.clientY - z.y };
			img.setPointerCapture(e.pointerId);
			apply();
		}
	});
	img.addEventListener('pointermove', (e) => {
		if (drag) {
			moved = true;
			z.x = e.clientX - drag.x;
			z.y = e.clientY - drag.y;
			apply();
		}
	});
	img.addEventListener('pointerup', () => {
		drag = null;
		apply();
	});
	img.addEventListener('dblclick', () => {
		Object.assign(z, { s: 1, x: 0, y: 0 });
		apply();
	});
	// Zoomed: a click (or the end of a drag) must not close the view.
	img.addEventListener('click', (e) => {
		if (z.s !== 1 || moved) {
			e.stopPropagation();
		}
	});
	apply();
}

function stepGallery(d) {
	if (!gallery || $('#lightbox').hidden) {
		return;
	}
	gallery.i = (gallery.i + d + gallery.items.length) % gallery.items.length;
	showGalleryImage();
}

document.addEventListener('keydown', (e) => {
	if (gallery && !$('#lightbox').hidden && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
		e.preventDefault();
		stepGallery(e.key === 'ArrowLeft' ? -1 : 1);
	}
});

document.addEventListener('click', (e) => {
	const img = e.target.closest('.media img');
	if (img && !img.closest('#lightbox')) {
		const scope = img.closest('.card') || img.closest('.media');
		const imgs = $$('.media img', scope);
		gallery = { items: imgs.map((x) => ({ src: x.src, caption: imageCaption(x) })), i: Math.max(0, imgs.indexOf(img)) };
		showGalleryImage();
		return;
	}
	const cmpImg = e.target.closest('.media .compare-img');
	if (cmpImg) {
		const imgs = $$('figure:not(.vid):not(.aud) img', cmpImg.closest('.media'));
		openImageCompare(imgs.map((x) => ({ src: x.src, caption: imageCaption(x) })));
		return;
	}
	const unmute = e.target.closest('.media .unmute');
	if (unmute) {
		const v = $('video', unmute.closest('figure'));
		v.muted = !v.muted;
		return;
	}
	const button = e.target.closest('.media .enlarge, .media .compare');
	if (button) {
		const figs = button.classList.contains('enlarge') ? [button.closest('figure')] : $$('figure.vid', button.closest('.media'));
		const list = figs.map((f) => {
			const v = $('video', f);
			v.pause();
			return { src: v.src, caption: f.dataset.caption, time: figs.length === 1 ? v.currentTime : 0, aspect: v.videoHeight ? v.videoWidth / v.videoHeight : 0 };
		});
		openVideos(list);
	}
});
// The button follows the video's real state, so the native mute control and this button agree. volumechange does not
// bubble, hence the capture listener.
document.addEventListener('volumechange', (e) => {
	const b = e.target.matches && e.target.matches('.media figure.vid video') ? $('.unmute', e.target.closest('figure')) : null;
	if (b) {
		b.textContent = e.target.muted ? 'Sound is off: click to unmute' : 'Sound is on: click to mute';
		b.classList.toggle('on', !e.target.muted);
	}
}, true);
$('#lightbox').addEventListener('click', (e) => {
	// The compare view's images are for zooming and dragging, not for closing.
	if (e.target === e.currentTarget || (e.target.tagName === 'IMG' && !e.target.closest('.lb-compare'))) {
		closeLightbox();
	}
});
window.addEventListener('hashchange', () => {
	const r = routeFromHash();
	if (r.slug && r.slug !== state.slug && state.projects.some((p) => p.slug === r.slug)) {
		// The tab first: selectProject writes the address, and would put the old tab in it.
		if (TABS.includes(r.tab)) {
			state.tab = r.tab;
			renderTabs();
		}
		selectProject(r.slug);
	}
	if (r.tab && r.tab !== state.tab && TABS.includes(r.tab)) {
		state.tab = r.tab;
		renderTabs();
	}
	if (r.tab === 'docs' && r.docId && (!state.doc || state.doc.id !== r.docId)) {
		openDoc(r.docId);
	}
	if (r.tab === 'resources' && r.docId && shelfAt() !== r.docId) {
		shelfGo(r.docId);
	}
});
setInterval(() => scheduleRender('handoffs'), 60000); // keep "x min ago" fresh
$('#resync').addEventListener('click', async (e) => {
	const b = e.currentTarget;
	b.classList.add('spin');
	try {
		await resync();
		if (!state.es) {
			connectEvents(true);
		}
	} finally {
		b.classList.remove('spin');
	}
});
$('#notify-sessions').addEventListener('click', async () => {
	const r = await api('POST', P('/notify'));
	const told = [r.woken ? `woke ${r.woken} waiting session${r.woken === 1 ? '' : 's'}` : '', r.sessions ? `${r.sessions} working session${r.sessions === 1 ? ' is' : 's are'} told at ${r.sessions === 1 ? 'its' : 'their'} next step` : ''].filter(Boolean);
	$('#notify-status').textContent = told.length ? `Done: ${told.join('; ')}.` : 'No session is working on this project right now.';
});

init().catch((e) => {
	$('#empty').hidden = false;
	$('#empty').textContent = `Could not load: ${e.message}`;
});
