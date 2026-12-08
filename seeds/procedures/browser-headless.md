---
id: browser-headless
title: Headless Chrome for pages that need no graphics
tags: browser, headless, chrome, dom
triggers: headless, dom, layout, form, page structure, scrape, offline web audio, web audio, plain screenshot, puppeteer, playwright, cdp, link check
source: task 61 log (godotwebgpu-03, apps-24, frameling-54); measured 2026-12-08 by t61-procs (Chrome 158.0.8127.107)
files: chrome-harness.mjs
verified: 2026-12-08 t61-procs ok
---
## Use when

Headless IS right when nothing is rendered by the GPU: page structure, forms, plain screenshots where the GPU does not matter, offline Web Audio, DOM-only pages, link checks.

## Don't use when

WebGPU, WebGL, canvas or shader work, or any speed measurement: headless gets only a software adapter (see the table in browser-gpu). Use browser-gpu. Anything that needs the user's sign-in: real-chrome-devtools.

## Prerequisites

System `/usr/bin/google-chrome-stable`; Node 22+ for the harness (`pb proc browser-headless --files <dir>`).

## Steps

1. `node chrome-harness.mjs shot <url> out.png --mode dom --viewport 1280x800`, or in code `launchChrome({ mode: 'dom', viewport: '1280x800' })`.
2. Flags it uses: `--headless=new --user-data-dir=$(mktemp -d) --no-first-run --no-default-browser-check --window-size=W,H --remote-debugging-port=0 --mute-audio` plus the anti-throttling trio, X11 ozone only.
3. Puppeteer or Playwright: the same flags, `headless: 'new'`, and `ignoreDefaultArgs` for anything you do not want.
4. Videos of a headless page: the harness's `record` pipes the CDP screencast to ffmpeg (H.264, video-h264).
5. Never attach to the user's browser (`--autoConnect`): the chrome-devtools MCP default is now its own headless, isolated Chrome (real-chrome-devtools).

## Required flags

- `--headless=new`, a throwaway `--user-data-dir=$(mktemp -d)`, `--mute-audio` (or PULSE_SINK=claude_silent when the sound is recorded), `--remote-debugging-port=0`.
- The anti-throttling trio: `--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows` (frameling-54: only 6 of 20 scripts had it).

## Forbidden flags

- `--disable-gpu` when graphics or timing results matter: it silently kills acceleration. Fine for pure DOM, but then say the result is not a graphics result.
- `--auto-connect` / `--autoConnect`, and any attach to the user's own profile.
- `--no-sandbox` unless a container forces it (frameling-54 found it in Puppeteer scripts; it is not needed here).

## Checks

### Chrome is installed

```sh
test -x /usr/bin/google-chrome-stable && /usr/bin/google-chrome-stable --version
```
Fix: install google-chrome-stable, or set CHROME_BIN.

### headless starts, mutes, and cleans up

```sh
node "$PB_PROC_FILES/chrome-harness.mjs" probe --mode dom --json | node -e 'const r=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log("headless Chrome "+r.chrome+" answered a page on 127.0.0.1; WebGL2 "+r.webgl2+" (software here: not a graphics result)")'
```
Fix: Chrome would not start headless: check the path (CHROME_BIN) and that /tmp is writable.

## Traps

- Measured 2026-12-08 on this machine: `--headless=new` with the WebGPU flags gives a SwiftShader fallback adapter (isFallbackAdapter true, maxSampledTexturesPerShaderStage 16); with `--use-angle=vulkan` added, no adapter at all (null); with no GPU flags, no adapter. The full table is in browser-gpu. So graphics results from headless are quietly wrong.
- Playwright and Puppeteer default to headless: a WebGPU script that forgot `headless: false` falls back silently.
- Scripts with no throwaway profile write into a shared profile; none of 20 Puppeteer scripts in frameling set `--user-data-dir` or `--mute-audio` (frameling-54).
- Chrome 136+ refuses `--remote-debugging-port` on the default profile: it needs its own `--user-data-dir`.

## Cleanup

The harness closes its Chrome process group and deletes its profile. Otherwise kill the PID you started and `rm -rf` your `--user-data-dir` (process-cleanup).

## Evidence

PNG from `Page.captureScreenshot`; H.264 MP4 from the screencast.

## Brief

- Headless Chrome is only for pages with no graphics (DOM, layout, forms, offline Web Audio). `--headless=new --user-data-dir=$(mktemp -d) --no-first-run --no-default-browser-check --remote-debugging-port=0 --mute-audio` plus `--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows`.
- Headless gets only a SwiftShader software adapter: never use it for WebGPU, WebGL or timing (browser-gpu).
- No `--disable-gpu` when graphics matter, never `--autoConnect` or the user's profile.
