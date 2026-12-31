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
	mode: 'packs', // or 'files': single files, whichever pack they are in
	family: '', // the family whose packs are listed
	found: null, // the last answer about files
	view3d: null, // the running 3D view
	chosen: new Set(), // files ticked in the open resource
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
const shelfIs = (p, what) => ({ image: /\.(png|jpe?g|webp|gif|svg)$/i, audio: /\.(mp3|ogg|oga|opus|wav|flac|m4a|aac)$/i, video: /\.(mp4|webm|m4v)$/i, model: /\.(glb|gltf|fbx|obj)$/i })[what].test(p);
const shelfZip = (id, folder) => `${BASE}/api/resources/${encodeURIComponent(id)}/zip${folder ? `?path=${encodeURIComponent(folder)}` : ''}`;
const shelfShip = (ship) => `<span class="shelf-ship ${esc(ship)}">${esc(SHELF_SHIP[ship])}</span>`;

// What the address names on this tab: an open resource, or a family. And back again.
const shelfAt = () => (shelf.open ? shelf.open.id : shelf.family ? `family:${shelf.family}` : '');

function shelfGo(at) {
	if (!at.startsWith('family:')) {
		return openShelf(at);
	}
	shelfStop3d();
	Object.assign(shelf, { open: null, form: false, family: at.slice(7), mode: 'packs', limit: SHELF_PAGE });
	setHash();
	window.scrollTo(0, 0);
	return loadShelf();
}

