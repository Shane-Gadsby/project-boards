---
id: browser-attach-tab
title: Attach to a tab the user already has open (raw CDP)
tags: browser, cdp, profiling
triggers: attach, open tab, profile the page, devtools script, measurement tool, remote debugging port, web audio profiling, the user hosts
source: godotwebgpu memory feedback_tools_attach_to_open_tab (2026-10-16); tests/web_audio_profiling.mjs
---
## Use when

The user asked for a measurement or "devtools script" and they host and open the page themselves (for example their dev server on localhost:8060).

## Don't use when

You launch the page yourself: browser-gpu or browser-headless, with your own throwaway Chrome.

## Steps

1. A small standalone zero-dependency `.mjs` that connects to the already open tab over Chrome's remote debugging port: Node 22 built-in `fetch` and `WebSocket`, raw CDP, no Playwright, no server.
2. `--tab <substring>` picks the target; try `localhost`, `127.0.0.1` and `[::1]` for the port (Chrome here binds `[::1]`).
3. Remind the user that Chrome 136+ needs its own `--user-data-dir` for the port.
4. Keep any serving or launching in your own scratch harness, not in the deliverable. Example: `tests/web_audio_profiling.mjs` in godotwebgpu.

## Traps

- The user said (2026-10-16): "I really just wanted it to profile the currently open tab's devtools, I'd handle the hosting and similar" after a serve-and-launch harness was built around the script.

## Brief

For a profiling or measurement script the user runs against their own open tab: standalone `.mjs`, Node 22 built-in fetch/WebSocket, raw CDP, `--tab <substring>`; no Playwright, no hosting. Chrome 136+ needs its own `--user-data-dir` for the debugging port.
