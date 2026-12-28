'use strict';
// The Resources tab: premade assets every project shares (lib/resources.js on the server). Global, like research: it does
// not change with the project. Plain script, loaded before app.js; it uses app.js's helpers when called.

const SHELF_KINDS = { model: '3D models', texture: 'Textures', material: 'Materials', hdri: 'Skies (HDRI)', sprite: 'Sprites', tileset: 'Tilesets', animation: 'Animation', icon: 'Icons', ui: 'UI kits', font: 'Fonts', image: 'Images', vector: 'Vectors', sound: 'Sounds', music: 'Music', voice: 'Voices', shader: 'Shaders', template: 'Templates', code: 'Code', other: 'Other' };
const SHELF_SHIP = { yes: 'Can ship', conditions: 'Can ship, with conditions', check: 'Licence not checked', no: 'Reference only' };
const SHELF_PAGE = 60;
const SHELF_CHUNK = 32 * 1024 * 1024;

const shelf = {
	r: null, // the last answer: {state, total, items, kinds, all, bytes, partial}
	q: '',
	kind: '',
	ship: '',
	limit: SHELF_PAGE,
	open: null, // the open resource, file list and all
	form: false, // the add or edit form is up
	busy: false, // files are going up
	loadedAt: 0,
	seq: 0,
};

