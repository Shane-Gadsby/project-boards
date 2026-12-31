'use strict';

// What Claude Code's work cost, as each PC last reported it (`pb usage`, which reads the transcripts there and does the
// counting). Global like research: a report covers every project on that PC. data/usage/<machine>.json, one file each,
// replaced whole by the next report. Figures at API list prices, never transcripts or their text.

const fs = require('fs');
const path = require('path');

const MAX_PROJECTS = 300;
const MAX_TASKS = 500;
const MAX_DAYS = 31;
const NUMBERS = ['main', 'sub', 'sessions', 'workers', 'startup', 'workerCalls', 'workerCallsMax', 'workerContext', 'workerContextMax', 'compactions', 'again'];

const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v) * 10000) / 10000 : 0);
const str = (v, n) => String(v === undefined || v === null ? '' : v).slice(0, n);
const isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d);

function createUsage({ dataDir, readJson, writeJson, httpError, now, onChange }) {
	const dir = path.join(dataDir, 'usage');

	function put(body) {
		const machine = str(body.machine, 64);
		if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(machine)) {
			throw httpError(400, 'machine: the id of the PC this report is from (pb usage sends it)');
		}
		if (!isDay(body.from) || !isDay(body.to) || !Array.isArray(body.projects) || !body.daily || typeof body.daily !== 'object') {
			throw httpError(400, 'send {machine, name, from, to, projects: [...], daily: {day: {label: [lead, workers]}}, tasks: [...]}');
		}
		const rec = {
			machine,
			name: str(body.name, 80) || machine,
			from: body.from,
			to: body.to,
			at: now(),
			projects: body.projects.slice(0, MAX_PROJECTS).map((p) => ({ label: str(p.label, 80), project: str(p.project, 63), ...Object.fromEntries(NUMBERS.map((k) => [k, num(p[k])])) })),
			daily: Object.fromEntries(Object.entries(body.daily).filter(([d]) => isDay(d)).sort().slice(-MAX_DAYS)
				.map(([d, by]) => [d, Object.fromEntries(Object.entries(by || {}).slice(0, MAX_PROJECTS).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [str(k, 80), [num(v[0]), num(v[1])]]))])),
			tasks: (Array.isArray(body.tasks) ? body.tasks : []).slice(0, MAX_TASKS).map((t) => ({ project: str(t.project, 63), task: str(t.task, 40), cost: num(t.cost), sessions: num(t.sessions) })),
		};
		fs.mkdirSync(dir, { recursive: true });
		writeJson(path.join(dir, `${machine}.json`), rec);
		onChange();
		return { ok: true, machine, projects: rec.projects.length };
	}

	function list() {
		const out = [];
		for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
			if (f.endsWith('.json')) {
				try {
					out.push(readJson(path.join(dir, f)));
				} catch {
					// one that cannot be read does not hide the others
				}
			}
		}
		return out.sort((a, b) => (a.at < b.at ? 1 : -1));
	}

	return { put, list };
}

module.exports = { createUsage };
