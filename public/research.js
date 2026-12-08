'use strict';
// The Research tab (every project's finished research, with its age and a stale warning) and the held locks in the
// header (named locks every project shares, like the GPU). Both are global: they do not change with the project.
// Plain script, loaded before app.js; it uses app.js's helpers (state, api, el, esc, ago, md) when called.

const research = {
	entries: [], // list rows, no findings
	limits: { warnDays: 30, staleDays: 90 },
	loadedAt: 0,
	open: null, // the open entry, findings and all
	edit: null, // {id (null = new)} while the form is open
	filter: '',
};
let heldLocks = [];

// ---- locks in the header ----------------------------------------------------------------------------------------------

function renderLocks() {
	const box = $('#locks');
	if (!box) {
		return;
	}
	const live = heldLocks.filter(leaseLive);
	box.hidden = !live.length;
	box.replaceChildren(...live.map((l) => {
		const n = el(`<span class="lock-chip" title="${esc(l.name)} lock: held by ${esc(l.session || '?')}${l.what ? ` for ${esc(l.what)}` : ''} since ${esc(l.since)}. Locks are shared by every project and run out by themselves; the holder's own calls keep one alive.">
			<span class="lock-text"><strong>${esc(l.name)}</strong> held by ${esc(l.session || '?')}${l.what ? ` (${esc(l.what)})` : ''}, ${esc(untilTime(l.expires))} left</span>
			<button type="button" class="icon" aria-label="Release the ${esc(l.name)} lock" title="Release it (the holder loses it)">&times;</button></span>`);
		$('button', n).addEventListener('click', async () => {
			if (confirm(`Release the ${l.name} lock? ${l.session || 'Its holder'} will lose it.`)) {
				try {
					await api('DELETE', `/api/locks/${encodeURIComponent(l.name)}?force=1`);
				} catch (e) {
					alert(e.message);
				}
			}
		});
		return n;
	}));
}

async function refreshLocks() {
	try {
		heldLocks = (await api('GET', '/api/locks')).locks;
		renderLocks();
	} catch {
		// the header just keeps what it had
	}
}

// ---- the tab ------------------------------------------------------------------------------------------------------------

async function loadResearch() {
	try {
		const r = await api('GET', '/api/research');
		research.entries = r.entries;
		research.limits = r.settings;
		research.loadedAt = Date.now();
		if (research.open && !research.entries.some((e) => e.id === research.open.id)) {
			research.open = null;
		}
	} catch (e) {
		research.error = e.message;
	}
	renderResearch();
	renderBadges();
}

// The tab was shown: load the list the first time, and again when it has been a while.
function researchShown() {
	if (Date.now() - research.loadedAt > 15000) {
		loadResearch();
	} else {
		renderResearch();
	}
}

