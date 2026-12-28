'use strict';
// A resource bigger than an ordinary zip can hold, downloaded and read back. The big files are sparse, so this needs no disk to
// speak of. Run by smoke-test.sh.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Writable } = require('stream');
const { createResources } = require('../lib/resources');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-zip64-'));
const at = '2026-01-01T00:00:00.000Z';
const files = [['a.bin', 2200000000], ['b.bin', 2200000000], ['c/last.txt', 3]].map(([p, size], i) => ({ path: p, size, sha256: String(i).repeat(64), crc32: i, at }));

(async () => {
	fs.mkdirSync(path.join(dir, 'resources', 'files', 'huge', 'c'), { recursive: true });
	for (const f of files) {
		const to = path.join(dir, 'resources', 'files', 'huge', f.path);
		fs.writeFileSync(to, f.size === 3 ? 'end' : '');
		fs.truncateSync(to, f.size);
	}
	fs.writeFileSync(path.join(dir, 'resources', 'catalogue.json'), JSON.stringify({ resources: [{ id: 'huge', title: 'Huge', kind: 'other', tags: [], description: '', source: '', author: '', project: '', licence: { name: 'CC0', ship: 'yes', note: '' }, preview: '', files, created: at, createdBy: '', updated: at, version: 1 }] }));
	const lib = createResources({ dataDir: dir, readJson: (f) => JSON.parse(fs.readFileSync(f, 'utf8')), writeJson() {}, httpError: (status, m) => Object.assign(new Error(m), { status }), now: () => at, idRe: /./, onChange() {} });
	await lib.start();
	// Keeps the last 1000 bytes and the count: the whole is over 4 GB.
	let size = 0;
	let tail = Buffer.alloc(0);
	let head = null;
	const res = Object.assign(new Writable({ highWaterMark: 4 * 1024 * 1024, write(b, _e, cb) {
		size += b.length;
		tail = Buffer.concat([tail, b.length > 1000 ? b.subarray(-1000) : b]).subarray(-1000);
		cb();
	} }), { writeHead: (_s, h) => {
		head = h;
	} });
	await lib.route({}, res, 'GET', ['huge', 'zip'], new URLSearchParams(), {});
	assert.strictEqual(size, head['Content-Length'], 'as long as it said');
	const end = tail.length - 22;
	assert.strictEqual(tail.readUInt32LE(end), 0x06054b50);
	assert.strictEqual(tail.readUInt32LE(end + 16), 0xffffffff, 'the old field points to the new one');
	assert.strictEqual(tail.readUInt32LE(end - 20), 0x07064b50);
	const wide = Number(tail.readBigUInt64LE(end - 12)) - (size - tail.length);
	assert.strictEqual(tail.readUInt32LE(wide), 0x06064b50);
	assert.strictEqual(Number(tail.readBigUInt64LE(wide + 32)), 3);
	let o = Number(tail.readBigUInt64LE(wide + 48)) - (size - tail.length);
	const starts = [];
	for (const f of files) {
		assert.strictEqual(tail.readUInt32LE(o), 0x02014b50);
		const [n, x] = [tail.readUInt16LE(o + 28), tail.readUInt16LE(o + 30)];
		assert.strictEqual(tail.toString('utf8', o + 46, o + 46 + n), `huge/${f.path}`);
		assert.strictEqual(tail.readUInt32LE(o + 24), f.size);
		starts.push(x ? Number(tail.readBigUInt64LE(o + 46 + n + 4)) : tail.readUInt32LE(o + 42));
		o += 46 + n + x;
	}
	assert.deepStrictEqual(starts, [0, 2200000000 + 30 + 10, 2 * (2200000000 + 30 + 10)]);
	assert.strictEqual(tail.toString('utf8', starts[2] - (size - tail.length) + 30 + 15).slice(0, 3), 'end');
	console.log(`ok: ${size} bytes`);
})().finally(() => fs.rmSync(dir, { recursive: true, force: true })).catch((e) => {
	console.error(e);
	process.exit(1);
});
