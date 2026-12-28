'use strict';

// How long a sound is, in seconds, from its headers alone: no tools, and never the whole file. 0 when it cannot be told.

const fs = require('fs');

const AUDIO_RE = /\.(wav|flac|ogg|oga|opus|mp3|m4a|aac)$/i;

function wav(read, size) {
	let rate = 0;
	for (let at = 12; at + 8 <= size;) {
		const h = read(at, 24);
		if (h.length < 8) {
			break;
		}
		const id = h.toString('latin1', 0, 4);
		const n = h.readUInt32LE(4);
		if (id === 'fmt ' && h.length >= 20) {
			rate = h.readUInt32LE(16); // bytes a second
		} else if (id === 'data') {
			return rate ? Math.min(n, size - at - 8) / rate : 0; // a recorder that was cut off writes a size too big
		}
		at += 8 + n + (n % 2);
	}
	return 0;
}

function flac(read) {
	const b = read(0, 26);
	const rate = (b[18] << 12) | (b[19] << 4) | (b[20] >> 4);
	return rate ? ((b[21] & 15) * 2 ** 32 + b.readUInt32BE(22)) / rate : 0;
}

function ogg(read, size) {
	const head = read(0, 200);
	const vorbis = head.indexOf('\x01vorbis', 0, 'latin1');
	const opus = head.indexOf('OpusHead', 0, 'latin1');
	const rate = opus >= 0 ? 48000 : vorbis >= 0 ? head.readUInt32LE(vorbis + 12) : 0;
	const tail = read(Math.max(0, size - 65536), 65536);
	const last = tail.lastIndexOf('OggS', tail.length - 14, 'latin1');
	return rate && last >= 0 ? (Number(tail.readBigUInt64LE(last + 6)) - (opus >= 0 ? head.readUInt16LE(opus + 10) : 0)) / rate : 0;
}

const KBPS = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };

function mp3(read, size) {
	const id3 = read(0, 10);
	const start = id3.toString('latin1', 0, 3) === 'ID3' ? 10 + ((id3[6] << 21) | (id3[7] << 14) | (id3[8] << 7) | id3[9]) : 0;
	const b = read(start, 8192);
	for (let i = 0; i + 200 < b.length; i++) {
		const v = (b[i + 1] >> 3) & 3; // 3: MPEG 1, 2: MPEG 2, 0: MPEG 2.5
		const [k, r] = [b[i + 2] >> 4, (b[i + 2] >> 2) & 3];
		if (b[i] !== 255 || (b[i + 1] & 0xe6) !== 0xe2 || v === 1 || !k || k === 15 || r === 3) {
			continue; // not the start of a layer 3 frame
		}
		const rate = [44100, 48000, 32000][r] / (v === 3 ? 1 : v === 2 ? 2 : 4);
		const mono = b[i + 3] >> 6 === 3;
		const x = i + 4 + (v === 3 ? (mono ? 17 : 32) : mono ? 9 : 17);
		if (/^(Xing|Info)$/.test(b.toString('latin1', x, x + 4)) && b[x + 7] & 1) {
			return (b.readUInt32BE(x + 8) * (v === 3 ? 1152 : 576)) / rate; // it says how many frames there are
		}
		return ((size - start - i) * 8) / (KBPS[v === 3 ? 1 : 2][k] * 1000);
	}
	return 0;
}

function m4a(read, size) {
	const find = (from, to, name) => {
		for (let at = from; at + 8 <= to;) {
			const h = read(at, 16);
			if (h.length < 16) {
				return null;
			}
			const n = h.readUInt32BE(0) === 1 ? Number(h.readBigUInt64BE(8)) : h.readUInt32BE(0) || to - at;
			if (n < 8) {
				return null;
			}
			if (h.toString('latin1', 4, 8) === name) {
				return { at: at + 8, end: at + n };
			}
			at += n;
		}
		return null;
	};
	const moov = find(0, size, 'moov');
	const mvhd = moov && find(moov.at, moov.end, 'mvhd');
	if (!mvhd) {
		return 0;
	}
	const b = read(mvhd.at, 32);
	return b[0] === 1 ? Number(b.readBigUInt64BE(24)) / b.readUInt32BE(20) : b.readUInt32BE(16) / b.readUInt32BE(12);
}

function audioLength(file, name = file) {
	let fd = null;
	try {
		fd = fs.openSync(file, 'r');
		const size = fs.fstatSync(fd).size;
		const read = (at, n) => {
			const b = Buffer.alloc(n);
			return b.subarray(0, fs.readSync(fd, b, 0, n, at));
		};
		// By what it is, not what it is called.
		const magic = read(0, 12).toString('latin1');
		const how = magic.startsWith('RIFF') ? wav : magic.startsWith('fLaC') ? flac : magic.startsWith('OggS') ? ogg : magic.slice(4, 8) === 'ftyp' ? m4a : /\.mp3$/i.test(name) ? mp3 : null;
		const s = how ? how(read, size) : 0;
		return Number.isFinite(s) && s > 0 ? Math.round(s * 100) / 100 : 0;
	} catch {
		return 0; // cut short, or something else under a sound's name
	} finally {
		if (fd !== null) {
			fs.closeSync(fd);
		}
	}
}

module.exports = { audioLength, AUDIO_RE };
