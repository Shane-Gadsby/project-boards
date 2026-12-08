---
id: browser-gpu
title: Chrome with the real GPU (WebGPU, WebGL, canvas speed)
tags: browser, gpu, webgpu, webgl, chrome
triggers: webgpu, webgl, canvas, navigator.gpu, adapter, browser gpu, chrome gpu, godot web, wasm, shader in the browser, browser speed, playwright, puppeteer
source: godotwebgpu-03 and apps-24 (docs-media-chrome) memories; ar-wing-racing-df and barro-34 proposals; frameling-54 audit; measured 2026-12-08 by t61-procs (Chrome 158.0.8127.107, RTX 4080 SUPER)
files: chrome-harness.mjs
verified: 2026-12-08 t61-procs ok
---
## Use when

Anything that needs the real card in a browser: WebGPU, WebGL, canvas or shader speed, Godot web exports, a look at a GPU page.

## Don't use when

- Plain page structure, forms or layout where the GPU does not matter: browser-headless is simpler.
- The page needs the user's signed-in session: real-chrome-devtools (last resort).
- Firefox: browser-firefox.

## Prerequisites

hidden-display tools, system `/usr/bin/google-chrome-stable` (not Playwright's bundled Chromium: no real WebGPU), silent-audio. Node 22+ for the harness.

## Steps

1. Get the harness: `pb proc browser-gpu --files "$SCRATCH/chrome"`. It launches headed system Chrome under `xvfb-run -a` with a throwaway `--user-data-dir`, `--mute-audio`, the anti-throttling trio and the flags below, kills only its own processes, and has `probe`, `check`, `shot`, `record` and `serve`.
2. Check the adapter first (from a page on `http://127.0.0.1`; about:blank has no `navigator.gpu`): `node "$SCRATCH/chrome/chrome-harness.mjs" check`.
3. Screenshot: `node chrome-harness.mjs shot <url> out.png --viewport 1280x800`. Video: `node chrome-harness.mjs record <url> out.mp4 --seconds 8` (H.264, video-h264).
4. As a library: `import { launchChrome, probeGpu, screenshot, record } from './chrome-harness.mjs'`; `launchChrome({ mode: 'gpu', viewport: '1280x800' })` returns `{ page, close }`; always `await close()`.
5. Playwright instead: `executablePath: '/usr/bin/google-chrome-stable'`, `headless: false`, `ignoreDefaultArgs: ['--enable-unsafe-swiftshader']`, the flags below, run inside `xvfb-run`.

## Required flags

- `--enable-unsafe-webgpu --enable-features=Vulkan --use-vulkan --ignore-gpu-blocklist`
- headed (no `--headless`) on a hidden display
- `--user-data-dir=$(mktemp -d)` (Chrome 136+ also needs it for any remote-debugging port)
- `--mute-audio` (or `PULSE_SINK=claude_silent` when the sound is recorded)
- the anti-throttling trio: `--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows` (frameling-54 found only 6 of 20 scripts had them)
- WebGL on the card as well as WebGPU: add `--use-angle=vulkan` (see the table)

## Forbidden flags

- `--disable-gpu` when graphics or timing matter: it silently kills WebGPU and WebGL acceleration (frameling-54 found 14 scripts passing it). No `--disable-gpu` at all.
- `--headless` for a real GPU: see browser-headless and the table.
- `--enable-unsafe-swiftshader`, `--no-sandbox`, Playwright's bundled Chromium.
- `--autoConnect` or any attach to the user's own Chrome (real-chrome-devtools).

## Checks

### Chrome is installed

```sh
test -x /usr/bin/google-chrome-stable && /usr/bin/google-chrome-stable --version
```
Fix: install google-chrome-stable, or set CHROME_BIN to a Chrome path.

### the page sees the real card

```sh
node "$PB_PROC_FILES/chrome-harness.mjs" check --mode gpu
```
Fix: you are on a software adapter or Chrome got the wrong flags: use mode gpu (headed under xvfb-run with the required flags), not headless, and gpu-preflight if the card is busy.

## Traps

- Measured on this machine, 2026-12-08, Chrome 158.0.8127.107, from a page on 127.0.0.1 (run each twice, identical):

  | mode | flags | requestAdapter | vendor / architecture | isFallbackAdapter | maxSampledTexturesPerShaderStage | WebGL2 |
  | --- | --- | --- | --- | --- | --- | --- |
  | a: headed in Xvfb | WebGPU flags | adapter | nvidia / lovelace | false | 48 | yes, but llvmpipe (software) |
  | b: headed in Xvfb | WebGPU flags + `--use-angle=vulkan` | adapter | nvidia / lovelace | false | 48 | yes, on the NVIDIA card (ANGLE Vulkan) |
  | c: `--headless=new` | WebGPU flags | adapter | google / swiftshader | true | 16 | yes, SwiftShader |
  | c2: `--headless=new` | WebGPU flags + `--use-angle=vulkan` | null | none | none | none | yes, on the NVIDIA card |
  | d: `--headless=new` | no GPU flags | null | none | none | none | yes, SwiftShader |

- So the sessions disagreed, and on Chrome 158 both were partly right: headed gets the real WebGPU adapter (a and b), headless gets only a software fallback (c: swiftshader, 16 textures, below the 48 Godot needs) or none (c2, d). `--use-angle=vulkan` did not make WebGL2 go missing here (godotwebgpu's note said it does): it is the only mode where WebGL2 is on the card too, while mode a gives WebGL2 on llvmpipe. Use a for WebGPU only; use b when WebGL must be on the card; re-run `pb proc check browser-gpu` after a Chrome update and test your own app before switching.
- `maxSampledTexturesPerShaderStage` under 48 makes Godot fall back to Forward Mobile: an adapter that passes the other checks can still be wrong for it.
- about:blank and `file:` pages have no `navigator.gpu`: probe from `http://127.0.0.1`.
- Playwright launches headless by default: a "regression" on 2026-10-20 was exactly that (swiftshader, no WebGPU canvas present).
- Delegated workers do not read memory: paste `pb proc browser-gpu --brief` into their prompts and grep their scripts for `launch(`. godotwebgpu found 2 of 47 browser scripts without the flags; the user caught flagless runs three times.
- Headed Chrome under Xvfb needs the Xvfb to be yours: the harness refuses `DISPLAY=:0` and removes `WAYLAND_DISPLAY`.
- The chrome-devtools MCP can attach to the Chrome you started: `node chrome-harness.mjs serve --mode gpu --port 9222`, then run the MCP with `--browserUrl http://127.0.0.1:9222`. See real-chrome-devtools for how the MCP servers are set up.

## Cleanup

The harness kills its own Chrome group and deletes its profile on exit. Check with process-cleanup; `serve` is stopped with the `kill <pid>` it printed.

## Evidence

PNG via `Page.captureScreenshot` or `import`; H.264 MP4 via `ffmpeg -f x11grab` on the hidden display (record). Put the adapter line in the caption.

## Brief

- Real-GPU Chrome: system `/usr/bin/google-chrome-stable`, HEADED, inside `xvfb-run -a`, with `--enable-unsafe-webgpu --enable-features=Vulkan --use-vulkan --ignore-gpu-blocklist` (add `--use-angle=vulkan` when WebGL must be on the card too), a throwaway `--user-data-dir=$(mktemp -d)`, `--mute-audio` (or PULSE_SINK=claude_silent), and the trio `--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows`.
- NEVER `--headless` (software adapter only), `--disable-gpu`, `--no-sandbox`, `--enable-unsafe-swiftshader`, Playwright's bundled Chromium, or an attach to the user's Chrome.
- Check from a page on http://127.0.0.1: adapter not a fallback (isFallbackAdapter false, not swiftshader/llvmpipe), maxSampledTexturesPerShaderStage >= 48. A ready harness: `pb proc browser-gpu --files <dir>`.