function shelfSize(n) {
	return n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(n ? 1 : 0, Math.round(n / 1e3))} KB`;
}

const shelfCount = (n, one) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;
const shelfFile = (id, p, dl) => `${BASE}/api/resources/${encodeURIComponent(id)}/file/${p.split('/').map(encodeURIComponent).join('/')}${dl ? '?dl=1' : ''}`;
const shelfIs = (p, what) => ({ image: /\.(png|jpe?g|webp|gif|svg)$/i, audio: /\.(mp3|ogg|oga|opus|wav|flac|m4a|aac)$/i, video: /\.(mp4|webm|m4v)$/i })[what].test(p);

async function loadShelf() {
	const seq = ++shelf.seq;
	const q = new URLSearchParams({ facets: '1', limit: String(shelf.limit) });
	for (const k of ['q', 'kind', 'ship']) {
		if (shelf[k]) {
			q.set(k, shelf[k]);
		}
	}
	try {
		const r = await api('GET', `/api/resources?${q}`);
		if (seq !== shelf.seq) {
			return; // a later search has been asked for
		}
		shelf.r = r;
		shelf.error = '';
		shelf.loadedAt = Date.now();
	} catch (e) {
		shelf.error = e.message;
	}
	renderShelf();
}

function shelfShown() {
	if (Date.now() - shelf.loadedAt > 15000) {
		loadShelf();
	}
	renderShelf();
}

function renderShelf() {
	const r = shelf.r;
	$('#badge-resources').textContent = r && r.all ? r.all : '';
	const list = $('#shelf-list');
	const view = $('#shelf-view');
	const away = !!(shelf.open || shelf.form);
	list.hidden = away;
	view.hidden = !away;
	$('#shelf-tools').hidden = away;
	if (away) {
		return;
	}
	if (!r) {
		list.replaceChildren(el(`<div class="none">${shelf.error ? esc(shelf.error) : 'Loading...'}</div>`));
		return;
	}
	$('#shelf-add').disabled = r.state !== 'ready';
	const notice = $('#shelf-notice');
	notice.hidden = r.state === 'ready';
	notice.textContent = r.state === 'off' ? 'Resources are not set up on this server yet. They need a MongoDB address: see Resources in docs/operations.md.'
		: `The database is not answering, so this list comes from the backup. You can search and download, but not add or change anything.${r.why ? ` (${r.why})` : ''}`;
	const kinds = Object.entries(r.kinds || {}).sort((a, b) => b[1] - a[1]);
	$('#shelf-kinds').replaceChildren(...(kinds.length ? [['', r.all], ...kinds] : []).map(([k, n]) => {
		const b = el(`<button type="button" class="shelf-chip" aria-pressed="${shelf.kind === k}">${esc(k ? SHELF_KINDS[k] || k : 'Everything')} <span>${n}</span></button>`);
		b.addEventListener('click', () => {
			shelf.kind = k;
			shelf.limit = SHELF_PAGE;
			loadShelf();
		});
		return b;
	}));
	const nodes = r.items.map((x) => {
		const n = el(`<button type="button" class="shelf-card">
			<span class="shelf-pic${x.preview ? '' : ' blank'}">${x.preview ? `<img src="${esc(shelfFile(x.id, x.preview))}" alt="" loading="lazy">` : esc((x.formats[0] || x.kind).toUpperCase())}</span>
			<span class="shelf-name">${esc(x.title)}</span>
			<span class="doc-meta"><span>${esc(x.kind)}</span><span>${esc(shelfCount(x.files, 'file'))}, ${esc(shelfSize(x.bytes))}</span></span>
			<span class="shelf-ship ${esc(x.ship)}">${esc(SHELF_SHIP[x.ship])}</span>
		</button>`);
		n.addEventListener('click', () => openShelf(x.id));
		return n;
	});
	const empty = r.state === 'off' ? '' : r.all ? 'Nothing matches. Try fewer or other words.' : 'Nothing here yet. Add the first asset, or have a session share one with <code>pb res add</code>.';
	list.replaceChildren(
		...(r.partial ? [el('<p class="muted">Nothing has all of those words. These come closest:</p>')] : []),
		nodes.length ? el('<div class="shelf-grid"></div>') : el(`<div class="none">${empty}</div>`),
		...(r.total > nodes.length ? [el(`<button type="button" class="shelf-more">Show more (${r.total - nodes.length} left)</button>`)] : []),
	);
	if (nodes.length) {
		$('.shelf-grid', list).append(...nodes);
	}
	const more = $('.shelf-more', list);
	if (more) {
		more.addEventListener('click', () => {
			shelf.limit += SHELF_PAGE;
			loadShelf();
		});
	}
}

async function openShelf(id) {
	try {
		shelf.open = await api('GET', `/api/resources/${encodeURIComponent(id)}`);
	} catch (e) {
		shelf.open = null;
		alert(e.message);
	}
	shelf.form = false;
	if (state.tab === 'resources') {
		setHash();
		window.scrollTo(0, 0);
	}
	renderShelf();
	renderShelfView();
}

function closeShelf() {
	shelf.open = null;
	shelf.form = false;
	setHash();
	shelfShown();
}

function renderShelfView() {
	const e = shelf.open;
	if (!e || shelf.form) {
		return;
	}
	const files = e.files.filter((f) => f.path !== '_preview.jpg').sort((a, b) => idCompare(a.path, b.path));
	const pics = e.files.filter((f) => shelfIs(f.path, 'image') && (f.size < 3e6 || f.path === e.preview)).sort((a, b) => (b.path === e.preview) - (a.path === e.preview)).slice(0, 12);
	const heard = files.filter((f) => shelfIs(f.path, 'audio')).slice(0, 12);
	const seen = files.filter((f) => shelfIs(f.path, 'video')).slice(0, 4);
	const canEdit = shelf.r ? shelf.r.state === 'ready' : true;
	const cmd = `pb res get ${e.id}`;
	const link = /^https?:\/\//i.test(e.source) ? `<a href="${esc(e.source)}" target="_blank" rel="noopener noreferrer">${esc(e.source)}</a>` : esc(e.source);
	const node = el(`<article class="doc-pane shelf-open">
		<button type="button" data-act="back" class="link">Back to all resources</button>
		<div class="doc-head">
			<div><h2>${esc(e.title)}</h2><div class="doc-meta"><span class="tag">${esc(e.kind)}</span>${e.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div></div>
			<div class="doc-actions">${files.length ? `<a class="button" href="${BASE}/api/resources/${encodeURIComponent(e.id)}/zip">Download all (${esc(shelfSize(e.bytes))})</a>` : ''}${canEdit ? '<button type="button" data-act="more">Add files</button><button type="button" data-act="edit">Edit</button><button type="button" data-act="delete">Delete</button>' : ''}</div>
		</div>
		${pics.length ? `<div class="media shelf-pics">${pics.map((f) => `<figure><img src="${esc(shelfFile(e.id, f.path))}" alt="${esc(f.path)}" loading="lazy"></figure>`).join('')}</div>` : ''}
		${e.description ? `<div class="doc-md">${md(e.description)}</div>` : ''}
		<table class="research-facts">
			<tr><th>Licence</th><td><span class="shelf-ship ${esc(e.licence.ship)}">${esc(SHELF_SHIP[e.licence.ship])}</span> ${esc(e.licence.name)}${e.licence.note ? `<br>${esc(e.licence.note)}` : ''}</td></tr>
			${e.source ? `<tr><th>Source</th><td>${link}</td></tr>` : ''}
			${e.author ? `<tr><th>Author</th><td>${esc(e.author)}</td></tr>` : ''}
			<tr><th>Added</th><td>${esc(e.created.slice(0, 10))}${e.project ? ` for ${esc(e.project)}` : ''} by ${esc(e.createdBy || 'a session')}</td></tr>
			<tr><th>In a project</th><td><code>${esc(cmd)}</code> <button type="button" data-act="copy">Copy</button></td></tr>
		</table>
		${seen.map((f) => `<figure class="shelf-play"><video src="${esc(shelfFile(e.id, f.path))}" controls preload="metadata"></video><figcaption>${esc(f.path)}</figcaption></figure>`).join('')}
		${heard.map((f) => `<figure class="shelf-play"><figcaption>${esc(f.path)}</figcaption><audio src="${esc(shelfFile(e.id, f.path))}" controls preload="none"></audio></figure>`).join('')}
		<h3>${esc(shelfCount(files.length, 'file'))}</h3>
		${files.length > 15 ? '<input class="filter" type="search" placeholder="Filter files" aria-label="Filter files">' : ''}
		<ul class="shelf-files"></ul>
	</article>`);
	const rows = (f) => {
		const hits = files.filter((x) => !f || x.path.toLowerCase().includes(f.toLowerCase()));
		$('.shelf-files', node).replaceChildren(...hits.slice(0, 300).map((x) => el(`<li><a href="${esc(shelfFile(e.id, x.path, true))}" download>${esc(x.path)}</a> <span class="muted">${esc(shelfSize(x.size))}</span></li>`)),
			...(hits.length > 300 ? [el(`<li class="muted">and ${hits.length - 300} more: filter to find them</li>`)] : []));
	};
	rows('');
	const filter = $('.filter', node);
	if (filter) {
		filter.addEventListener('input', () => rows(filter.value.trim()));
	}
	node.addEventListener('click', async (ev) => {
		const act = ev.target.dataset && ev.target.dataset.act;
		if (act === 'back') {
			closeShelf();
		} else if (act === 'copy') {
			copyText(cmd, ev.target);
		} else if (act === 'edit' || act === 'more') {
			shelfForm(e, act === 'more');
		} else if (act === 'delete' && confirm(`Delete "${e.title}" and its ${shelfCount(files.length, 'file')} from the server? This cannot be undone.`)) {
			try {
				await api('DELETE', `/api/resources/${encodeURIComponent(e.id)}`);
				shelf.loadedAt = 0;
				closeShelf();
			} catch (err) {
				alert(err.message);
			}
		}
	});
	$('#shelf-view').replaceChildren(node);
}

const SHELF_HASH_MAX = 256 * 1024 * 1024;

// A file's sha256, or '' where the browser cannot say: a plain http address, or a file too big to hold in memory. The
// server still keeps such a file once; it only has to be sent first.
async function shelfSha(file) {
	if (!window.crypto || !crypto.subtle || file.size > SHELF_HASH_MAX) {
		return '';
	}
	const sum = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
	return [...new Uint8Array(sum)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// One file, in chunks a proxy lets through. XHR would show finer progress; chunks are enough. When the server has the
// content already (known), it is asked to share its copy first.
async function shelfUpload(id, file, name, replace, sha, known, onBytes) {
	let link = known;
	for (let offset = 0; ;) {
		const chunk = link ? new Blob([]) : file.slice(offset, offset + SHELF_CHUNK);
		const res = await fetch(`${BASE}/api/resources/${encodeURIComponent(id)}/files?path=${encodeURIComponent(name)}&size=${file.size}&offset=${offset}${sha ? `&sha256=${sha}` : ''}${link ? '&link=1' : ''}${replace ? '&replace=1' : ''}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'X-PB-Actor': 'user' }, body: chunk });
		const data = await res.json().catch(() => ({}));
		if (res.status === 409 && Number.isFinite(data.have) && (link || data.have !== offset)) {
			link = false;
			offset = data.have; // the server lacks it after all, or an earlier try got that far
			continue;
		}
		if (!res.ok) {
			throw new Error(`${name}: ${data.error || res.status}`);
		}
		if (data.done) {
			onBytes(file.size - offset);
			return;
		}
		onBytes(chunk.size);
		offset = data.have;
	}
}

