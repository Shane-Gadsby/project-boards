'use strict';

// A project's folder differs from PC to PC (another OS, another drive, another home), so besides the one `path` it was
// registered with, a project keeps a folder per machine: paths = { <machine id>: { name, path } }. A machine's id is made
// by pb on that machine (pb where shows it); the name is only there so the settings read as "the laptop keeps it at ...".
// The server never opens these folders: it stores them and hands them back for pb to match against its own cwd.

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_MACHINES = 50;

function clean(raw) {
	const out = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return out;
	}
	for (const [id, v] of Object.entries(raw)) {
		if (!ID_RE.test(id) || !v || typeof v !== 'object' || typeof v.path !== 'string' || !v.path.trim()) {
			continue;
		}
		out[id] = { name: String(v.name || '').slice(0, 80), path: v.path.trim().slice(0, 1000) };
		if (Object.keys(out).length >= MAX_MACHINES) {
			break;
		}
	}
	return out;
}

// What a PATCH says about machines, applied to what is stored: an entry sets that machine's folder, null (or an empty
// path) forgets it, and machines not mentioned are left alone, so one PC saving its folder never touches another's.
function merge(have, change) {
	const out = { ...clean(have) };
	if (!change || typeof change !== 'object' || Array.isArray(change)) {
		return out;
	}
	for (const [id, v] of Object.entries(change)) {
		if (!ID_RE.test(id)) {
			continue;
		}
		if (!v || (typeof v === 'object' && !String(v.path || '').trim())) {
			delete out[id];
		} else if (Object.keys(out).length < MAX_MACHINES || out[id]) {
			Object.assign(out, clean({ [id]: v }));
		}
	}
	return out;
}

module.exports = { clean, merge };