function ageWords(days) {
	return days === 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`;
}

const LEVEL_LABEL = { fresh: '', old: 'old', stale: 'stale' };

function renderResearch() {
	const list = $('#research-list');
	if (!list) {
		return;
	}
	const f = research.filter.trim().toLowerCase();
	const rows = research.entries.filter((e) => !f || `${e.id} ${e.title} ${e.question} ${(e.tags || []).join(' ')} ${(e.projects || []).join(' ')}`.toLowerCase().includes(f));
	const nodes = rows.map((e) => {
		const n = el(`<button type="button" class="doc-item${research.open && research.open.id === e.id ? ' active' : ''}">
			<span class="doc-title">${esc(e.title)}</span>
			<span class="doc-meta"><span class="research-state ${e.finished ? 'finished' : 'open'}">${e.finished ? 'finished' : 'in progress'}</span><span class="age ${esc(e.level)}">${esc(LEVEL_LABEL[e.level] ? `${LEVEL_LABEL[e.level]}: ` : '')}checked ${esc(ageWords(e.checkedDays))}</span><span>researched ${esc(ageWords(e.ageDays))}</span>${(e.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</span>
		</button>`);
		n.addEventListener('click', () => openResearch(e.id));
		return n;
	});
	list.replaceChildren(...(nodes.length ? nodes : [el(`<div class="none">${research.entries.length ? 'No entry matches.' : 'Nothing here yet. Claude sessions and the research assistant add entries with <code>pb research put &lt;file&gt;</code>; New entry adds one by hand.'}</div>`)]));
	$('#research-warn').value = research.limits.warnDays;
	$('#research-stale').value = research.limits.staleDays;
	$('#badge-research').textContent = research.entries.length || '';
	if (!research.edit) {
		renderResearchPane();
	}
}

async function openResearch(id, version) {
	if (research.edit && !confirm('Leave the entry you are editing? Your changes are lost.')) {
		return;
	}
	research.edit = null;
	try {
		research.open = await api('GET', `/api/research/${encodeURIComponent(id)}${version ? `?version=${version}` : ''}`);
	} catch (e) {
		research.open = null;
		alert(e.message);
	}
	renderResearch();
}

function renderResearchPane() {
	const pane = $('#research-pane');
	const e = research.open;
	if (!e) {
		pane.replaceChildren(el(`<div class="doc-empty muted">Pick an entry. Every entry shows its age and a warning: findings can go stale, so check that they still hold before building on them, and sooner when what was built from them is not meeting expectations.</div>`));
		return;
	}
	const old = e.latest && e.latest !== e.version;
	const node = el(`<div>
		<div class="doc-head">
			<div><h2>${esc(e.title)}</h2><div class="doc-meta"><span class="tag">research ${esc(e.id)}</span><span class="tag">version ${e.version}${old ? ` of ${e.latest}` : ''}</span>${(e.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div></div>
			<div class="doc-actions"><button type="button" data-act="checked" class="primary">Mark as checked</button><button type="button" data-act="edit">Edit</button><button type="button" data-act="delete">Delete</button></div>
		</div>
		<div class="research-warning ${esc(e.level)}" role="note">${esc(e.warning)}</div>
		${old ? `<div class="doc-banner">You are looking at version ${e.version}; the latest is ${e.latest}. <button type="button" data-act="latest">Back to the latest</button></div>` : ''}
		${e.question ? `<p><strong>Question.</strong> ${esc(e.question)}</p>` : ''}
		<table class="research-facts">
			<tr><th>Researched</th><td>${esc(e.created.slice(0, 10))}, ${esc(ageWords(e.ageDays))}${e.createdBy ? ` by ${esc(e.createdBy)}` : ''}</td></tr>
			<tr><th>This version</th><td>${esc(e.updated.slice(0, 10))}${e.producedBy ? ` by ${esc(e.producedBy)}` : ''}</td></tr>
			<tr><th>Last checked</th><td>${esc(e.lastChecked.slice(0, 10))}, ${esc(ageWords(e.checkedDays))}${e.lastCheckedBy ? ` by ${esc(e.lastCheckedBy)}` : ''}</td></tr>
			${(e.projects || []).length ? `<tr><th>Done for</th><td>${e.projects.map(esc).join(', ')}</td></tr>` : ''}
			${(e.sources || []).length ? `<tr><th>Sources</th><td>${e.sources.map((s) => (/^https?:\/\//i.test(s) ? `<a href="${esc(s)}" target="_blank" rel="noopener">${esc(s)}</a>` : esc(s))).join('<br>')}</td></tr>` : ''}
			${(e.checks || []).length ? `<tr><th>Checks</th><td>${e.checks.slice(-5).map((c) => `${esc(c.at.slice(0, 10))} ${esc(c.by || '')}${c.note ? `: ${esc(c.note)}` : ''}`).join('<br>')}</td></tr>` : ''}
			${(e.versions || []).length > 1 ? `<tr><th>Versions</th><td>${e.versions.map((v) => `<a href="#" data-version="${v.version}">${v.version}</a> (${esc(v.at.slice(0, 10))}${v.by ? ` ${esc(v.by)}` : ''})`).join(' &middot; ')}</td></tr>` : ''}
		</table>
		<section class="research-outcomes${e.finished ? '' : ' unfinished'}" aria-labelledby="ro-${esc(e.id)}">
			<div class="research-section-head"><h3 id="ro-${esc(e.id)}">Outcomes</h3>${old ? '' : `<button type="button" data-act="outcomes">${e.finished ? 'Edit outcomes' : 'Add outcomes'}</button>`}</div>
			${e.finished ? `${e.outcomesAt ? `<div class="research-outcomes-meta muted">Written ${esc(e.outcomesAt.slice(0, 10))}${e.outcomesBy ? ` by ${esc(e.outcomesBy)}` : ''}</div>` : ''}<div class="doc-md">${md(e.outcomes)}</div>` : `<p class="muted">In progress: no outcomes yet. When the research is finished, put its full outcomes here (what was decided, what worked and what did not, what to do next), or from a session: <code>pb research outcomes ${esc(e.id)} &lt;file&gt;</code>.</p>`}
		</section>
		<h3 class="research-findings-head">Findings</h3>
		<div class="doc-md">${md(e.findings)}</div>
	</div>`);
	for (const a of $$('[data-version]', node)) {
		a.addEventListener('click', (ev) => {
			ev.preventDefault();
			openResearch(e.id, Number(a.dataset.version) === e.versions[e.versions.length - 1].version ? null : a.dataset.version);
		});
	}
	node.addEventListener('click', async (ev) => {
		const act = ev.target.dataset && ev.target.dataset.act;
		if (act === 'latest') {
			openResearch(e.id);
		} else if (act === 'edit') {
			editResearch(e);
		} else if (act === 'outcomes') {
			editResearch(e, 'outcomes');
		} else if (act === 'checked') {
			const note = prompt('What did you check? (optional)', '');
			if (note !== null) {
				try {
					await api('POST', `/api/research/${encodeURIComponent(e.id)}/checked`, { note, by: 'the user' });
					await openResearch(e.id);
					loadResearch();
				} catch (err) {
					alert(err.message);
				}
			}
		} else if (act === 'delete' && confirm(`Delete research ${e.id} "${e.title}" and its history? This cannot be undone.`)) {
			try {
				await api('DELETE', `/api/research/${encodeURIComponent(e.id)}`);
				research.open = null;
				loadResearch();
			} catch (err) {
				alert(err.message);
			}
		}
	});
	pane.replaceChildren(node);
}

// New entry (e is null) or edit. A save from here is a new version but not a new look at the findings, so it does not
// reset "last checked": Mark as checked does that.
function editResearch(e, focus) {
	research.edit = { id: e ? e.id : null };
	const v = e || { title: '', question: '', findings: '', outcomes: '', sources: [], tags: [], projects: [], version: 0 };
	const form = el(`<form class="research-form">
		<h2>${e ? `Edit research ${esc(e.id)}` : 'New research entry'}</h2>
		<label>Title <input name="title" required value="${esc(v.title)}"></label>
		<label>Question <textarea name="question" rows="2">${esc(v.question)}</textarea></label>
		<label>Outcomes, in full, once the research is finished (markdown; leave empty while it is in progress) <textarea name="outcomes" rows="10">${esc(v.outcomes || '')}</textarea></label>
		<label>Findings, in full (markdown) <textarea name="findings" rows="16" required>${esc(v.findings)}</textarea></label>
		<label>Sources, one link per line <textarea name="sources" rows="3">${esc((v.sources || []).join('\n'))}</textarea></label>
		<label>Tags, separated by commas <input name="tags" value="${esc((v.tags || []).join(', '))}"></label>
		<label>Projects it was done for, separated by commas <input name="projects" value="${esc((v.projects || []).join(', '))}"></label>
		<label>What changed (for the version history) <input name="note"></label>
		<div class="doc-actions"><button type="submit" class="primary">Save</button><button type="button" data-act="cancel">Cancel</button></div>
		<div class="err" hidden></div>
	</form>`);
	$('[data-act=cancel]', form).addEventListener('click', () => {
		research.edit = null;
		renderResearch();
	});
	form.addEventListener('submit', async (ev) => {
		ev.preventDefault();
		const f = form.elements;
		const lines = (t) => t.split(/\n/).map((x) => x.trim()).filter(Boolean);
		const commas = (t) => t.split(',').map((x) => x.trim()).filter(Boolean);
		const body = { title: f.title.value, question: f.question.value, findings: f.findings.value, outcomes: f.outcomes.value, outcomesBy: 'the user', sources: lines(f.sources.value), tags: commas(f.tags.value), projects: commas(f.projects.value), note: f.note.value, producedBy: e ? e.producedBy || 'the user' : 'the user', checked: false };
		try {
			const r = e ? await api('PUT', `/api/research/${encodeURIComponent(e.id)}`, { ...body, ifVersion: e.version }) : await api('POST', '/api/research', { ...body, checked: true });
			research.edit = null;
			research.open = null;
			await loadResearch();
			await openResearch(r.entry.id);
		} catch (err) {
			const box = $('.err', form);
			box.hidden = false;
			box.textContent = err.message;
		}
	});
	$('#research-pane').replaceChildren(form);
	if (focus) {
		form.elements[focus].focus();
	}
}

// The user's own limits for "old" and "stale".
async function saveResearchLimits() {
	try {
		research.limits = await api('PUT', '/api/research/settings', { warnDays: Number($('#research-warn').value), staleDays: Number($('#research-stale').value) });
	} catch (e) {
		alert(e.message);
	}
	await loadResearch();
	if (research.open && !research.edit) {
		openResearch(research.open.id);
	}
}

// The server says something changed (any project's SSE stream carries these).
function researchEvent(ev) {
	if (ev.type === 'locks') {
		heldLocks = ev.record || [];
		renderLocks();
		return;
	}
	if (state.tab === 'research' || research.loadedAt) {
		loadResearch();
		if (research.open && !research.edit && (ev.id === research.open.id || ev.action === 'settings') && ev.action !== 'delete') {
			api('GET', `/api/research/${encodeURIComponent(research.open.id)}`).then((e) => {
				if (research.open && !research.edit && !research.open.latest) {
					research.open = e;
					renderResearchPane();
				}
			}).catch(() => {});
		}
	}
}

window.addEventListener('load', () => {
	refreshLocks();
	setInterval(renderLocks, 30000); // a lock that ran out leaves the header without waiting for the server
	setInterval(refreshLocks, 120000);
	$('#research-filter').addEventListener('input', () => {
		research.filter = $('#research-filter').value;
		renderResearch();
	});
	$('#new-research').addEventListener('click', () => {
		if (!research.edit || confirm('Leave the entry you are editing? Your changes are lost.')) {
			editResearch(null);
		}
	});
	$('#research-limits').addEventListener('submit', (ev) => {
		ev.preventDefault();
		saveResearchLimits();
	});
});
