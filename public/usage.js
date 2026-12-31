'use strict';
// The Usage tab: what Claude Code's work cost in the last 30 days, by day and by project, as each PC reported it (pb usage).
// Global like research: it does not change with the project, which is only marked in the table. Plain script, loaded before
// app.js; it uses app.js's helpers (state, api, el, esc, ago, $) when called.

const usageView = { machines: null, titles: {}, machine: '', all: false, asked: 0 };

const usd = (n) => (n >= 100 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`);
const kTokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n || 0));
const USAGE_ROWS = 12;

function usageShown() {
	if (!usageView.machines && !usageView.asked) {
		loadUsage();
	}
	renderUsage();
}

async function loadUsage() {
	usageView.asked = Date.now();
	try {
		const r = await api('GET', '/api/usage');
		usageView.machines = r.machines;
		usageView.titles = r.titles || {};
		usageView.error = '';
	} catch (e) {
		usageView.error = e.message;
	}
	renderUsage();
}

// A new report came in: read it now if the tab is open, else when it is next opened.
function usageChanged() {
	usageView.machines = null;
	usageView.asked = 0;
	if (state.tab === 'usage') {
		loadUsage();
	}
}

const projectName = (p) => (state.projects.find((x) => x.slug === p.project) || {}).name || p.label;

// A round number at or above the highest day, for the top of the chart.
function usageTop(max) {
	const step = 10 ** Math.floor(Math.log10(max || 1));
	return [1, 1.2, 1.6, 2, 3, 4, 6, 8, 10].map((n) => n * step).find((n) => n >= max) || max;
}

function usageChart(rep) {
	const days = [];
	for (let t = Date.parse(rep.from); t <= Date.parse(rep.to); t += 86400000) {
		const day = new Date(t).toISOString().slice(0, 10);
		const by = Object.entries(rep.daily[day] || {}).map(([label, [lead, workers]]) => ({ label, lead, workers }));
		days.push({ day, by, lead: by.reduce((a, x) => a + x.lead, 0), workers: by.reduce((a, x) => a + x.workers, 0) });
	}
	const top = usageTop(Math.max(...days.map((d) => d.lead + d.workers), 1));
	const nice = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
	const box = el(`<div class="usage-chart">
		<div class="usage-legend"><span><i class="lead"></i>Lead sessions</span><span><i class="workers"></i>Sub-agents</span></div>
		<div class="usage-plot"><div class="usage-axis"><span>${usd(top)}</span><span>${usd(top / 2)}</span><span>$0</span></div><div class="usage-bars" role="group" aria-label="Cost by day"></div></div>
		<div class="usage-tip" role="status" hidden></div></div>`);
	const bars = $('.usage-bars', box);
	const tip = $('.usage-tip', box);
	const every = Math.ceil(days.length / 6);
	days.forEach((d, i) => {
		const n = el(`<button type="button" class="usage-day" aria-label="${esc(nice(d.day))}: ${usd(d.lead + d.workers)}, lead sessions ${usd(d.lead)}, sub-agents ${usd(d.workers)}">
			<span class="usage-stack"><i class="workers" style="height:${100 * d.workers / top}%"></i><i class="lead" style="height:${100 * d.lead / top}%"></i></span>
			<span class="usage-date">${i % every === 0 ? esc(nice(d.day)) : ''}</span></button>`);
		const show = () => {
			const most = [...d.by].sort((a, b) => b.lead + b.workers - a.lead - a.workers).slice(0, 3);
			tip.innerHTML = `<strong>${esc(nice(d.day))}: ${usd(d.lead + d.workers)}</strong><div>Lead sessions ${usd(d.lead)}</div><div>Sub-agents ${usd(d.workers)}</div>${most.length ? `<div class="muted">${most.map((x) => `${esc(projectName({ project: x.label, label: x.label }))} ${usd(x.lead + x.workers)}`).join('<br>')}</div>` : ''}`;
			tip.hidden = false;
			const at = n.getBoundingClientRect();
			const home = box.getBoundingClientRect();
			tip.style.left = `${Math.max(0, Math.min(home.width - tip.offsetWidth, at.left - home.left + at.width / 2 - tip.offsetWidth / 2))}px`;
		};
		n.addEventListener('pointerenter', show);
		n.addEventListener('focus', show);
		n.addEventListener('click', show);
		for (const ev of ['pointerleave', 'blur']) {
			n.addEventListener(ev, () => {
				tip.hidden = true;
			});
		}
		bars.append(n);
	});
	return box;
}

function usageTable(rep, total) {
	const rows = usageView.all ? rep.projects : rep.projects.slice(0, USAGE_ROWS);
	const box = el(`<div><div class="access-table-wrap"><table class="access-table usage-table">
		<thead><tr><th>Project</th><th>Cost</th><th>Share</th><th>Lead</th><th>Sub-agents</th><th>Sessions</th><th title="Context of a lead session's first call, the median">Startup</th>
		<th title="Sub-agents started">Workers</th><th title="Tool calls of one worker: the median, and the largest">Calls each</th><th title="The most context one worker held: the median, and the largest">Context each</th>
		<th title="How often lead sessions compacted">Compacted</th><th title="Tokens written to the cache again after a wait longer than it lasts">Paid twice</th></tr></thead><tbody></tbody></table></div></div>`);
	for (const p of rows) {
		const known = state.projects.find((x) => x.slug === p.project);
		const b = known && known.workerBudget;
		const over = (v, max) => (b && p.workers && v > max ? ` class="over" title="Over this project's budget of ${max.toLocaleString('en-US')}"` : '');
		$('tbody', box).append(el(`<table><tbody><tr${p.project && p.project === state.slug ? ' class="current"' : ''}><td>${esc(projectName(p))}</td><td>${usd(p.main + p.sub)}</td><td>${total ? Math.round(100 * (p.main + p.sub) / total) : 0}%</td><td>${usd(p.main)}</td><td>${usd(p.sub)}</td>
			<td>${p.sessions}</td><td>${kTokens(p.startup)}</td><td>${p.workers}</td>
			<td${over(p.workerCalls, b && b.calls)}>${p.workers ? `${p.workerCalls} <span class="muted">to ${p.workerCallsMax}</span>` : ''}</td>
			<td${over(p.workerContext, b && b.context)}>${p.workers ? `${kTokens(p.workerContext)} <span class="muted">to ${kTokens(p.workerContextMax)}</span>` : ''}</td>
			<td>${p.compactions}</td><td>${kTokens(p.again)}</td></tr></tbody></table>`).querySelector('tr'));
	}
	if (rep.projects.length > USAGE_ROWS) {
		const more = el(`<button type="button" class="link">${usageView.all ? 'Show fewer' : `Show all ${rep.projects.length}`}</button>`);
		more.addEventListener('click', () => {
			usageView.all = !usageView.all;
			renderUsage();
		});
		box.append(more);
	}
	return box;
}

function usageTasks(rep) {
	const list = rep.tasks.slice(0, 10);
	if (!list.length) {
		return el('<p class="muted">No session named a task yet. A session is tied to a task by its pb log, pb done and pb update calls.</p>');
	}
	const box = el('<ol class="usage-tasks"></ol>');
	for (const t of list) {
		const title = usageView.titles[`${t.project}/${t.task}`];
		box.append(el(`<li><span class="usage-cost">${usd(t.cost)}</span><a href="#/${encodeURIComponent(t.project)}/tasks">${esc(projectName({ project: t.project, label: t.project }))} ${esc(t.task)}</a><span class="usage-title"${title ? ` title="${esc(title)}"` : ''}>${esc(title || '')}</span><span class="muted">${t.sessions} session${t.sessions === 1 ? '' : 's'}</span></li>`));
	}
	return box;
}

function renderUsage() {
	const pane = $('#usage-pane');
	if (!pane || state.tab !== 'usage') {
		return;
	}
	const list = usageView.machines;
	if (!list || !list.length) {
		pane.replaceChildren(el(`<div class="empty">${usageView.error ? `Could not read the usage: ${esc(usageView.error)}` : !list ? 'Loading...' : 'No usage reported yet. Run <code>pb usage</code> on the PC where Claude Code works: it reads the transcripts there and sends the totals here, never the text.'}</div>`));
		return;
	}
	const rep = list.find((m) => m.machine === usageView.machine) || list[0];
	const lead = rep.projects.reduce((a, p) => a + p.main, 0);
	const workers = rep.projects.reduce((a, p) => a + p.sub, 0);
	const total = lead + workers;
	const head = el(`<div class="usage-head"><div><div class="usage-total">${usd(total)}</div><div class="muted">last 30 days at API list prices. A yardstick, not a bill.</div></div>
		<div><div class="usage-part">${total ? Math.round(100 * workers / total) : 0}%</div><div class="muted">by sub-agents</div></div>
		<div class="usage-from muted">From ${list.length > 1 ? '<select aria-label="PC"></select>' : esc(rep.name)}, ${esc(ago(rep.at))}. <code>pb usage</code> there refreshes it.</div></div>`);
	const pick = $('select', head);
	if (pick) {
		pick.replaceChildren(...list.map((m) => new Option(m.name, m.machine, false, m === rep)));
		pick.addEventListener('change', () => {
			usageView.machine = pick.value;
			renderUsage();
		});
	}
	const part = (title, node) => {
		const s = el(`<section class="usage-section"><h3>${title}</h3></section>`);
		s.append(node);
		return s;
	};
	pane.replaceChildren(head, part('By day', usageChart(rep)), part('By project', usageTable(rep, total)), part('Dearest tasks', usageTasks(rep)));
}
