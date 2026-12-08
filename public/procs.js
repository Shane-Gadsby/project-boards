'use strict';
// The Procedures tab: known ways of testing, shared by every project (lib/procedures.js on the server). Lists them, shows
// one, edits it as text (the same format as `pb proc put`), and is where the user folds in or rejects the findings that
// Claude sessions send with `pb proc note`. Plain script; uses $, el, esc, md, api, P, ago, state from app.js.

const procState = { slug: null, list: [], view: 'none', id: null, rec: null, edit: null, filter: '', notes: [], suggested: [], loading: false };
const PROC_SECTIONS = [['useWhen', 'Use when'], ['dontUseWhen', "Don't use when"], ['prerequisites', 'Prerequisites'], ['requiredFlags', 'Required flags'],
	['forbiddenFlags', 'Forbidden flags'], ['steps', 'Steps']];
const PROC_AFTER = [['traps', 'Traps'], ['cleanup', 'Cleanup'], ['evidence', 'Evidence'], ['example', 'Example'], ['brief', 'Brief (for a sub-agent prompt)']];
const PROC_FOLD = [['traps', 'Traps'], ['steps', 'Steps'], ['prerequisites', 'Prerequisites'], ['forbiddenFlags', 'Forbidden flags'], ['cleanup', 'Cleanup'], ['useWhen', 'Use when'], ['dontUseWhen', "Don't use when"]];
const PROC_STALE_DAYS = 30;

// Global procedures are changed through the global address, a project's own (and its overrides) through the project's.
function procPath(item, tail = '') {
	const scope = item && (item.scope === 'project' || item.scope === 'override');
	return `${scope ? P('/procedures') : '/api/procedures'}${tail}`;
}

async function procText(path) {
	const res = await fetch(BASE + path, { headers: { 'X-PB-Actor': 'user' } });
	if (!res.ok) {
		throw new Error((await res.json().catch(() => ({}))).error || `${res.status}`);
	}
	return res.text();
}

function procStatusTag(p) {
	const v = p.lastVerified;
	if (!v) {
		return '<span class="tag stale" title="nobody has recorded a clean run (pb proc verify)">never verified</span>';
	}
	if (v.ok === false) {
		return `<span class="tag stale" title="${esc(v.note)}">broken ${esc(v.at.slice(0, 10))}</span>`;
	}
	if (p.status === 'stale') {
		return `<span class="tag needed">verified ${esc(v.at.slice(0, 10))}: over ${PROC_STALE_DAYS} days</span>`;
	}
	return `<span class="tag shared">verified ${esc(v.at.slice(0, 10))}</span>`;
}

async function refreshProcedures() {
	if (!state.slug || procState.loading) {
		return;
	}
	procState.loading = true;
	const slug = state.slug;
	try {
		const list = await api('GET', P('/procedures'));
		if (slug !== state.slug) {
			return;
		}
		procState.list = list;
		procState.slug = slug;
		procState.notes = [];
		for (const p of list.filter((x) => x.notes)) {
			const rec = await api('GET', procPath(p, `/${encodeURIComponent(p.id)}?raw=1`));
			for (const n of rec.notes || []) {
				if (n.status === 'pending') {
					procState.notes.push({ ...n, procedure: p.id, title: p.title, scope: p.scope });
				}
			}
		}
		procState.notes.sort((a, b) => (a.at < b.at ? 1 : -1));
		procState.suggested = list.filter((x) => x.review === 'suggested');
		if (procState.id && !list.some((x) => x.id === procState.id)) {
			procState.view = 'none';
			procState.id = null;
		}
	} finally {
		procState.loading = false;
	}
	drawProcedures();
}

// Called by renderTabs: show or hide the tab, load the list when the project changed, draw when it is the open tab.
function renderProcedures() {
	$('#tab-procedures').hidden = state.tab !== 'procedures';
	if (state.slug && procState.slug !== state.slug) {
		procState.view = 'none';
		procState.id = null;
		refreshProcedures().catch(() => {});
	}
	if (state.tab === 'procedures') {
		drawProcedures();
	}
}

// An event from the server: a procedure changed (a session, or the user in another tab).
function procedureChanged() {
	if (procState.view === 'edit') {
		return; // the editor stays as the user left it
	}
	refreshProcedures().then(() => {
		if (procState.view === 'detail' && procState.id) {
			openProcedure(procState.id, true).catch(() => {});
		}
	}).catch(() => {});
}

