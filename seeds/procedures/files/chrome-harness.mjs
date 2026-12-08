#!/usr/bin/env node
// A Chrome launcher and a small CDP client, no dependencies (Node 22+, for the built-in WebSocket).
// From the "browser-gpu" and "browser-headless" procedures on the Project Boards server (pb proc browser-gpu --files <dir>).
//
//   node chrome-harness.mjs probe  [--mode gpu|angle|headless|dom] [--viewport 1280x800] [--flag=--some-chrome-flag]... [--json]
//   node chrome-harness.mjs check  [--mode gpu] [--min-textures 48]     exit 0/1, one line saying why
//   node chrome-harness.mjs shot   <url> <out.png> [--mode ...] [--viewport WxH] [--wait ms]
//   node chrome-harness.mjs record <url> <out.mp4> [--seconds 5] [--fps 30] [--mode ...] [--viewport WxH]
//   node chrome-harness.mjs serve  [--mode gpu] [--port 9222] [--viewport WxH]   keep a Chrome running for something else to attach
//                                  to (the chrome-devtools MCP with --browserUrl http://127.0.0.1:9222); stop it with kill <pid>
//
// Modes (measured on this machine, Chrome 158, RTX 4080 SUPER: see the browser-gpu procedure):
//   gpu       headed system Chrome on a hidden display, --enable-unsafe-webgpu --enable-features=Vulkan --use-vulkan
//             --ignore-gpu-blocklist. The real card: the default, and the only one to use when graphics matter.
//   angle     the same plus --use-angle=vulkan. Kept to compare; not better than gpu.
//   headless  --headless=new with the WebGPU flags. See the table in the procedure for what it gets.
//   dom       --headless=new with no GPU flags: page structure, forms, layout. Never judge graphics or timing.
//
// What it always does: a throwaway --user-data-dir, --mute-audio (pass --sound to record sound instead; it then needs
// PULSE_SINK=claude_silent), the anti-throttling trio, no --disable-gpu, X11 only (the hidden display is X, and Chrome
// must never reach the Wayland desktop). Headed modes re-run themselves under `xvfb-run -a` unless DISPLAY is already
// a hidden display (HARNESS_HIDDEN_DISPLAY=1 says so). It kills only the processes it started.
//
// As a library: import { launchChrome, probeGpu } from './chrome-harness.mjs'.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = process.env.CHROME_BIN || '/usr/bin/google-chrome-stable';
const GPU_FLAGS = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan', '--ignore-gpu-blocklist'];
const ANTI_THROTTLING = ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
const MODES = {
	gpu: { headless: false, flags: GPU_FLAGS },
	angle: { headless: false, flags: [...GPU_FLAGS, '--use-angle=vulkan'] },
	headless: { headless: true, flags: GPU_FLAGS },
	dom: { headless: true, flags: [] },
};
// Flags that quietly make a graphics result meaningless or put the run on the wrong browser.
const FORBIDDEN = ['--disable-gpu', '--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--auto-connect'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const parseViewport = (v) => {
	const m = /^(\d+)x(\d+)$/.exec(String(v || '1280x800'));
	if (!m) {
		throw new Error(`--viewport is WIDTHxHEIGHT, e.g. 1280x800 (got ${v})`);
	}
	return { width: Number(m[1]), height: Number(m[2]) };
};

// A display the user is not sitting at: not :0, and not a Wayland session.
function hiddenDisplay() {
	if (process.env.HARNESS_HIDDEN_DISPLAY === '1') {
		return true;
	}
	const d = process.env.DISPLAY || '';
	return !!d && !/^:0(\.\d+)?$/.test(d);
}

// Run `argv` again under xvfb-run -a and exit with its status. Used so `node chrome-harness.mjs shot ...` is safe to type.
function reexecUnderXvfb(size) {
	const r = spawnSync('xvfb-run', ['-a', '-s', `-screen 0 ${size.width}x${size.height}x24`, process.execPath, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
		{ stdio: 'inherit', env: { ...process.env, HARNESS_HIDDEN_DISPLAY: '1' } });
	process.exit(r.status === null ? 1 : r.status);
}

// A CDP connection to one page.
async function connect(wsUrl) {
	const ws = new WebSocket(wsUrl);
	await new Promise((res, rej) => {
		ws.addEventListener('open', res, { once: true });
		ws.addEventListener('error', () => rej(new Error(`cannot connect to ${wsUrl}`)), { once: true });
	});
	let id = 0;
	const waiting = new Map();
	const listeners = new Map();
	ws.addEventListener('message', (e) => {
		const m = JSON.parse(e.data);
		if (m.id && waiting.has(m.id)) {
			const { res, rej } = waiting.get(m.id);
			waiting.delete(m.id);
			m.error ? rej(new Error(`${m.error.message}`)) : res(m.result);
		} else if (m.method) {
			(listeners.get(m.method) || []).forEach((f) => f(m.params));
		}
	});
	return {
		send: (method, params = {}) => new Promise((res, rej) => {
			const n = ++id;
			waiting.set(n, { res, rej });
			ws.send(JSON.stringify({ id: n, method, params }));
		}),
		on: (method, f) => listeners.set(method, [...(listeners.get(method) || []), f]),
		close: () => ws.close(),
	};
}

async function getJson(url, method = 'GET') {
	const r = await fetch(url, { method });
	return r.json();
}

// Start Chrome. Returns { page (CDP), port, pid, profile, close() }. Options:
//   mode ('gpu'), viewport ('1280x800'), sound (false: --mute-audio), extraFlags ([]), url ('about:blank'), keepProfile (false),
//   port (0: any free one; set it when something else must find this Chrome)
export async function launchChrome(opts = {}) {
	const mode = opts.mode || 'gpu';
	if (!MODES[mode]) {
		throw new Error(`unknown mode "${mode}": ${Object.keys(MODES).join(', ')}`);
	}
	const view = parseViewport(opts.viewport);
	const headless = MODES[mode].headless;
	if (!headless && !hiddenDisplay()) {
		throw new Error(`DISPLAY=${process.env.DISPLAY || '(unset)'} is not a hidden display; run under xvfb-run -a -s "-screen 0 ${view.width}x${view.height}x24" (the command line here does that for you)`);
	}
	if (opts.sound && !process.env.PULSE_SINK) {
		throw new Error('sound was asked for but PULSE_SINK is not set: run it through silent-audio.sh, or set PULSE_SINK=claude_silent');
	}
	const extra = opts.extraFlags || [];
	const bad = extra.filter((f) => FORBIDDEN.some((x) => f === x || f.startsWith(`${x}=`)));
	if (bad.length) {
		throw new Error(`refusing ${bad.join(' ')}: it makes graphics or timing results wrong, or attaches to the user's own browser`);
	}
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-harness-'));
	const args = [
		`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${opts.port || 0}`,
		`--window-size=${view.width},${view.height}`, '--ozone-platform=x11', ...ANTI_THROTTLING, ...MODES[mode].flags,
		...(headless ? ['--headless=new'] : []), ...(opts.sound ? [] : ['--mute-audio']), ...extra, opts.url || 'about:blank',
	];
	const env = { ...process.env };
	delete env.WAYLAND_DISPLAY; // Chrome must never pick the user's Wayland session
	// Its own process group, so closing it signals the whole Chrome tree and nothing else.
	const child = spawn(CHROME, args, { env, stdio: 'ignore', detached: true });
	let closed = false;
	const close = async () => {
		if (closed) {
			return;
		}
		closed = true;
		for (const sig of ['SIGTERM', 'SIGKILL']) {
			try {
				process.kill(-child.pid, sig);
			} catch {
				break; // the group is gone
			}
			await sleep(sig === 'SIGTERM' ? 1500 : 200);
		}
		if (!opts.keepProfile) {
			fs.rmSync(profile, { recursive: true, force: true });
		}
	};
	process.once('exit', () => {
		try {
			process.kill(-child.pid, 'SIGKILL');
		} catch {
			// already gone
		}
	});
	try {
		// With port 0 Chrome says which port it took in DevToolsActivePort; with a fixed one it writes no such file.
		let port = opts.port ? Number(opts.port) : 0;
		for (let i = 0; i < 100 && !port; i++) {
			try {
				port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
			} catch {
				await sleep(100);
			}
		}
		if (!port) {
			throw new Error('Chrome did not open its debugging port');
		}
		const base = `http://127.0.0.1:${port}`;
		const listPages = () => getJson(`${base}/json/list`).then((l) => l.filter((t) => t.type === 'page'), () => []);
		let pages = await listPages();
		for (let i = 0; i < 100 && !pages.length; i++) {
			await sleep(100);
			pages = await listPages();
		}
		if (!pages.length) {
			throw new Error('Chrome did not open its debugging port');
		}
		const page = await connect(pages[0].webSocketDebuggerUrl);
		await page.send('Page.enable');
		await page.send('Runtime.enable');
		await page.send('Emulation.setDeviceMetricsOverride', { width: view.width, height: view.height, deviceScaleFactor: 1, mobile: false });
		const version = (await getJson(`${base}/json/version`)).Browser;
		return { page, port, pid: child.pid, profile, mode, viewport: view, version, close };
	} catch (e) {
		await close();
		throw e;
	}
}

export async function navigate(page, url, waitMs = 500) {
	const loaded = new Promise((res) => page.on('Page.loadEventFired', res));
	await page.send('Page.navigate', { url });
	await Promise.race([loaded, sleep(15000)]);
	await sleep(waitMs);
}

export async function evaluate(page, expression) {
	const r = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
	if (r.exceptionDetails) {
		throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
	}
	return r.result.value;
}

// A page on 127.0.0.1 (about:blank has no navigator.gpu), served for as long as the callback runs.
export async function withLocalPage(html, fn) {
	const server = http.createServer((req, res) => {
		res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
		res.end(html);
	});
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	try {
		return await fn(`http://127.0.0.1:${server.address().port}/`);
	} finally {
		server.close();
	}
}

const ADAPTER_JS = `(async () => {
	const out = { secure: isSecureContext, hasNavigatorGpu: !!navigator.gpu, adapter: null };
	if (navigator.gpu) {
		try {
			const a = await navigator.gpu.requestAdapter();
			if (a) {
				const info = a.info || (a.requestAdapterInfo ? await a.requestAdapterInfo() : {});
				out.adapter = { vendor: info.vendor || '', architecture: info.architecture || '', device: info.device || '', description: info.description || '',
					isFallbackAdapter: a.isFallbackAdapter === undefined ? (info.isFallbackAdapter ?? null) : a.isFallbackAdapter,
					maxSampledTexturesPerShaderStage: a.limits ? a.limits.maxSampledTexturesPerShaderStage : null };
			}
		} catch (e) {
			out.error = String(e);
		}
	}
	try {
		const gl = document.createElement('canvas').getContext('webgl2');
		out.webgl2 = !!gl;
		if (gl) {
			const ext = gl.getExtension('WEBGL_debug_renderer_info');
			out.webglRenderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
		}
	} catch (e) {
		out.webgl2 = false;
	}
	return out;
})()`;

// What the page sees: the WebGPU adapter and whether WebGL2 exists.
export async function probeGpu(page) {
	return withLocalPage('<!doctype html><title>probe</title><body>probe</body>', async (url) => {
		await navigate(page, url, 300);
		return evaluate(page, ADAPTER_JS);
	});
}

// One line saying why the probe is or is not the real card.
export function judgeAdapter(r, minTextures = 48) {
	if (!r.hasNavigatorGpu) {
		return { ok: false, why: `no navigator.gpu in this mode (secure context: ${r.secure})` };
	}
	if (!r.adapter) {
		return { ok: false, why: `requestAdapter() gave null${r.error ? ` (${r.error})` : ''}: no WebGPU adapter` };
	}
	const a = r.adapter;
	const text = `${a.vendor} ${a.architecture} ${a.device} ${a.description}`.toLowerCase();
	if (a.isFallbackAdapter || /swiftshader|llvmpipe|lavapipe|software|microsoft basic/.test(text)) {
		return { ok: false, why: `a software adapter (${a.vendor || '?'} ${a.description || a.architecture || ''}, isFallbackAdapter=${a.isFallbackAdapter}), not the card` };
	}
	if (a.maxSampledTexturesPerShaderStage !== null && a.maxSampledTexturesPerShaderStage < minTextures) {
		return { ok: false, why: `maxSampledTexturesPerShaderStage is ${a.maxSampledTexturesPerShaderStage}, under ${minTextures} (Godot falls back to Forward Mobile)` };
	}
	if (!r.webgl2) {
		return { ok: false, why: 'the adapter is real but WebGL2 is missing' };
	}
	return { ok: true, why: `${a.vendor} ${a.architecture} (${a.description || a.device || 'real adapter'}), maxSampledTexturesPerShaderStage ${a.maxSampledTexturesPerShaderStage}, WebGL2 yes` };
}

export async function screenshot(page, file) {
	const r = await page.send('Page.captureScreenshot', { format: 'png' });
	fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
	return file;
}

// H.264 mp4. Headed on a hidden display: ffmpeg x11grab of that display. Headless: the CDP screencast piped to ffmpeg
// (frames arrive when the page changes, so they are timed by the clock, not by a fixed rate).
export async function record(chrome, file, { seconds = 5, fps = 30 } = {}) {
	const { width, height } = chrome.viewport;
	const out = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', file];
	if (!MODES[chrome.mode].headless) {
		const ff = spawn('ffmpeg', ['-loglevel', 'error', '-f', 'x11grab', '-framerate', String(fps), '-video_size', `${width}x${height}`, '-i', `${process.env.DISPLAY}+0,0`, ...out], { stdio: 'ignore' });
		const done = new Promise((r) => ff.on('exit', r));
		await sleep(seconds * 1000);
		ff.kill('SIGINT'); // INT lets ffmpeg finish the file
		await done;
		return file;
	}
	const ff = spawn('ffmpeg', ['-loglevel', 'error', '-use_wallclock_as_timestamps', '1', '-f', 'image2pipe', '-c:v', 'mjpeg', '-i', '-', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-r', String(fps), ...out], { stdio: ['pipe', 'ignore', 'ignore'] });
	const done = new Promise((r) => ff.on('exit', r));
	chrome.page.on('Page.screencastFrame', (p) => {
		ff.stdin.write(Buffer.from(p.data, 'base64'));
		chrome.page.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {});
	});
	await chrome.page.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: width, maxHeight: height, everyNthFrame: 1 });
	await sleep(seconds * 1000);
	await chrome.page.send('Page.stopScreencast');
	ff.stdin.end();
	await done;
	return file;
}

function flags(argv) {
	const o = { _: [] };
	for (let i = 0; i < argv.length; i++) {
		if (argv[i].startsWith('--')) {
			// --flag=--use-angle=vulkan: a Chrome flag starts with -- itself, so it only fits after an equals sign
			const eq = argv[i].indexOf('=');
			const k = argv[i].slice(2, eq < 0 ? undefined : eq);
			const v = eq >= 0 ? argv[i].slice(eq + 1) : ['json', 'sound'].includes(k) || argv[i + 1] === undefined || argv[i + 1].startsWith('--') ? true : argv[++i];
			o[k] = k === 'flag' ? [...(o.flag || []), v] : v; // --flag may repeat: extra Chrome flags
		} else {
			o._.push(argv[i]);
		}
	}
	return o;
}

async function main() {
	const [cmd, ...rest] = process.argv.slice(2);
	const o = flags(rest);
	const mode = o.mode || 'gpu';
	if (!['probe', 'check', 'shot', 'record', 'serve'].includes(cmd)) {
		console.error('usage: node chrome-harness.mjs probe|check|shot|record|serve ... (see the top of this file)');
		process.exit(2);
	}
	if (MODES[mode] && !MODES[mode].headless && !hiddenDisplay()) {
		reexecUnderXvfb(parseViewport(o.viewport));
	}
	const chrome = await launchChrome({ mode, viewport: o.viewport, sound: !!o.sound, extraFlags: o.flag || [], port: o.port ? Number(o.port) : 0 });
	let code = 0;
	try {
		if (cmd === 'probe' || cmd === 'check') {
			const r = await probeGpu(chrome.page);
			const j = judgeAdapter(r, Number(o['min-textures'] || 48));
			if (cmd === 'probe') {
				const a = r.adapter || {};
				console.log(o.json ? JSON.stringify({ mode, chrome: chrome.version, ...r, verdict: j }) : [
					`mode ${mode}, ${chrome.version}`, `navigator.gpu: ${r.hasNavigatorGpu}`, `requestAdapter: ${r.adapter ? 'adapter' : 'null'}`,
					`vendor/architecture: ${a.vendor || '-'} / ${a.architecture || '-'}`, `description: ${a.description || '-'}`, `isFallbackAdapter: ${a.isFallbackAdapter ?? '-'}`,
					`maxSampledTexturesPerShaderStage: ${a.maxSampledTexturesPerShaderStage ?? '-'}`, `WebGL2: ${r.webgl2}${r.webglRenderer ? ` (${r.webglRenderer})` : ''}`, `verdict: ${j.ok ? 'real card' : 'NOT the real card'}: ${j.why}`,
				].join('\n'));
			} else {
				console.log(`${j.ok ? 'PASS' : 'FAIL'} browser-gpu (${mode}): ${j.why}`);
			}
			code = j.ok ? 0 : 1;
		} else if (cmd === 'shot') {
			if (!o._[0] || !o._[1]) {
				throw new Error('node chrome-harness.mjs shot <url> <out.png>');
			}
			await navigate(chrome.page, o._[0], Number(o.wait || 800));
			console.log(await screenshot(chrome.page, path.resolve(o._[1])));
		} else if (cmd === 'serve') {
			console.log(`Chrome ${chrome.version} (${mode}) is up: browserUrl http://127.0.0.1:${chrome.port}\nstop it with: kill ${process.pid}`);
			await new Promise((res) => {
				process.on('SIGTERM', res);
				process.on('SIGINT', res);
			});
		} else if (cmd === 'record') {
			if (!o._[0] || !o._[1]) {
				throw new Error('node chrome-harness.mjs record <url> <out.mp4> [--seconds 5]');
			}
			await navigate(chrome.page, o._[0], 500);
			console.log(await record(chrome, path.resolve(o._[1]), { seconds: Number(o.seconds || 5), fps: Number(o.fps || 30) }));
		}
	} catch (e) {
		console.error(`harness: ${e.message}`);
		code = 1;
	} finally {
		await chrome.close();
	}
	process.exit(code);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
	main().catch((e) => {
		console.error(`harness: ${e.message}`);
		process.exit(1);
	});
}
