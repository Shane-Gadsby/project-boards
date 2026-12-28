'use strict';

// Resources: premade assets (models, textures, sounds, icons, fonts...) every project can search, add to and download,
// so nobody makes or buys the same thing twice. Global like research (not under a project).
//
//   MongoDB   one document per resource, its file list included: collection "resources", _id = the resource's id.
//   disk      <data>/resources/files/<id>/<path>  the files themselves
//             <data>/resources/catalogue.json     the whole catalogue again, rewritten after every change
//             <data>/resources/backups/           that file as it was at the start of each day (the last 30)
//
// The catalogue is also held in memory, loaded from MongoDB (this server is its only writer), so a search never waits on
// the database. While MongoDB is down it comes from catalogue.json: searching and downloading go on, writes are refused.
// An empty database next to a full catalogue.json is a lost one, and is filled from it.
//
// Identical files are kept once: a second resource with the same content gets a hard link to it, so every resource's folder
// is whole on its own and removing one leaves the others alone.
//
// Off until a MongoDB address is set (PB_MONGO_URL, or "url" in <data>/mongo.json). The driver is the only package this
// server ever loads, and only here: npm install --prefix <data> mongodb@6

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createRequire } = require('module');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');

const KINDS = ['model', 'texture', 'material', 'hdri', 'sprite', 'tileset', 'animation', 'icon', 'ui', 'font', 'image', 'vector', 'sound', 'music', 'voice', 'shader', 'template', 'code', 'other'];
const SHIP = ['yes', 'conditions', 'check', 'no'];
const MAX_FILE = 4 * 1024 ** 3 - 1; // what a plain zip can hold too
const MAX_CHUNK = 64 * 1024 * 1024; // under the 100 MB a proxy such as Cloudflare lets through
const MAX_FILES = 20000; // a document holds 16 MB
const KEEP_FREE = 2 * 1024 ** 3; // never fill the disk the board itself lives on
const BACKUP_DAYS = 30;
const RETRY_MS = 30000;
const PART_DAYS = 3;
const IMAGE_RE = /\.(png|jpe?g|webp|gif|svg)$/i;
const PREVIEW_MAX = 1536 * 1024; // a bigger picture is not used as a preview unless it was named as one

// Words people use for the same thing. A search for one finds the others, a little lower.
const SAME = [['sound', 'sfx', 'audio', 'foley'], ['music', 'song', 'track', 'soundtrack', 'bgm'], ['model', 'mesh', '3d', 'prop'], ['texture', 'material', 'surface', 'pbr'], ['seamless', 'tileable', 'tiling'], ['hdri', 'hdr', 'skybox', 'sky'], ['icon', 'glyph', 'pictogram'], ['font', 'typeface', 'lettering'], ['wood', 'wooden', 'timber'], ['image', 'picture', 'photo'], ['ui', 'gui', 'hud', 'interface'], ['animation', 'motion', 'mocap'], ['character', 'person', 'people', 'human']];
const ALSO = new Map(SAME.flatMap((g) => g.map((w) => [w, g.filter((x) => x !== w)])));