async function loadShelf() {
	const seq = ++shelf.seq;
	const files = shelf.mode === 'files';
	const q = new URLSearchParams({ facets: '1', group: '1', limit: files ? '0' : String(shelf.limit) });
	for (const k of ['q', 'kind', 'ship', 'family']) {
		if (shelf[k]) {
			q.set(k, shelf[k]);
		}
	}
	try {
		const ask = new URLSearchParams(q);
		ask.set('limit', String(shelf.limit));
		const [r, found] = await Promise.all([api('GET', `/api/resources?${q}`), files && (shelf.q || shelf.kind || shelf.family) ? api('GET', `/api/resources/files?${ask}`) : null]);
		if (seq !== shelf.seq) {
			return; // a later search has been asked for
		}
		shelf.r = r;
		shelf.found = found;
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
	const files = shelf.mode === 'files';
	document.querySelectorAll('#shelf-mode button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === shelf.mode)));
	$('#shelf-q').placeholder = files ? 'Search single files: door creak, gravel heavy, arrow left' : 'Search assets: wood floor, footstep, office chair';
	const from = files ? shelf.found : r;
	const nodes = files ? (from ? from.items.map(shelfHit) : []) : r.items.map((x) => (x.count ? shelfFamilyCard(x) : shelfCard(x)));
	const empty = r.state === 'off' ? '' : files && !from ? 'Type what the file is called, or pick a kind.' : r.all ? 'Nothing matches. Try fewer or other words.' : 'Nothing here yet. Add the first asset, or have a session share one with <code>pb res add</code>.';
	const player = files ? $('.shelf-player', list) : null; // a sound goes on playing while the search changes
	list.replaceChildren(
		...(shelf.family ? [shelfFamilyHead()] : []),
		...(from && from.partial ? [el('<p class="muted">Nothing has all of those words. These come closest:</p>')] : []),
		...(files && from && nodes.length ? [el(`<p class="muted">${esc(shelfCount(from.total, 'file'))}</p>`)] : []),
		nodes.length ? el(files ? '<ul class="shelf-hits"></ul>' : '<div class="shelf-grid"></div>') : el(`<div class="none">${empty}</div>`),
		...(from && from.total > nodes.length ? [el(`<button type="button" class="shelf-more">Show more (${(from.total - nodes.length).toLocaleString()} left)</button>`)] : []),
		...(player ? [player] : []),
	);
	if (nodes.length) {
		$(files ? '.shelf-hits' : '.shelf-grid', list).append(...nodes);
	}
	const more = $('.shelf-more', list);
	if (more) {
		more.addEventListener('click', () => {
			shelf.limit = Math.min(500, shelf.limit + SHELF_PAGE);
			loadShelf();
		});
		if (shelf.limit >= 500) {
			more.replaceWith(el('<p class="muted">Narrow the search to see the rest.</p>'));
		}
	}
}

function shelfCard(x) {
	const n = el(`<button type="button" class="shelf-card">
		<span class="shelf-pic${x.preview ? '' : ' blank'}">${x.preview ? `<img src="${esc(shelfFile(x.id, x.preview))}" alt="" loading="lazy">` : esc((x.formats[0] || x.kind).toUpperCase())}</span>
		<span class="shelf-name">${esc(x.title)}</span>
		<span class="doc-meta"><span>${esc(x.kind)}</span><span>${esc(shelfCount(x.files, 'file'))}, ${esc(shelfSize(x.bytes))}</span></span>
		${shelfShip(x.ship)}
	</button>`);
	n.addEventListener('click', () => openShelf(x.id));
	return n;
}

// Packs that belong together, as one card that opens into them.
function shelfFamilyCard(x) {
	const ships = Object.keys(x.ships);
	const n = el(`<button type="button" class="shelf-card family">
		<span class="shelf-pic${x.previews.length ? `  many n${x.previews.length}` : ' blank'}">${x.previews.length ? x.previews.map((p) => `<img src="${esc(shelfFile(p.id, p.preview))}" alt="" loading="lazy">`).join('') : esc(x.kinds[0].toUpperCase())}</span>
		<span class="shelf-name">${esc(x.family)} (${x.count} packs)</span>
		<span class="doc-meta"><span>${esc(x.kinds.slice(0, 3).join(', '))}${x.kinds.length > 3 ? ' and more' : ''}</span><span>${esc(shelfCount(x.files, 'file'))}, ${esc(shelfSize(x.bytes))}</span></span>
		${ships.length === 1 ? shelfShip(ships[0]) : '<span class="shelf-ship">Licences differ</span>'}
	</button>`);
	n.addEventListener('click', () => shelfGo(`family:${x.family}`));
	return n;
}

function shelfFamilyHead() {
	const n = el(`<div class="shelf-family"><button type="button" class="link">Back to all resources</button><h2>${esc(shelf.family)} <span class="muted">${shelf.r ? esc(shelfCount(shelf.r.total, 'pack')) : ''}</span></h2></div>`);
	$('button', n).addEventListener('click', () => {
		shelf.family = '';
		shelf.limit = SHELF_PAGE;
		setHash();
		loadShelf();
	});
	return n;
}

// One file found by a search: hear it, see it or turn it round, fetch it, or go to its pack.
function shelfHit(f) {
	const at = f.path.lastIndexOf('/') + 1;
	const lead = shelfIs(f.path, 'image') && f.size < 3e6 ? `<a class="shelf-lead" href="${esc(shelfFile(f.id, f.path))}" target="_blank" rel="noopener"><img src="${esc(shelfFile(f.id, f.path))}" alt="" loading="lazy"></a>`
		: shelfIs(f.path, 'audio') ? `<button type="button" class="shelf-lead" data-act="play" aria-label="Play ${esc(f.path.slice(at))}">&#9654;</button>`
			: shelfIs(f.path, 'model') ? `<button type="button" class="shelf-lead" data-act="3d" aria-label="View ${esc(f.path.slice(at))} in 3D">3D</button>`
				: `<span class="shelf-lead plain">${esc((f.path.split('.').pop() || '').slice(0, 5).toUpperCase())}</span>`;
	const n = el(`<li>${lead}
		<span class="shelf-what"><b>${esc(f.path.slice(at))}</b><span class="muted">${at ? `${esc(f.path.slice(0, at - 1))} in `: 'in '}<button type="button" class="link" data-act="pack">${esc(f.title)}</button></span></span>
		${shelfShip(f.ship)}<span class="muted shelf-size">${f.seconds ? `${shelfTime(f.seconds)}, ` : ''}${esc(shelfSize(f.size))}</span>
		<a class="button" href="${esc(shelfFile(f.id, f.path, true))}" download aria-label="Download ${esc(f.path.slice(at))}">Download</a></li>`);
	n.addEventListener('click', (ev) => {
		const act = (ev.target.closest('[data-act]') || { dataset: {} }).dataset.act;
		if (act === 'pack') {
			openShelf(f.id);
		} else if (act === '3d') {
			openShelf(f.id).then(() => shelfStart3d(f.path));
		} else if (act === 'play') {
			shelfPlay(f, n);
		}
	});
	return n;
}

const shelfTime = (s) => (s < 10 ? `${s.toFixed(1)} s` : `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`);
const shelfLength = (f) => el(`<span class="shelf-length">${f.seconds ? esc(shelfTime(f.seconds)) : ''}</span>`);

// One player for the whole list, at the bottom of it.
function shelfPlay(f, row) {
	const home = row.closest('#shelf-list, .shelf-open');
	let bar = $('.shelf-player', home);
	if (!bar) {
		bar = el('<div class="shelf-player"><span></span><audio controls></audio><small class="muted">Up and down keys: the one before, the next</small></div>');
		($('.shelf-dock', home) || home).append(bar);
	}
	$('span', bar).textContent = f.path.split('/').pop();
	const audio = $('audio', bar);
	// A big WAV or FLAC is played from a small copy the server makes, where the browser plays OGG; a download is the original.
	audio.src = audio.canPlayType('audio/ogg; codecs="vorbis"') ? shelfFile(f.id, f.path).replace('/file/', '/listen/') : shelfFile(f.id, f.path);
	audio.play().catch(() => {}); // the player itself says when a browser cannot
	home.querySelectorAll('.playing').forEach((x) => x.classList.remove('playing'));
	row.classList.add('playing');
	row.scrollIntoView({ block: 'nearest' });
}

// Up and down step through the sounds shown, playing each. Only once one plays, or from the search or filter box: otherwise
// the keys scroll the page as ever.
document.addEventListener('keydown', (ev) => {
	if (!['ArrowDown', 'ArrowUp'].includes(ev.key) || ev.ctrlKey || ev.altKey || ev.metaKey || ev.shiftKey || state.tab !== 'resources' || shelf.form || $('dialog[open]')) {
		return;
	}
	const home = shelf.open ? $('#shelf-view .shelf-open') : $('#shelf-list');
	const at = document.activeElement;
	const box = at && at.matches('#shelf-q, .shelf-open .filter');
	if (!home || (at && !box && at.matches('input:not([type=checkbox]), select, textarea')) || !(box || $('.shelf-player', home))) {
		return;
	}
	const seen = () => [...home.querySelectorAll('[data-act=play]')].filter((b) => b.offsetParent);
	let list = seen();
	const now = list.findIndex((b) => b.closest('li').classList.contains('playing'));
	const to = now < 0 ? 0 : now + (ev.key === 'ArrowDown' ? 1 : -1);
	if (to >= list.length && list.length) {
		const more = list[now].closest('ul').querySelector('[data-act=rows]');
		if (more) {
			more.click(); // the list is shown in parts
			list = seen();
		}
	}
	if (list.length) {
		ev.preventDefault();
	}
	if (list[to]) {
		list[to].click();
	}
});

async function openShelf(id) {
	try {
		shelf.open = await api('GET', `/api/resources/${encodeURIComponent(id)}`);
	} catch (e) {
		shelf.open = null;
		alert(e.message);
	}
	shelf.form = false;
	shelf.chosen.clear();
	shelfStop3d();
	if (state.tab === 'resources') {
		setHash();
		window.scrollTo(0, 0);
	}
	renderShelf();
	renderShelfView();
}

function closeShelf() {
	shelfStop3d();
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
	shelfStop3d();
	const files = e.files.filter((f) => f.path !== '_preview.jpg').sort((a, b) => idCompare(a.path, b.path));
	const pics = e.files.filter((f) => shelfIs(f.path, 'image') && (f.size < 3e6 || f.path === e.preview)).sort((a, b) => (b.path === e.preview) - (a.path === e.preview)).slice(0, 12);
	const seen = files.filter((f) => shelfIs(f.path, 'video')).slice(0, 4);
	const models = files.filter((f) => shelfIs(f.path, 'model'));
	const canEdit = shelf.r ? shelf.r.state === 'ready' : true;
	const cmd = `pb res get ${e.id}`;
	const link = /^https?:\/\//i.test(e.source) ? `<a href="${esc(e.source)}" target="_blank" rel="noopener noreferrer">${esc(e.source)}</a>` : esc(e.source);
	const node = el(`<article class="doc-pane shelf-open">
		<button type="button" data-act="back" class="link">${shelf.mode === 'files' ? 'Back to the files' : shelf.family ? `Back to ${esc(shelf.family)}` : 'Back to all resources'}</button>
		<div class="doc-head">
			<div><h2>${esc(e.title)}</h2><div class="doc-meta"><span class="tag">${esc(e.kind)}</span>${e.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div></div>
			<div class="doc-actions">${files.length ? `<a class="button" href="${esc(shelfZip(e.id))}">Download all (${esc(shelfSize(e.bytes))})</a>` : ''}${canEdit ? '<button type="button" data-act="more">Add files</button><button type="button" data-act="edit">Edit</button><button type="button" data-act="delete">Delete</button>' : ''}</div>
		</div>
		${models.length ? '<div class="shelf-3d"></div>' : ''}
		${pics.length ? `<div class="media shelf-pics">${pics.map((f) => `<figure><img src="${esc(shelfFile(e.id, f.path))}" alt="${esc(f.path)}" loading="lazy"></figure>`).join('')}</div>` : ''}
		${e.description ? `<div class="doc-md">${md(e.description)}</div>` : ''}
		<table class="research-facts">
			<tr><th>Licence</th><td><span class="shelf-ship ${esc(e.licence.ship)}">${esc(SHELF_SHIP[e.licence.ship])}</span> ${esc(e.licence.name)}${e.licence.note ? `<br>${esc(e.licence.note)}` : ''}</td></tr>
			${e.source ? `<tr><th>Source</th><td>${link}</td></tr>` : ''}
			${e.author ? `<tr><th>Author</th><td>${esc(e.author)}</td></tr>` : ''}
			${e.family ? `<tr><th>Family</th><td><button type="button" class="link" data-act="family">${esc(e.family)}</button></td></tr>` : ''}
			<tr><th>Added</th><td>${esc(e.created.slice(0, 10))}${e.project ? ` for ${esc(e.project)}` : ''} by ${esc(e.createdBy || 'a session')}</td></tr>
			<tr><th>In a project</th><td><code>${esc(cmd)}</code> <button type="button" data-act="copy">Copy</button></td></tr>
		</table>
		${seen.map((f) => `<figure class="shelf-play"><video src="${esc(shelfFile(e.id, f.path))}" controls preload="metadata"></video><figcaption>${esc(f.path)}</figcaption></figure>`).join('')}
		<h3>${esc(shelfCount(files.length, 'file'))}</h3>
		${files.length > 15 ? '<input class="filter" type="search" placeholder="Filter files" aria-label="Filter files">' : ''}
		<div class="shelf-files"></div>
		<div class="shelf-dock"><div class="shelf-chosen" hidden><span role="status"></span> <button type="button" class="primary" data-act="fetch">Download chosen</button> <button type="button" data-act="none">Clear</button></div></div>
	</article>`);
	shelfFiles(node, e, files);
	if (models.length) {
		shelf3dIdle($('.shelf-3d', node), models);
	}
	node.addEventListener('click', async (ev) => {
		const act = ev.target.dataset && ev.target.dataset.act;
		if (act === 'play') {
			return; // its own row sees to it
		}
		if (act === 'back') {
			closeShelf();
		} else if (act === 'copy') {
			copyText(cmd, ev.target);
		} else if (act === 'family') {
			shelfGo(`family:${e.family}`);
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

// ---- the file list: folders, each with its download, and ticks to take only some --------------------------------------

const SHELF_ROWS = 200;

function shelfTree(files) {
	const top = { name: '', path: '', dirs: new Map(), files: [], all: [], size: 0 };
	for (const f of files) {
		let at = top;
		const parts = f.path.split('/');
		parts.slice(0, -1).forEach((name, i) => {
			if (!at.dirs.has(name)) {
				at.dirs.set(name, { name, path: parts.slice(0, i + 1).join('/'), dirs: new Map(), files: [], all: [], size: 0 });
			}
			at = at.dirs.get(name);
			at.all.push(f);
			at.size += f.size;
		});
		at.files.push(f);
	}
	return top;
}

function shelfFiles(node, e, files) {
	const box = $('.shelf-files', node);
	const bar = $('.shelf-chosen', node);
	const chosen = shelf.chosen;
	const sync = () => {
		box.querySelectorAll('input[type=checkbox]').forEach((c) => {
			const n = c.under.reduce((k, f) => k + (chosen.has(f.path) ? 1 : 0), 0);
			c.checked = n > 0 && n === c.under.length;
			c.indeterminate = n > 0 && n < c.under.length;
		});
		const mine = files.filter((f) => chosen.has(f.path));
		bar.hidden = !mine.length;
		$('span', bar).textContent = `${shelfCount(mine.length, 'file')} chosen, ${shelfSize(mine.reduce((n, f) => n + f.size, 0))}`;
	};
	const tick = (label, under) => {
		const c = el(`<input type="checkbox" aria-label="Choose ${esc(label)}">`);
		c.under = under;
		c.addEventListener('change', () => {
			under.forEach((f) => (c.checked ? chosen.add(f.path) : chosen.delete(f.path)));
			sync();
		});
		return c;
	};
	const fileRow = (f, name) => {
		const n = el(`<li><a href="${esc(shelfFile(e.id, f.path, true))}" download>${esc(name)}</a> <span class="muted">${esc(shelfSize(f.size))}</span>${shelfIs(f.path, 'model') ? ' <button type="button" class="link" data-act="3d">View in 3D</button>' : ''}</li>`);
		if (shelfIs(f.path, 'audio')) {
			const play = el(`<button type="button" class="shelf-hear" data-act="play" aria-label="Play ${esc(name)}">&#9654;</button>`);
			play.addEventListener('click', () => shelfPlay({ id: e.id, path: f.path }, n));
			n.prepend(play);
			$('.muted', n).before(shelfLength(f));
		}
		n.prepend(tick(f.path, [f]));
		const view = $('[data-act="3d"]', n);
		if (view) {
			view.addEventListener('click', () => shelfStart3d(f.path));
		}
		return n;
	};
	const rows = (list, nameOf) => {
		const ul = el('<ul></ul>');
		const add = (from) => {
			ul.append(...list.slice(from, from + SHELF_ROWS).map((f) => fileRow(f, nameOf(f))));
			const left = list.length - from - SHELF_ROWS;
			if (left > 0) {
				const more = el(`<li><button type="button" data-act="rows">Show ${Math.min(left, SHELF_ROWS)} more of ${left.toLocaleString()}</button></li>`);
				$('button', more).addEventListener('click', () => {
					more.remove();
					add(from + SHELF_ROWS);
					sync();
				});
				ul.append(more);
			}
		};
		add(0);
		return ul;
	};
	const inside = (dir) => [...[...dir.dirs.values()].map(folder), ...(dir.files.length ? [rows(dir.files, (f) => f.path.split('/').pop())] : [])];
	const folder = (dir) => {
		let name = dir.name;
		while (dir.dirs.size === 1 && !dir.files.length) {
			dir = [...dir.dirs.values()][0];
			name += `/${dir.name}`; // a folder with only a folder in it is not worth a click
		}
		const n = el(`<details><summary><span class="shelf-dir">${esc(name)}</span> <span class="muted">${esc(shelfCount(dir.all.length, 'file'))}, ${esc(shelfSize(dir.size))}</span> <a href="${esc(shelfZip(e.id, dir.path))}" aria-label="Download the folder ${esc(name)}">Download folder</a></summary></details>`);
		$('summary', n).prepend(tick(`the folder ${name}`, dir.all));
		n.addEventListener('toggle', () => {
			if (n.open && n.childElementCount === 1) {
				n.append(...inside(dir)); // made when first opened: a pack may hold thousands
				sync();
			}
		});
		return n;
	};
	const tree = shelfTree(files);
	const show = (f) => {
		if (!f) {
			box.replaceChildren(...inside(tree));
			if (tree.dirs.size === 1 && !tree.files.length) {
				$('details', box).open = true;
			}
		} else {
			const words = f.toLowerCase().split(/\s+/);
			const hits = files.filter((x) => words.every((w) => x.path.toLowerCase().includes(w)));
			const all = el(`<label class="shelf-all"> Choose ${hits.length === 1 ? 'it' : `all ${hits.length.toLocaleString()}`}</label>`);
			all.prepend(tick('every file shown', hits));
			box.replaceChildren(...(hits.length ? [all, rows(hits, (x) => x.path)] : [el('<p class="muted">No file has that in its name.</p>')]));
		}
		sync();
	};
	show('');
	const filter = $('.filter', node);
	if (filter) {
		filter.addEventListener('input', () => show(filter.value.trim()));
	}
	$('[data-act=none]', bar).addEventListener('click', () => {
		chosen.clear();
		sync();
	});
	$('[data-act=fetch]', bar).addEventListener('click', async () => {
		const paths = files.filter((f) => chosen.has(f.path)).map((f) => f.path);
		try {
			const url = paths.length === 1 ? shelfFile(e.id, paths[0], true) : BASE + (await api('POST', `/api/resources/${encodeURIComponent(e.id)}/zip`, { paths })).url;
			const a = el(`<a href="${esc(url)}" download hidden></a>`);
			document.body.append(a);
			a.click();
			a.remove();
		} catch (err) {
			alert(err.message);
		}
	});
}

// ---- the 3D view ------------------------------------------------------------------------------------------------------

function shelfStop3d() {
	if (shelf.view3d) {
		shelf.view3d.dispose();
	}
	shelf.view3d = null;
	shelf.seq3d = (shelf.seq3d || 0) + 1; // one still loading is dropped when it arrives
}

// Only the button: the viewer itself is fetched when it is pressed.
function shelf3dIdle(box, models) {
	const rank = ['glb', 'gltf', 'fbx', 'obj'];
	const ext = (f) => rank.indexOf(f.path.split('.').pop().toLowerCase());
	const best = [...models].sort((a, b) => ext(a) - ext(b))[0];
	const b = el(`<button type="button">View in 3D${best.size > 5e6 ? ` (${esc(shelfSize(best.size))})` : ''}</button>`);
	b.addEventListener('click', () => shelfStart3d(best.path));
	box.replaceChildren(b);
}

function shelf3dFacts(f) {
	const n = (x) => x.toLocaleString(undefined, { maximumFractionDigits: 0 });
	const k = f.unit || 1;
	const long = Math.max(...f.size) * k;
	const [by, unit] = !f.unit ? [1, 'units'] : long < 1 ? [100, 'cm'] : [1, 'm'];
	const digits = (v) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));
	const [w, h, d] = f.size.map((v) => digits(v * k * by));
	return [
		['Triangles', n(f.triangles)],
		['Size', `${w} wide, ${h} high, ${d} deep (${unit})${f.unit ? '' : ': an OBJ does not say how big a unit is'}`],
		['Bones', f.bones ? n(f.bones) : 'none'],
		['Animations', f.clips ? n(f.clips) : 'none'],
		['Materials', n(f.materials)],
		...(f.lost.length ? [['Not in the pack', `${f.lost.slice(0, 4).join(', ')}${f.lost.length > 4 ? ` and ${f.lost.length - 4} more` : ''}`]] : []),
		...(f.guessed ? [['Textures', 'the file names none, so the likeliest one in the pack is shown']] : []),
	];
}

async function shelfStart3d(path) {
	const e = shelf.open;
	const box = $('#shelf-view .shelf-3d');
	if (!e || !box) {
		return;
	}
	shelfStop3d();
	const mine = shelf.seq3d;
	const models = e.files.filter((f) => shelfIs(f.path, 'model')).sort((a, b) => idCompare(a.path, b.path));
	box.replaceChildren(el(`<div class="shelf-stage"><p role="status">Loading...</p></div>`), el(`<div class="shelf-3d-bar">
		${models.length > 1 ? `<select data-act="model" aria-label="Model">${models.map((f) => `<option${f.path === path ? ' selected' : ''} value="${esc(f.path)}">${esc(f.path)}</option>`).join('')}</select>` : ''}
		<span class="shelf-3d-tools" hidden>
			<select data-act="clip" aria-label="Animation" hidden></select><button type="button" data-act="pause" aria-pressed="false" hidden>Pause</button>
			<button type="button" data-act="wire" aria-pressed="false">Wireframe</button><button type="button" data-act="bones" aria-pressed="false" hidden>Bones</button>
			<button type="button" data-act="reset">Reset view</button></span>
		<button type="button" data-act="close">Close</button></div>`), el('<table class="research-facts"></table>'));
	box.scrollIntoView({ block: 'nearest' });
	const tools = $('.shelf-3d-tools', box);
	const stage = $('.shelf-stage', box);
	const on = (act, fn, type = 'click') => $(`[data-act=${act}]`, box) && $(`[data-act=${act}]`, box).addEventListener(type, fn);
	on('close', () => {
		shelfStop3d();
		shelf3dIdle(box, models);
	});
	on('model', (ev) => shelfStart3d(ev.target.value), 'change');
	try {
		const { view } = await import(`${BASE}/viewer3d.mjs`);
		const v = await view(stage, { path, files: e.files.map((f) => f.path), url: (p) => shelfFile(e.id, p), onProgress: (n) => {
			const p = $('p', stage);
			if (p && n) {
				p.textContent = n < 1 ? `Loading ${Math.round(n * 100)}%` : 'Opening...';
			}
		} });
		if (mine !== shelf.seq3d) {
			v.dispose(); // closed, or another model chosen, meanwhile
			return;
		}
		shelf.view3d = v;
		tools.hidden = false;
		$('table', box).replaceChildren(...shelf3dFacts(v.facts).map(([k, t]) => el(`<table><tr><th>${esc(k)}</th><td>${esc(t)}</td></tr></table>`).querySelector('tr')));
		const toggle = (act, fn) => on(act, (ev) => {
			const now = ev.target.getAttribute('aria-pressed') !== 'true';
			ev.target.setAttribute('aria-pressed', String(now));
			fn(now);
		});
		box.scrollIntoView({ block: 'nearest' }); // its controls and facts too
		toggle('wire', v.wire);
		toggle('bones', v.bones);
		toggle('pause', v.pause);
		on('reset', v.reset);
		$('[data-act=bones]', box).hidden = !v.facts.bones;
		if (v.clips.length) {
			const clip = $('[data-act=clip]', box);
			clip.replaceChildren(el('<option value="-1">No animation</option>'), ...v.clips.map((c, i) => el(`<option value="${i}">${esc(c.name)} (${c.seconds.toFixed(1)} s)</option>`)));
			clip.hidden = false;
			const pause = $('[data-act=pause]', box);
			const play = (i) => {
				v.play(i);
				pause.hidden = i < 0;
				pause.setAttribute('aria-pressed', 'false');
			};
			clip.addEventListener('change', () => play(Number(clip.value)));
			clip.value = '0';
			play(0);
		}
	} catch (err) {
		if (mine === shelf.seq3d) {
			stage.replaceChildren(el(`<p role="alert">This model cannot be shown here: ${esc(err.message)}</p>`));
		}
	}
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
	shelfStop3d();
	shelf.form = true;
	const v = e || { title: '', kind: 'model', tags: [], description: '', source: '', author: '', family: shelf.family, licence: { name: '', ship: 'check', note: '' } };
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
		<label>Family, to keep packs that belong together on one card <input name="family" maxlength="80" list="shelf-families" value="${esc(v.family || '')}" placeholder="Kenney"></label>
		<datalist id="shelf-families">${((shelf.r && shelf.r.families) || []).map((f) => `<option value="${esc(f.name)}">`).join('')}</datalist>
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
				const body = { title: f.title.value, kind: f.kind.value, tags: f.tags.value, description: f.description.value, licence: f.licence.value, licenceNote: f.licenceNote.value, source: f.source.value, author: f.author.value, family: f.family.value, ...(f.ship.value ? { ship: f.ship.value } : {}) };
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
	const id = shelf.open && !shelf.form && !shelf.view3d && !shelf.chosen.size && shelf.open.id; // never under somebody's hands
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
	document.querySelectorAll('#shelf-mode button').forEach((b) => b.addEventListener('click', () => {
		Object.assign(shelf, { mode: b.dataset.mode, limit: SHELF_PAGE, found: null });
		renderShelf();
		loadShelf();
	}));
	$('#shelf-add').addEventListener('click', () => shelfForm(null));
});