function drawProcedures() {
	const badge = $('#badge-procedures');
	const waiting = procState.notes.length + (procState.suggested || []).length;
	badge.textContent = waiting ? `${waiting} to read` : procState.list.length || '';
	badge.classList.toggle('muted', !waiting);
	if (state.tab !== 'procedures') {
		return;
	}
	drawProcedureList();
	drawProcedurePane();
}

function drawProcedureList() {
	const f = procState.filter.trim().toLowerCase();
	const items = procState.list.filter((p) => !f || `${p.id} ${p.title} ${p.tags.join(' ')} ${p.useWhen}`.toLowerCase().includes(f));
	const nodes = [];
	const n = procState.notes.length;
	const ns = (procState.suggested || []).length;
	const waitingText = [ns ? `${ns} suggested procedure${ns === 1 ? '' : 's'}` : '', n ? `${n} finding${n === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
	const inbox = el(`<button type="button" class="doc-item proc-inbox${procState.view === 'inbox' ? ' active' : ''}"${n + ns ? '' : ' disabled'}>
		<span class="doc-title">${n + ns ? `${waitingText} waiting for you` : 'Nothing waiting for you'}</span>
		<span class="doc-meta"><span>${n + ns ? 'Claude sessions suggested a procedure, or found something while using one: approve, reject or defer it' : 'Sessions suggest procedures with pb proc put, and findings with pb proc note'}</span></span></button>`);
	inbox.addEventListener('click', () => {
		procState.view = 'inbox';
		procState.id = null;
		drawProcedures();
	});
	nodes.push(inbox);
	for (const p of items) {
		const node = el(`<button type="button" class="doc-item${p.id === procState.id && procState.view !== 'inbox' ? ' active' : ''}">
			<span class="doc-title">${p.pinned ? '&#9733; ' : ''}${esc(p.title)}</span>
			<span class="doc-meta"><code>${esc(p.id)}</code>${p.scope !== 'global' ? `<span class="tag claim">${esc(p.scope)}</span>` : ''}${p.review && p.review !== 'approved' ? `<span class="tag needed">${esc(p.review)}</span>` : ''}${procStatusTag(p)}${p.notes ? `<span class="tag needed">${p.notes} finding${p.notes === 1 ? '' : 's'}</span>` : ''}</span>
		</button>`);
		node.addEventListener('click', () => openProcedure(p.id).catch((e) => alert(e.message)));
		nodes.push(node);
	}
	if (!items.length) {
		nodes.push(el(`<div class="none">${procState.list.length ? 'No procedure matches.' : 'No procedures yet. Make one with New procedure; Claude sessions add them with <code>pb proc put &lt;file&gt;</code>.'}</div>`));
	}
	$('#proc-list').replaceChildren(...nodes);
}

function drawProcedurePane() {
	const pane = $('#proc-pane');
	if (procState.view === 'edit') {
		return;
	}
	if (procState.view === 'inbox') {
		return drawProcedureInbox(pane);
	}
	if (procState.view === 'history') {
		return;
	}
	if (procState.view !== 'detail' || !procState.rec) {
		pane.replaceChildren(el(`<div class="none doc-empty">Pick a procedure on the left.<br>Procedures are the known ways of testing things (a hidden display, silent audio, Chrome with the real GPU...). They are the same in every project, and a project can add its own. Sessions read the matching one before they run anything that opens a window, plays sound or uses the GPU; you edit them here, and you decide what the findings they send back change.</div>`));
		return;
	}
	const r = procState.rec;
	const section = ([key, label]) => (r[key] && r[key].trim() ? `<h3>${esc(label)}</h3>${md(r[key])}` : '');
	const checks = (r.checks || []).length ? `<h3>Checks <span class="hint">pb proc check ${esc(r.id)} runs them on the machine it is typed on</span></h3>${r.checks.map((c) => `<div class="proc-check"><strong>${esc(c.name)}</strong>${c.desc ? ` <span class="hint">${esc(c.desc)}</span>` : ''}<pre class="report-text">${esc(c.run)}</pre>${c.fix ? `<div class="hint">Fix: ${esc(c.fix)}</div>` : ''}</div>`).join('')}` : '';
	const files = (r.files || []).length ? `<h3>Files</h3><ul>${r.files.map((f) => `<li><button type="button" class="link" data-file="${esc(f.name)}">${esc(f.name)}</button> <span class="hint">${f.size} bytes</span></li>`).join('')}</ul><div class="hint">pb proc ${esc(r.id)} --files &lt;dir&gt; writes them</div><pre class="report-text" id="proc-file-view" hidden></pre>` : '';
	const v = r.lastVerified;
	const notes = (r.notes || []).filter((n) => n.status === 'pending');
	const done = (r.notes || []).filter((n) => n.status !== 'pending');
	const noteHtml = (n) => procNoteHtml({ ...n, procedure: r.id, scope: r.scope });
	pane.replaceChildren(el(`<div class="proc-detail">
		<div class="doc-head">
			<div class="doc-head-text"><h2>${esc(r.title)}</h2>
				<div class="doc-meta"><code>${esc(r.id)}</code>${r.scope !== 'global' ? `<span class="tag claim">${esc(r.scope)}</span>` : '<span class="tag">global</span>'}${r.extends && r.extends !== r.id ? `<span class="tag">extends ${esc(r.extends)}</span>` : ''}${(r.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}<span>version ${r.version} · ${esc(ago(r.updated))} by ${esc(byWhom(r.updatedBy))}</span></div>
				<div class="doc-meta">${procStatusTag(r)}${v ? `<span>${v.ok ? 'worked' : 'broke'} for ${esc(v.by)}${v.project ? ` in ${esc(v.project)}` : ''}${v.note ? `: ${esc(v.note)}` : ''}</span>` : ''}</div>
				${r.source ? `<div class="hint">Source: ${esc(r.source)}</div>` : ''}
			</div>
			<div class="doc-actions">
				<button type="button" data-act="edit">Edit</button>
				${r.scope === 'global' ? '<button type="button" data-act="override">Change for this project only</button>' : ''}
				<button type="button" data-act="history">History</button>
				<button type="button" data-act="delete">Delete</button>
			</div>
		</div>
		${r.review && r.review !== 'approved' ? `<div class="doc-banner proc-sugg" data-procedure="${esc(r.id)}"><strong>${r.review === 'deferred' ? 'Suggested by a session; you deferred it' : r.review === 'rejected' ? 'Suggested by a session; you rejected it' : 'Suggested by a session, waiting for you'}</strong>
			<div class="hint">Sessions can use it meanwhile, marked as a suggestion. Approve makes it a normal procedure; Reject hides it and keeps it so it is not suggested again; Defer moves it out of the waiting list for now.</div>
			<div class="proc-note-actions"><button type="button" class="primary" data-act="approve">Approve</button>${r.review !== 'rejected' ? '<button type="button" data-act="reject-proc">Reject</button>' : ''}${r.review !== 'deferred' ? '<button type="button" data-act="defer-proc">Defer</button>' : ''}</div></div>` : ''}
		${notes.length ? `<div class="doc-banner"><strong>${notes.length} finding${notes.length === 1 ? '' : 's'} waiting for you</strong>${notes.map(noteHtml).join('')}</div>` : ''}
		<div class="doc-body format-markdown"><div class="doc-md">${PROC_SECTIONS.map(section).join('')}${checks}${PROC_AFTER.map(section).join('')}${files}</div></div>
		${done.length ? `<details class="proc-done"><summary>${done.length} earlier finding${done.length === 1 ? '' : 's'}</summary>${done.map((n) => `<div class="hint">${esc(n.at.slice(0, 10))} ${esc(n.by)}: ${esc(n.text)} (${esc(n.status)})</div>`).join('')}</details>` : ''}
	</div>`));
	pane.onclick = (e) => procClick(e).catch((err) => alert(err.message));
}

function procNoteHtml(n) {
	return `<div class="proc-note" data-procedure="${esc(n.procedure)}" data-scope="${esc(n.scope)}" data-note="${esc(n.id)}">
		<div class="doc-meta"><span>${esc(n.at.slice(0, 10))}</span><span>${esc(n.by)}${n.project ? ` in ${esc(n.project)}` : ''}</span>${n.title ? `<code>${esc(n.procedure)}</code>` : ''}</div>
		<div class="proc-note-text">${esc(n.text)}</div>
		<div class="proc-note-actions"><label>Add it to <select data-fold>${PROC_FOLD.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
			<button type="button" class="primary" data-act="fold">Fold in</button>
			<button type="button" data-act="reject">Reject</button>
			<button type="button" data-act="defer">Defer</button>
			<button type="button" data-act="open">Open the procedure</button></div>
	</div>`;
}

function drawProcedureInbox(pane) {
	pane.onclick = (e) => procClick(e).catch((err) => alert(err.message));
	const notes = procState.notes;
	const sugg = procState.suggested || [];
	const suggHtml = sugg.map((p) => `<div class="proc-note proc-sugg" data-procedure="${esc(p.id)}">
		<div class="doc-meta"><span>${esc((p.updated || '').slice(0, 10))}</span><span>${esc(byWhom(p.updatedBy))}</span><code>${esc(p.id)}</code><span class="tag needed">suggested procedure</span></div>
		<div class="proc-note-text"><strong>${esc(p.title)}</strong>${p.useWhen ? `: use when ${esc(p.useWhen)}` : ''}</div>
		<div class="proc-note-actions"><button type="button" class="primary" data-act="approve">Approve</button><button type="button" data-act="reject-proc">Reject</button><button type="button" data-act="defer-proc">Defer</button><button type="button" data-act="open">Read it first</button></div>
	</div>`).join('');
	pane.replaceChildren(el(`<div class="proc-detail">${sugg.length ? `<div class="doc-head"><div class="doc-head-text"><h2>Suggested procedures</h2>
		<div class="hint">A Claude session wrote a new procedure with <code>pb proc put</code>. Sessions can use it meanwhile, marked as a suggestion. Approve makes it a normal procedure; Reject hides it (kept, so it is not suggested again); Defer takes it off this list for now.</div></div></div>${suggHtml}` : ''}<div class="doc-head"><div class="doc-head-text"><h2>Findings waiting for you</h2>
		<div class="hint">A Claude session found a trap or a change while using a procedure and sent it with <code>pb proc note</code>. Nothing changes a procedure until you say so: Fold in adds it as a dated line to the section you pick; Reject keeps the procedure as it is; Defer puts it aside (it stays under the procedure's earlier findings). To word it yourself, open the procedure and edit it, then reject the finding.</div></div></div>
		${notes.length ? notes.map(procNoteHtml).join('') : '<div class="none">Nothing is waiting.</div>'}</div>`));
}

async function openProcedure(id, quiet) {
	const item = procState.list.find((p) => p.id === id);
	procState.rec = await api('GET', procPath(item, `/${encodeURIComponent(id)}`));
	procState.id = id;
	procState.view = 'detail';
	if (!quiet) {
		$('#proc-pane').scrollTop = 0;
	}
	drawProcedures();
}

async function procClick(e) {
	const file = e.target.closest('[data-file]');
	if (file) {
		const files = await api('GET', procPath(procState.rec, `/${encodeURIComponent(procState.id)}/files`));
		const f = files.files.find((x) => x.name === file.dataset.file);
		const view = $('#proc-file-view');
		view.hidden = false;
		view.textContent = f ? f.content : '(file not found)';
		return;
	}
	const act = e.target.closest('[data-act]');
	if (!act) {
		return;
	}
	const sugg = act.closest('.proc-sugg');
	if (sugg) {
		const id = sugg.dataset.procedure;
		if (act.dataset.act === 'open') {
			return openProcedure(id);
		}
		const decision = { approve: 'approved', 'reject-proc': 'rejected', 'defer-proc': 'deferred' }[act.dataset.act];
		if (decision) {
			const item = procState.list.find((p) => p.id === id) || procState.rec;
			await api('POST', procPath(item, `/${encodeURIComponent(id)}/review`), { decision });
			await refreshProcedures();
			if (procState.view === 'detail') {
				await openProcedure(procState.id, true);
			}
			return;
		}
	}
	const note = act.closest('.proc-note');
	if (note) {
		const id = note.dataset.procedure;
		const item = procState.list.find((p) => p.id === id);
		if (act.dataset.act === 'open') {
			return openProcedure(id);
		}
		const body = act.dataset.act === 'fold' ? { status: 'folded', foldInto: $('[data-fold]', note).value } : { status: act.dataset.act === 'defer' ? 'deferred' : 'rejected' };
		await api('PATCH', procPath(item, `/${encodeURIComponent(id)}/notes/${encodeURIComponent(note.dataset.note)}`), body);
		await refreshProcedures();
		if (procState.view === 'detail') {
			await openProcedure(procState.id, true);
		}
		return;
	}
	const r = procState.rec;
	if (act.dataset.act === 'edit') {
		return editProcedure({ id: r.id, scope: r.scope, version: r.version, text: await procText(procPath(r, `/${encodeURIComponent(r.id)}?format=markdown`)) });
	}
	if (act.dataset.act === 'override') {
		return editProcedure({ id: r.id, scope: 'project', version: null, create: true, text: await procText(`/api/procedures/${encodeURIComponent(r.id)}?format=markdown`),
			hint: 'This saves a copy for this project only. It replaces the global one here; every other project keeps the global text. Add "extends: ' + r.id + '" to the header to keep the global text and add to it instead.' });
	}
	if (act.dataset.act === 'history') {
		const list = await api('GET', procPath(r, `/${encodeURIComponent(r.id)}/history`));
		$('#proc-pane').replaceChildren(el(`<div class="proc-detail"><div class="doc-head"><div class="doc-head-text"><h2>History: ${esc(r.title)}</h2></div><div class="doc-actions"><button type="button" data-act="back">Back</button></div></div>
			<table class="access-table"><tr><th>Version</th><th>When</th><th>Who</th><th>What changed</th></tr>${list.map((h) => `<tr><td>v${h.version}</td><td>${esc(h.at.slice(0, 16).replace('T', ' '))}</td><td>${esc(h.by)}</td><td>${esc(h.note || '')}</td></tr>`).join('')}</table></div>`));
		$('#proc-pane').onclick = (ev) => {
			if (ev.target.closest('[data-act="back"]')) {
				openProcedure(r.id, true).catch(() => {});
			}
		};
		return;
	}
	if (act.dataset.act === 'delete') {
		if (!confirm(`Delete the procedure "${r.title}"${r.scope === 'global' ? ' for every project' : ''}? Its history goes with it.`)) {
			return;
		}
		await api('DELETE', procPath(r, `/${encodeURIComponent(r.id)}`));
		procState.view = 'none';
		procState.id = null;
		await refreshProcedures();
	}
}

const PROC_NEW = `---
id: my-procedure
title: What it does, in a few words
tags: gui
triggers: words a task would use when this applies
---
## Use when

## Don't use when

## Steps

## Checks

### a check
\`\`\`sh
true
\`\`\`
Fix: what to do when it fails

## Traps

## Cleanup
`;

function editProcedure({ id, scope, version, text, create, hint }) {
	procState.view = 'edit';
	procState.edit = { id, scope, version, create: !!create || !id };
	const pane = $('#proc-pane');
	pane.onclick = null;
	pane.replaceChildren(el(`<div class="proc-detail"><div class="doc-head"><div class="doc-head-text"><h2>${id && !create ? `Edit ${esc(id)}` : 'New procedure'}</h2>
		<div class="hint">${hint ? `${esc(hint)}<br>` : ''}Header between the --- lines, then a "## Section" for each part. The sections: Use when, Don't use when, Prerequisites, Required flags, Forbidden flags, Steps, Checks (each check is a "### name" heading, a fenced command that exits 0 for pass, and a "Fix:" line), Traps, Cleanup, Evidence, Example, Brief. <code>pb proc template</code> prints this format.</div></div></div>
		${id && !create ? '' : `<div class="proc-scope"><label><input type="radio" name="proc-scope" value="global" ${scope === 'project' ? '' : 'checked'}> Every project</label> <label><input type="radio" name="proc-scope" value="project" ${scope === 'project' ? 'checked' : ''}> This project only</label></div>`}
		<textarea id="proc-text" class="proc-text" spellcheck="false"></textarea>
		<div class="doc-actions"><button type="button" class="primary" id="proc-save">Save</button><button type="button" id="proc-cancel">Cancel</button><span class="hint" id="proc-msg"></span></div></div>`));
	$('#proc-text').value = text || PROC_NEW;
	$('#proc-cancel').onclick = () => {
		procState.view = procState.id ? 'detail' : 'none';
		drawProcedures();
	};
	$('#proc-save').onclick = async () => {
		const ed = procState.edit;
		const radio = $('input[name="proc-scope"]:checked');
		const scopeNow = radio ? radio.value : ed.scope;
		const asProject = scopeNow === 'project' || scopeNow === 'override';
		const target = asProject ? P('/procedures') : '/api/procedures';
		const body = { markdown: $('#proc-text').value, ...(ed.create ? {} : { ifVersion: ed.version }) };
		try {
			let rec;
			if (ed.create) {
				const textId = (/^id:\s*(\S+)/m.exec(body.markdown) || [])[1];
				const had = textId ? await api('GET', `${target}/${encodeURIComponent(textId)}?raw=1`).then((x) => x.scope === (asProject ? 'project' : 'global') || x.scope === 'override', () => false) : false;
				rec = had ? await api('PUT', `${target}/${encodeURIComponent(textId)}`, body) : await api('POST', target, body);
			} else {
				rec = await api('PUT', `${target}/${encodeURIComponent(ed.id)}`, body);
			}
			procState.view = 'detail';
			procState.id = rec.id;
			await refreshProcedures();
			await openProcedure(rec.id, true);
		} catch (err) {
			$('#proc-msg').textContent = err.message;
		}
	};
}

$('#new-procedure').addEventListener('click', () => editProcedure({ scope: 'global', text: PROC_NEW }));
$('#proc-filter').addEventListener('input', (e) => {
	procState.filter = e.target.value;
	drawProcedureList();
});