const words = (t) => String(t || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const stem = (w) => (w.length > 3 ? w.replace(/(?:ies)$/, 'y').replace(/([^s])s$/, '$1') : w);

// How well a word on a resource answers a word that was searched for, 0 to 1.
function wordScore(term, w) {
	if (w === term) {
		return 1;
	}
	if (stem(w) === stem(term)) {
		return 0.9;
	}
	if (term.length > 1 && w.startsWith(term)) {
		return 0.7;
	}
	return term.length > 3 && w.includes(term) ? 0.35 : 0;
}

let crcTable = null;
function crc32(buf, crc) {
	if (!crcTable) {
		crcTable = Array.from({ length: 256 }, (_, n) => {
			let c = n;
			for (let k = 0; k < 8; k++) {
				c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			}
			return c >>> 0;
		});
	}
	let c = ~crc >>> 0;
	for (let i = 0; i < buf.length; i++) {
		c = crcTable[(c ^ buf[i]) & 255] ^ (c >>> 8);
	}
	return ~c >>> 0;
}

async function digest(file) {
	const zcrc = require('zlib').crc32; // Node 22 has a fast one
	const h = crypto.createHash('sha256');
	let crc = 0;
	for await (const b of fs.createReadStream(file, { highWaterMark: 1024 * 1024 })) {
		h.update(b);
		crc = zcrc ? zcrc(b, crc) : crc32(b, crc);
	}
	return { sha256: h.digest('hex'), crc32: crc >>> 0 };
}

// What a licence's name says about shipping it, when whoever added it did not say. Anything not known is "check".
function guessShip(name) {
	const n = String(name || '').toLowerCase();
	if (/\b(nc|nd|non-?commercial|no-?deriv\w*|editorial)\b/.test(n)) {
		return 'check';
	}
	if (/\b(cc-?0|public domain|unlicense|mit|isc|bsd|apache|zlib|0bsd|ofl|made here|own work)\b/.test(n)) {
		return 'yes';
	}
	return /\bcc[ -]?by\b/.test(n) ? 'conditions' : 'check';
}

function createResources({ dataDir, dir, mongoUrl, mongoDb, writeJson, readJson, httpError, now, idRe, onChange }) {
	const root = dir || path.join(dataDir, 'resources');
	const filesDir = path.join(root, 'files');
	const partsDir = path.join(root, 'uploads');
	const backupFile = path.join(root, 'catalogue.json');
	const backupsDir = path.join(root, 'backups');

	let entries = new Map();
	let index = new Map(); // id -> [{weight, words: Set}]
	let holders = new Map(); // sha256 -> [{id, path}], where that content is; checked against the disk when used
	let col = null;
	let client = null;
	let error = '';
	let backupTimer = null;
	let backupDue = false;

	// ---- settings and the connection ---------------------------------------------------------------------------------

	function settings() {
		let f = {};
		try {
			f = readJson(path.join(dataDir, 'mongo.json'));
		} catch {
			// optional
		}
		return { url: mongoUrl || f.url || '', db: mongoDb || f.db || 'project-boards' };
	}

	// Beside the data first: that folder survives an upgrade, which replaces the code.
	function driver() {
		for (const from of [path.join(dataDir, 'x.js'), __filename]) {
			try {
				return createRequire(path.resolve(from))('mongodb');
			} catch (e) {
				if (e.code !== 'MODULE_NOT_FOUND') {
					throw e;
				}
			}
		}
		throw new Error(`the MongoDB driver is not installed on the server: npm install --prefix ${dataDir} mongodb@6`);
	}

	const configured = () => !!settings().url;
	// ready: read and write. readonly: from the backup, MongoDB is away. off: never set up.
	const state = () => (col ? 'ready' : configured() || entries.size ? 'readonly' : 'off');

	function use(list) {
		entries = new Map(list.map((r) => [r.id, r]));
		index = new Map(list.map((r) => [r.id, indexOf(r)]));
		holders = new Map();
		list.forEach((r) => r.files.forEach((f) => holds(f.sha256, r.id, f.path)));
	}

	function holds(sha, id, p) {
		if (!holders.has(sha)) {
			holders.set(sha, []);
		}
		const at = holders.get(sha);
		if (!at.some((h) => h.id === id && h.path === p)) {
			at.push({ id, path: p });
		}
	}

	// A stored file with exactly this content, or null.
	function twinOf(sha, size) {
		for (const h of holders.get(sha) || []) {
			const r = entries.get(h.id);
			const file = r && r.files.find((f) => f.path === h.path && f.sha256 === sha && f.size === size);
			const at = path.join(filesDir, h.id, h.path);
			if (file && fs.existsSync(at) && fs.statSync(at).size === size) {
				return { file, at };
			}
		}
		return null;
	}

	// Makes `to` a link to `from`. False where the disk has no hard links, or no more of them: the copy stays then.
	function link(from, to) {
		const tmp = `${to}.link`;
		try {
			fs.rmSync(tmp, { force: true });
			fs.linkSync(from, tmp);
			fs.rmSync(to, { force: true }); // renaming one link over another of the same file would do nothing
			fs.renameSync(tmp, to);
			return true;
		} catch {
			fs.rmSync(tmp, { force: true });
			return false;
		}
	}

	const toDoc = ({ id, ...rest }) => ({ _id: id, ...rest });
	const fromDoc = ({ _id, ...rest }) => ({ id: String(_id), ...rest });

	async function connect() {
		const s = settings();
		if (!s.url) {
			return;
		}
		let c = null;
		try {
			const { MongoClient } = driver();
			c = new MongoClient(s.url, { serverSelectionTimeoutMS: 5000, appName: 'project-boards' });
			await c.connect();
			const found = c.db(s.db).collection('resources');
			let docs = (await found.find({}).toArray()).map(fromDoc);
			if (!docs.length) {
				const saved = readBackup();
				if (saved.length) {
					await found.insertMany(saved.map(toDoc));
					docs = saved;
					console.log(`${now()} resources: the database was empty, filled from the backup (${saved.length})`);
				}
			}
			use(docs);
			client = c;
			col = found;
			error = '';
			console.log(`${now()} resources: ${docs.length} in MongoDB (${s.db})`);
			if (docs.length && !fs.existsSync(backupFile)) {
				scheduleBackup();
			}
			onChange('state', null);
		} catch (e) {
			if (c) {
				c.close().catch(() => {});
			}
			if (error !== e.message) {
				console.error(`${now()} resources: no MongoDB: ${e.message}`);
			}
			error = e.message;
			setTimeout(connect, RETRY_MS).unref();
		}
	}

	function start() {
		use(readBackup());
		for (const f of fs.existsSync(partsDir) ? fs.readdirSync(partsDir) : []) {
			const p = path.join(partsDir, f);
			if (Date.now() - fs.statSync(p).mtimeMs > PART_DAYS * 86400000) {
				fs.rmSync(p, { force: true });
			}
		}
		return connect();
	}

	function needDb() {
		if (!col) {
			throw httpError(503, configured() ? `MongoDB is not answering (${error || 'still connecting'}): resources can be searched and downloaded, not changed`
				: 'resources are not set up on this server: set PB_MONGO_URL (docs/operations.md, Resources)');
		}
	}

	async function db(fn) {
		needDb();
		try {
			return await fn(col);
		} catch (e) {
			if (e.code === 11000) {
				throw httpError(409, 'a resource with that id exists already');
			}
			throw httpError(503, `MongoDB did not take the change (${e.message}): nothing was saved. Searching and downloading still work`);
		}
	}

	// ---- the backup ---------------------------------------------------------------------------------------------------

	function readBackup() {
		const days = fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir).filter((f) => f.endsWith('.json')).sort().reverse().map((f) => path.join(backupsDir, f)) : [];
		for (const f of [backupFile, ...days]) {
			try {
				const b = readJson(f);
				if (Array.isArray(b.resources)) {
					return b.resources;
				}
			} catch (e) {
				if (e.code !== 'ENOENT') {
					console.error(`resources: ${f} cannot be read (${e.message}), trying an older one`);
				}
			}
		}
		return [];
	}

	function writeBackup() {
		clearTimeout(backupTimer);
		backupTimer = null;
		if (!backupDue) {
			return;
		}
		try {
			const day = path.join(backupsDir, `catalogue-${now().slice(0, 10)}.json`);
			if (fs.existsSync(backupFile) && !fs.existsSync(day)) {
				fs.mkdirSync(backupsDir, { recursive: true });
				fs.copyFileSync(backupFile, day);
				for (const old of fs.readdirSync(backupsDir).filter((f) => f.endsWith('.json')).sort().slice(0, -BACKUP_DAYS)) {
					fs.rmSync(path.join(backupsDir, old), { force: true });
				}
			}
			writeJson(backupFile, { what: 'Project Boards resources: the whole catalogue. The files are in files/<id>/<path>.', saved: now(), count: entries.size, resources: [...entries.values()] });
			backupDue = false;
		} catch (e) {
			console.error(`resources: the backup was not written: ${e.message}`);
			scheduleBackup();
		}
	}

	// A pack of a thousand files is a thousand changes: at most one backup every few seconds.
	function scheduleBackup() {
		backupDue = true;
		backupTimer = backupTimer || setTimeout(writeBackup, 3000);
	}

	const told = new Map();
	function changed(action, id) {
		scheduleBackup();
		if (action !== 'put') {
			onChange(action, id);
		} else if (!told.has(id)) {
			told.set(id, setTimeout(() => {
				told.delete(id);
				onChange(action, id);
			}, 800));
		}
	}

	// ---- records ------------------------------------------------------------------------------------------------------

	const chains = new Map();
	// One change at a time per resource (or upload), in the order they came.
	function inTurn(key, fn) {
		const run = (chains.get(key) || Promise.resolve()).then(fn, fn);
		const tail = run.catch(() => {});
		chains.set(key, tail);
		tail.then(() => chains.get(key) === tail && chains.delete(key));
		return run;
	}

	function mustHave(id) {
		const r = entries.get(String(id));
		if (!r) {
			throw httpError(404, `no resource "${id}" (pb res <words> searches them)`);
		}
		return r;
	}

	function put(rec) {
		entries.set(rec.id, rec);
		index.set(rec.id, indexOf(rec));
		changed('put', rec.id);
		return rec;
	}

	const text = (v, max) => String(v ?? '').trim().slice(0, max);
	const extOf = (p) => path.posix.extname(p).slice(1).toLowerCase();
	const bytesOf = (files) => files.reduce((n, f) => n + f.size, 0);

	// A path inside the resource. Never up and out, never hidden, and nothing a Windows disk refuses.
	function cleanPath(p) {
		const parts = String(p || '').replace(/\\/g, '/').split('/').filter((x) => x && x !== '.');
		if (!parts.length || parts.includes('..')) {
			throw httpError(400, `bad file path "${p}"`);
		}
		const out = parts.map((x) => x.replace(/[\x00-\x1f<>:"|?*]/g, '_').replace(/^\.+/, '_').replace(/[. ]+$/, '_')).join('/');
		if (out.length > 400 || out.split('/').some((x) => Buffer.byteLength(x) > 200)) {
			throw httpError(400, 'that file path is too long');
		}
		return out;
	}

	function fields(body, before) {
		const out = {};
		const has = (k) => body[k] !== undefined && body[k] !== null;
		if (has('title') || !before) {
			out.title = text(body.title, 200);
			if (!out.title) {
				throw httpError(400, 'a resource needs a title: what it is, in the words somebody would search for');
			}
		}
		if (has('kind') || !before) {
			const k = text(body.kind, 40).toLowerCase();
			out.kind = KINDS.includes(k) ? k : KINDS.includes(k.replace(/s$/, '')) ? k.replace(/s$/, '') : '';
			if (!out.kind) {
				throw httpError(400, `kind must be one of: ${KINDS.join(', ')}`);
			}
		}
		if (has('tags') || !before) {
			const list = [].concat(body.tags || []).flatMap((t) => String(t).split(',')).map((t) => t.trim().toLowerCase().slice(0, 40)).filter(Boolean);
			out.tags = [...new Set(list)].slice(0, 40);
		}
		for (const [k, max] of [['description', 6000], ['source', 1000], ['author', 200], ['project', 80]]) {
			if (has(k) || !before) {
				out[k] = text(body[k], max);
			}
		}
		if (has('licence') || has('ship') || has('licenceNote') || !before) {
			const was = before ? before.licence : { name: '', ship: '', note: '' };
			const name = has('licence') ? text(body.licence, 200) : was.name;
			if (!name) {
				throw httpError(400, 'a resource needs its licence: "CC0", "CC BY 4.0", "Fab Standard", "made here", or "unknown"');
			}
			const ship = has('ship') ? text(body.ship, 20).toLowerCase() : has('licence') && name !== was.name ? guessShip(name) : was.ship;
			if (!SHIP.includes(ship)) {
				throw httpError(400, `ship must be one of: ${SHIP.join(', ')} (may it go in a finished product?)`);
			}
			out.licence = { name, ship, note: has('licenceNote') ? text(body.licenceNote, 1000) : was.note };
		}
		if (has('preview')) {
			out.preview = body.preview ? cleanPath(body.preview) : '';
		}
		return out;
	}

	async function create(body, by) {
		needDb();
		const f = fields(body, null);
		const slug = (t) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
		const id = text(body.id, 128) || slug(f.title) || `r-${crypto.randomBytes(4).toString('hex')}`;
		if (!idRe.test(id) || id === 'known') {
			throw httpError(400, `bad resource id "${id}"`);
		}
		return inTurn(id, async () => {
			if (entries.has(id)) {
				throw httpError(409, `resource "${id}" exists already ("${entries.get(id).title}"): add files to it (pb res add <file> --id ${id}), or give this one another --id`);
			}
			const t = now();
			const rec = { id, ...f, preview: f.preview || '', files: [], created: t, createdBy: by, updated: t, version: 1 };
			await db((c) => c.insertOne(toDoc(rec)));
			return put(rec);
		});
	}

	function update(id, body) {
		return inTurn(id, async () => {
			const rec = mustHave(id);
			const f = { ...fields(body, rec), updated: now(), version: rec.version + 1 };
			await db((c) => c.updateOne({ _id: rec.id }, { $set: f }));
			return put({ ...rec, ...f });
		});
	}

	function remove(id) {
		return inTurn(id, async () => {
			const rec = mustHave(id);
			await db((c) => c.deleteOne({ _id: rec.id }));
			entries.delete(rec.id);
			index.delete(rec.id);
			fs.rmSync(path.join(filesDir, rec.id), { recursive: true, force: true });
			changed('delete', rec.id);
			return { deleted: rec.id, files: rec.files.length };
		});
	}

	function removeFile(id, p) {
		return inTurn(id, async () => {
			const rec = mustHave(id);
			const f = mustHaveFile(rec, p);
			const set = { updated: now(), version: rec.version + 1 };
			await db((c) => c.updateOne({ _id: rec.id }, { $pull: { files: { path: f.path } }, $set: set }));
			fs.rmSync(path.join(filesDir, rec.id, f.path), { force: true });
			return put({ ...rec, ...set, files: rec.files.filter((x) => x !== f) });
		});
	}

	function mustHaveFile(rec, p) {
		const want = cleanPath(p);
		const f = rec.files.find((x) => x.path === want);
		if (!f) {
			throw httpError(404, `resource "${rec.id}" has no file "${want}" (pb res show ${rec.id} --files lists them)`);
		}
		return f;
	}

	// ---- uploads ------------------------------------------------------------------------------------------------------

	// One file comes in one or more chunks: PUT ?path=&size=&offset=[&sha256=][&replace=1]. With a hash an upload that
	// broke off carries on where it stopped (409 with {have}), and the finished file is checked against it. &link=1 with no
	// body asks for content the server has already; it answers {have} when it has not, and the upload goes on as usual.
	function upload(id, query, req) {
		needDb();
		const rec = mustHave(id);
		const rel = cleanPath(query.get('path'));
		const size = Number(query.get('size'));
		const offset = Number(query.get('offset') || 0);
		const sha = String(query.get('sha256') || '').toLowerCase();
		if (!Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(offset) || offset < 0 || offset > size || (sha && !/^[0-9a-f]{64}$/.test(sha))) {
			throw httpError(400, 'an upload needs ?path=&size=<whole file, bytes>&offset=<where this chunk starts>, and sha256 as hex if given');
		}
		if (size > MAX_FILE) {
			throw httpError(413, 'a file may be up to 4 GB');
		}
		const clash = (r) => {
			const old = r.files.find((f) => f.path === rel);
			if (old && old.sha256 === sha) {
				// In the catalogue but gone from the disk: take it again.
				return fs.existsSync(path.join(filesDir, id, rel)) ? { data: { done: true, same: true, file: old } } : null;
			}
			if (old && query.get('replace') !== '1') {
				throw httpError(409, `"${rel}" is in "${id}" already with other contents: --replace overwrites it`);
			}
			if (!old && r.files.length >= MAX_FILES) {
				throw httpError(413, `a resource holds up to ${MAX_FILES} files: split the pack, or add it as a zip`);
			}
			return null;
		};
		const same = clash(rec);
		if (same) {
			req.resume();
			return same;
		}
		const part = path.join(partsDir, `${crypto.createHash('sha1').update(JSON.stringify([id, rel, size, sha])).digest('hex')}.part`);
		return inTurn(part, async () => {
			fs.mkdirSync(partsDir, { recursive: true });
			if (query.get('link') === '1') {
				req.resume();
				const twin = sha ? twinOf(sha, size) : null;
				if (twin && link(twin.at, part)) {
					return inTurn(id, () => keep(id, rel, size, { sha256: sha, crc32: twin.file.crc32 }, part, clash));
				}
				return { status: 409, data: { error: 'the server does not have that content: send it', have: sha && fs.existsSync(part) ? fs.statSync(part).size : 0 } };
			}
			const have = offset || sha ? (fs.existsSync(part) ? fs.statSync(part).size : 0) : 0;
			if (have !== offset) {
				req.resume();
				return { status: 409, data: { error: `this upload is at byte ${have}, not ${offset}`, have } };
			}
			const room = fs.statfsSync ? fs.statfsSync(partsDir) : null; // Node 18.15
			if (room && room.bavail * room.bsize - (size - offset) < KEEP_FREE) {
				throw httpError(507, 'the server\'s disk is too full for this file');
			}
			let got = 0;
			const limit = new Transform({
				transform(chunk, _enc, cb) {
					got += chunk.length;
					cb(got > MAX_CHUNK || offset + got > size ? httpError(413, offset + got > size ? 'more bytes came than the size said' : `a chunk may be up to ${MAX_CHUNK / 1024 / 1024} MB`) : null, chunk);
				},
			});
			try {
				await pipeline(req, limit, fs.createWriteStream(part, { flags: offset ? 'a' : 'w' }));
			} catch (e) {
				if (fs.existsSync(part)) {
					fs.truncateSync(part, offset);
				}
				throw e.status ? e : httpError(400, `the upload broke off: ${e.message}`);
			}
			if (offset + got < size) {
				return { data: { done: false, have: offset + got } };
			}
			const sums = await digest(part);
			if (sha && sums.sha256 !== sha) {
				fs.rmSync(part, { force: true });
				throw httpError(422, `"${rel}" arrived damaged (its sha256 does not match): send it again`);
			}
			// By content first, so two resources taking the same file at once still share it.
			return inTurn(`sha ${sums.sha256}`, () => inTurn(id, () => keep(id, rel, size, sums, part, clash)));
		});
	}

	async function keep(id, rel, size, sums, part, clash) {
		const rec = mustHave(id);
		clash(rec);
		const target = path.join(filesDir, id, rel);
		try {
			fs.mkdirSync(path.dirname(target), { recursive: true });
		} catch (e) {
			throw httpError(409, `"${rel}" cannot be stored: a file has the name of its folder (${e.code})`);
		}
		const file = { path: rel, size, ...sums, at: now() };
		const twin = twinOf(sums.sha256, size);
		const shared = !!twin && link(twin.at, part);
		const old = rec.files.find((f) => f.path === rel);
		const set = { updated: file.at, version: rec.version + 1 };
		// Small updates, never the whole document again: a big pack would otherwise fill the database's log with copies of it.
		const save = (f) => db((c) => (old ? c.updateOne({ _id: id, 'files.path': rel }, { $set: { 'files.$': f, ...set } }) : c.updateOne({ _id: id }, { $push: { files: f }, $set: set })));
		await save(file);
		try {
			fs.renameSync(part, target);
			fs.rmSync(part, { force: true }); // still there when target was a link to the same content
		} catch (e) {
			await (old ? save(old) : db((c) => c.updateOne({ _id: id }, { $pull: { files: { path: rel } } }))).catch(() => {});
			throw e;
		}
		put({ ...rec, ...set, files: old ? rec.files.map((f) => (f === old ? file : f)) : [...rec.files, file] });
		holds(file.sha256, id, rel);
		return { status: 201, data: { done: true, file, shared } };
	}

	// Which of these files (by sha256) the library already has, so a pack is not added twice.
	function known(list) {
		const want = new Set((Array.isArray(list) ? list : []).slice(0, MAX_FILES).map(String));
		const out = {};
		for (const r of entries.values()) {
			for (const f of r.files) {
				if (want.has(f.sha256) && !out[f.sha256]) {
					out[f.sha256] = { id: r.id, path: f.path };
				}
			}
		}
		return { known: out };
	}

	// ---- search -------------------------------------------------------------------------------------------------------

	function indexOf(r) {
		const set = (t) => new Set(words(t));
		return [
			{ weight: 8, words: set(`${r.title} ${r.id}`) },
			{ weight: 6, words: set(`${r.tags.join(' ')} ${r.kind}`) },
			{ weight: 2.5, words: set(r.files.slice(0, 5000).map((f) => f.path).join(' ')) },
			{ weight: 2, words: set(`${r.description} ${r.author} ${r.project}`) },
			{ weight: 1.5, words: set(`${r.licence.name} ${r.source}`) },
		];
	}

	function termScore(term, idx) {
		let best = 0;
		for (const [t, factor] of [[term, 1], ...(ALSO.get(stem(term)) || ALSO.get(term) || []).map((x) => [x, 0.5])]) {
			for (const f of idx) {
				if (f.weight * factor <= best) {
					continue;
				}
				for (const w of f.words) {
					best = Math.max(best, wordScore(t, w) * f.weight * factor);
				}
			}
		}
		return best;
	}

	const formats = (r) => {
		const n = {};
		for (const f of r.files) {
			if (f.path !== '_preview.jpg') {
				const e = extOf(f.path) || 'file';
				n[e] = (n[e] || 0) + 1;
			}
		}
		return Object.entries(n).sort((a, b) => b[1] - a[1]).map(([e]) => e);
	};

	function previewOf(r) {
		if (r.preview && r.files.some((f) => f.path === r.preview)) {
			return r.preview;
		}
		const f = r.files.find((x) => x.path === '_preview.jpg') || r.files.find((x) => IMAGE_RE.test(x.path) && x.size <= PREVIEW_MAX);
		return f ? f.path : '';
	}

	// A row: enough to choose by, nothing more.
	const row = (r) => ({ id: r.id, kind: r.kind, title: r.title, ship: r.licence.ship, licence: r.licence.name, files: r.files.filter((f) => f.path !== '_preview.jpg').length, bytes: bytesOf(r.files), formats: formats(r).slice(0, 6), tags: r.tags, preview: previewOf(r), updated: r.updated });

	// Every word has to match somewhere. When nothing has them all, the closest come back with partial: true.
	function search(query) {
		const terms = [...new Set(words(query.get('q')))].slice(0, 12);
		const pick = (k) => String(query.get(k) || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
		const [kinds, tags, exts, ship] = [pick('kind').map((k) => (KINDS.includes(k) ? k : k.replace(/s$/, ''))), pick('tag'), pick('ext').map((e) => e.replace(/^\./, '')), pick('ship')];
		const bad = kinds.find((k) => !KINDS.includes(k));
		if (bad) {
			throw httpError(400, `no kind "${bad}": ${KINDS.join(', ')}`);
		}
		const pool = [...entries.values()].filter((r) => (!kinds.length || kinds.includes(r.kind)) && tags.every((t) => r.tags.includes(t))
			&& (!ship.length || ship.includes(r.licence.ship)) && (!exts.length || r.files.some((f) => exts.includes(extOf(f.path)))));
		const newest = (a, b) => (a.r.updated < b.r.updated ? 1 : -1);
		let hits = pool.map((r) => {
			const scores = terms.map((t) => termScore(t, index.get(r.id)));
			return { r, met: scores.filter(Boolean).length, score: scores.reduce((a, b) => a + b, 0) };
		});
		let partial = false;
		if (terms.length) {
			const full = hits.filter((h) => h.met === terms.length);
			hits = full.length ? full : hits.filter((h) => h.met);
			hits.sort((a, b) => b.met - a.met || b.score - a.score || newest(a, b));
			partial = !full.length && hits.length > 0;
		} else {
			hits.sort(newest);
		}
		const num = (k, dflt, max) => {
			const n = query.get(k) === null ? NaN : Number(query.get(k));
			return Number.isFinite(n) && n >= 0 ? Math.min(max, Math.floor(n)) : dflt;
		};
		const from = num('from', 0, 1e9);
		const out = { state: state(), total: hits.length, ...(partial ? { partial } : {}), items: hits.slice(from, from + num('limit', 50, 500)).map((h) => row(h.r)) };
		if (query.get('facets') === '1') {
			const count = {};
			for (const r of entries.values()) {
				count[r.kind] = (count[r.kind] || 0) + 1;
			}
			Object.assign(out, { all: entries.size, kinds: count, bytes: [...entries.values()].reduce((n, r) => n + bytesOf(r.files), 0), stored: storedBytes() });
			if (out.state !== 'ready') {
				out.why = error || (configured() ? 'connecting' : '');
			}
		}
		return out;
	}

	// What the files take up with identical ones counted once.
	function storedBytes() {
		const size = new Map();
		for (const r of entries.values()) {
			r.files.forEach((f) => size.set(f.sha256, f.size));
		}
		return [...size.values()].reduce((a, b) => a + b, 0);
	}

	const view = (r) => ({ ...r, bytes: bytesOf(r.files), formats: formats(r), preview: previewOf(r) });

	// ---- everything as one zip (stored, not packed: assets are compressed already) ------------------------------------

	async function zip(res, rec) {
		const enc = rec.files.map((f) => ({ f, name: Buffer.from(`${rec.id}/${f.path}`), at: 0 }));
		const total = enc.reduce((n, e) => n + 30 + 46 + 2 * e.name.length + e.f.size, 22);
		if (total > MAX_FILE || enc.length > 65000) {
			throw httpError(413, `too big for one zip: pb res get ${rec.id} fetches the files`);
		}
		const missing = rec.files.find((f) => !fs.existsSync(path.join(filesDir, rec.id, f.path)));
		if (missing) {
			throw httpError(404, `"${missing.path}" is in the catalogue but not on the server's disk`);
		}
		const head = (e, central) => {
			const d = new Date(e.f.at);
			const b = Buffer.alloc(central ? 46 : 30);
			let o = b.writeUInt32LE(central ? 0x02014b50 : 0x04034b50, 0);
			o = central ? b.writeUInt16LE(20, o) : o;
			for (const v of [20, 0x0800, 0, (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()]) {
				o = b.writeUInt16LE(v, o);
			}
			for (const v of [e.f.crc32, e.f.size, e.f.size]) {
				o = b.writeUInt32LE(v, o);
			}
			b.writeUInt16LE(e.name.length, o);
			if (central) {
				b.writeUInt32LE(e.at, 42);
			}
			return Buffer.concat([b, e.name]);
		};
		async function* bytes() {
			let at = 0;
			for (const e of enc) {
				e.at = at;
				const h = head(e, false);
				yield h;
				yield* fs.createReadStream(path.join(filesDir, rec.id, e.f.path));
				at += h.length + e.f.size;
			}
			const dirAt = at;
			for (const e of enc) {
				const h = head(e, true);
				yield h;
				at += h.length;
			}
			const end = Buffer.alloc(22);
			end.writeUInt32LE(0x06054b50, 0);
			end.writeUInt16LE(enc.length, 8);
			end.writeUInt16LE(enc.length, 10);
			end.writeUInt32LE(at - dirAt, 12);
			end.writeUInt32LE(dirAt, 16);
			yield end;
		}
		res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': total, 'Content-Disposition': `attachment; filename="${rec.id}.zip"`, 'Cache-Control': 'no-store' });
		await pipeline(bytes, res).catch(() => res.destroy()); // the browser went away
	}

	// ---- routes: /api/resources/... ------------------------------------------------------------------------------------

	async function route(req, res, method, rest, query, { actor, by, userOnly, readBody, serveFile, send }) {
		const [id, verb, ...more] = rest;
		const body = () => readBody(req, { limit: 4 * 1024 * 1024 });
		if (!id) {
			if (method === 'GET') {
				return send(res, 200, search(query));
			}
			if (method === 'POST') {
				return send(res, 201, view(await create(await body(), by)));
			}
		} else if (id === 'known' && !verb && method === 'POST') {
			return send(res, 200, known((await body()).sha256));
		} else if (!verb) {
			if (method === 'GET') {
				return send(res, 200, view(mustHave(id)));
			}
			if (method === 'PATCH') {
				return send(res, 200, view(await update(id, await body())));
			}
			if (method === 'DELETE') {
				userOnly(actor);
				return send(res, 200, await remove(id));
			}
		} else if (verb === 'files' && !more.length) {
			if (method === 'PUT') {
				const r = await upload(id, query, req);
				return send(res, r.status || 200, r.data);
			}
			if (method === 'DELETE') {
				userOnly(actor);
				return send(res, 200, view(await removeFile(id, query.get('path'))));
			}
		} else if (verb === 'zip' && method === 'GET') {
			return zip(res, mustHave(id));
		} else if (verb === 'file' && more.length && method === 'GET') {
			const f = mustHaveFile(mustHave(id), more.join('/'));
			// Somebody else's files on the board's own address: a page or an SVG among them must not run as the board.
			res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; media-src 'self'");
			res.setHeader('X-Content-Type-Options', 'nosniff');
			if (query.get('dl') === '1' || !/\.(png|jpe?g|webp|gif|svg|mp3|ogg|oga|opus|wav|flac|m4a|aac|mp4|webm|txt|md)$/i.test(f.path)) {
				res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.posix.basename(f.path)).replace(/'/g, '%27')}`);
			}
			return serveFile(res, path.join(filesDir, id, f.path), req);
		}
		throw httpError(404, `no route ${method} /api/resources/${rest.join('/')}`);
	}

	return { start, route, flush: writeBackup, all: () => [...entries.values()], close: () => client && client.close() };
}

module.exports = { createResources, guessShip, KINDS, SHIP };