// Add (e is null), edit, or more files for one that exists.
function shelfForm(e, filesOnly) {
	shelf.form = true;
	const v = e || { title: '', kind: 'model', tags: [], description: '', source: '', author: '', licence: { name: '', ship: 'check', note: '' } };
	const options = (o, now) => Object.entries(o).map(([k, t]) => `<option value="${k}"${k === now ? ' selected' : ''}>${esc(t)}</option>`).join('');
	const picker = `<fieldset class="shelf-pick"><legend>Files</legend>
		<label class="inline">Choose files <input type="file" name="files" multiple></label>
		<label class="inline">or a whole folder <input type="file" name="folder" webkitdirectory multiple></label>
		${e ? '<label class="inline"><input type="checkbox" name="replace"> Replace files that have the same name</label>' : ''}</fieldset>`;
	const form = el(`<form class="research-form doc-pane">
		<h2>${!e ? 'Add a resource' : filesOnly ? `Add files to ${esc(e.title)}` : `Edit ${esc(e.title)}`}</h2>
		${filesOnly ? picker : `
		<label>What it is <input name="title" required maxlength="200" value="${esc(v.title)}" placeholder="Oak floorboards, seamless 2K PBR"></label>
		<label>Kind <select name="kind">${options(SHELF_KINDS, v.kind)}</select></label>
		<label>Tags, separated by commas <input name="tags" value="${esc(v.tags.join(', '))}" placeholder="wood, floor, seamless, realistic"></label>
		<label>Description (style, size, what it suits) <textarea name="description" rows="4">${esc(v.description)}</textarea></label>
		<label>Licence <input name="licence" required value="${esc(v.licence.name)}" placeholder="CC0, CC BY 4.0, Fab Standard, made here, unknown"></label>
		<label>May it go in a finished product? <select name="ship">${e ? '' : '<option value="">Work it out from the licence</option>'}${options(SHELF_SHIP, e ? v.licence.ship : '')}</select></label>
		<label>Licence conditions <input name="licenceNote" value="${esc(v.licence.note)}" placeholder="Credit the author; never hand out the files"></label>
		<label>Where it came from <input name="source" value="${esc(v.source)}" placeholder="https://..."></label>
		<label>Author or seller <input name="author" value="${esc(v.author)}"></label>
		${e ? '' : picker}`}
		<div class="doc-actions"><button type="submit" class="primary">${!e ? 'Add resource' : filesOnly ? 'Add files' : 'Save'}</button><button type="button" data-act="cancel">Cancel</button></div>
		<div class="shelf-progress" hidden><progress max="1" value="0"></progress> <span></span></div>
		<div class="err" role="alert" hidden></div>
	</form>`);
	const back = () => {
		shelf.form = false;
		if (e) {
			renderShelf();
			renderShelfView();
		} else {
			closeShelf();
		}
	};
	$('[data-act=cancel]', form).addEventListener('click', () => {
		if (!shelf.busy || confirm('Files are still going up. Leave anyway? What has gone up is kept.')) {
			back();
		}
	});
	let made = null; // so a second try after a failed upload does not make a second resource
	form.addEventListener('submit', async (ev) => {
		ev.preventDefault();
		if (shelf.busy) {
			return;
		}
		const f = form.elements;
		const err = $('.err', form);
		const bar = $('.shelf-progress', form);
		// A folder's own name is left out of the paths, as pb res add does.
		const files = !f.files ? [] : [...[...f.files.files].map((x) => [x, x.name]), ...[...f.folder.files].map((x) => [x, x.webkitRelativePath.split('/').slice(1).join('/') || x.name])].filter(([, n]) => !n.split('/').some((p) => p.startsWith('.')));
		err.hidden = true;
		shelf.busy = true;
		$('[type=submit]', form).disabled = true;
		try {
			if ((filesOnly || !e) && !files.length) {
				throw new Error('Choose the files first.');
			}
			const shas = [];
			for (const [file, name] of files) {
				bar.hidden = false;
				$('span', bar).textContent = `Checking ${name}`;
				shas.push(await shelfSha(file));
			}
			const { known } = files.length ? await api('POST', '/api/resources/known', { sha256: shas.filter(Boolean) }) : { known: {} };
			const elsewhere = shas.map((s) => known[s]).filter((k) => k && k.id !== (e ? e.id : made));
			if (files.length && elsewhere.length === files.length && !confirm(`The library has ${files.length === 1 ? 'this file' : 'all of these files'} already, in: ${[...new Set(elsewhere.map((k) => k.id))].join(', ')}. Add ${files.length === 1 ? 'it' : 'them'} again?`)) {
				bar.hidden = true;
				return;
			}
			let id = e ? e.id : made;
			if (!filesOnly && !made) {
				const body = { title: f.title.value, kind: f.kind.value, tags: f.tags.value, description: f.description.value, licence: f.licence.value, licenceNote: f.licenceNote.value, source: f.source.value, author: f.author.value, ...(f.ship.value ? { ship: f.ship.value } : {}) };
				id = (e ? await api('PATCH', `/api/resources/${encodeURIComponent(e.id)}`, body) : await api('POST', '/api/resources', body)).id;
				made = e ? null : id;
			}
			const total = files.reduce((n, [x]) => n + x.size, 0);
			let sent = 0;
			let count = 0;
			for (const [file, name] of files) {
				const sha = shas[count];
				$('span', bar).textContent = `${++count} of ${files.length}: ${name}`;
				await shelfUpload(id, file, name, !!made || !!(f.replace && f.replace.checked), sha, !!known[sha], (n) => {
					sent += n;
					$('progress', bar).value = total ? sent / total : 1;
				});
			}
			shelf.loadedAt = 0;
			shelf.busy = false;
			if (form.isConnected) {
				await openShelf(id);
			}
			loadShelf();
		} catch (x) {
			err.hidden = false;
			err.textContent = x.message;
		} finally {
			shelf.busy = false;
			$('[type=submit]', form).disabled = false;
		}
	});
	$('#shelf-view').replaceChildren(form);
	renderShelf();
	form.elements[filesOnly ? 'files' : 'title'].focus();
}

// The server says something changed (every project's stream carries these).
const shelfChanged = debounceShelf(() => {
	loadShelf();
	const id = shelf.open && !shelf.form && shelf.open.id;
	if (id) {
		api('GET', `/api/resources/${encodeURIComponent(id)}`).then((e) => {
			if (shelf.open && shelf.open.id === id && !shelf.form && e.version !== shelf.open.version) {
				shelf.open = e;
				renderShelfView();
			}
		}).catch(() => {});
	}
}, 500);

function debounceShelf(fn, ms) {
	let t = null;
	return () => {
		clearTimeout(t);
		t = setTimeout(fn, ms);
	};
}

window.addEventListener('load', () => {
	loadShelf(); // for the count on the tab
	const search = debounceShelf(loadShelf, 150);
	$('#shelf-q').addEventListener('input', () => {
		shelf.q = $('#shelf-q').value.trim();
		shelf.limit = SHELF_PAGE;
		search();
	});
	$('#shelf-ship').addEventListener('change', () => {
		shelf.ship = $('#shelf-ship').value;
		loadShelf();
	});
	$('#shelf-add').addEventListener('click', () => shelfForm(null));
});
