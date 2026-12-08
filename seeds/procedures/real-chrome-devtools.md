---
id: real-chrome-devtools
title: The chrome-devtools MCP, and the user's real Chrome (last resort)
tags: browser, mcp, browser-signed-in, needs-user
triggers: chrome-devtools, mcp, signed in, sign-in, login, studydesk, moodle, si-admin, real chrome, user's chrome, autoconnect, cookies, vpn
source: task 61 log (apps-24, interactives); ~/.claude.json; task 64 decision (the user, 2026-12-08); chrome-devtools-mcp 1.15 options
---
## Use when

The default `chrome-devtools` MCP server is fine for everyday browser work: it runs `npx chrome-devtools-mcp@latest --isolated --headless` (with `PULSE_SINK=claude_silent`): a throwaway profile and no window. Use it for DOM and layout pages (browser-headless).

The user's own signed-in Chrome is the last resort, and only for sessions that need their sign-ins (StudyDesk or Moodle, si-admin): the `chrome-devtools-real` server, which runs `--autoConnect`.

## Don't use when

- The page needs the real GPU: browser-gpu. The default server is headless, so it gets a software adapter.
- You can start your own Chrome: always do that instead.
- Without the user's OK for `chrome-devtools-real`: it works in their real browser, on their real screen, with their sign-ins.

## Steps

1. Which servers exist: since 2026-12-08 `~/.claude.json` has `chrome-devtools` (`--isolated --headless`, the default for sessions started from now on) and `chrome-devtools-real` (`--autoConnect`). Sessions already running keep the old single `--autoConnect` server until they restart: in those, treat every chrome-devtools call as the user's real browser.
2. With `chrome-devtools-real`: `list_pages` first, then `new_page` and work in your own tab; close what you open; never navigate the user's tab. An agent attached with `--autoConnect` on 2026-12-08 and left a tab on about:blank.
3. Point the MCP at a Chrome you started instead of `--autoConnect`: start it with the harness, `node chrome-harness.mjs serve --mode gpu --port 9222` (browser-gpu; it prints `kill <pid>` to stop it), then run the MCP with `--browserUrl http://127.0.0.1:9222` (or `--wsEndpoint ws://127.0.0.1:9222/devtools/browser/<id>`). Other options: `--executablePath`, `--viewport 1280x720`, `--headless`, `--isolated`. Changing `~/.claude.json` is the user's call: propose it, do not do it.
4. Network: moodle.test framing localhost is blocked. With the VPN off, StudyDesk work is look-only shots on prod (LATTTe 3197) or tag the task `needs-vpn`. Clear the cache before trusting a local check, and use `ignoreCache` because of `?v=` stamps.
5. Screencasts from the MCP are AV1: re-encode (video-h264).

## Forbidden flags

- `--autoConnect` (or any attach to the user's Chrome) for anything that does not need their sign-in.

## Checks

### a debugging port answers (a Chrome you started, for --browserUrl)

```sh
v=$(curl -fsS -m 3 "http://127.0.0.1:${CDP_PORT:-9222}/json/version") || { echo "nothing answers on port ${CDP_PORT:-9222}"; exit 1; }
echo "$v" | sed -n 's/.*"Browser": "\(.*\)",/CDP answers: \1/p'
```
Fix: start one: node chrome-harness.mjs serve --mode gpu --port 9222 (pb proc browser-gpu --files <dir>), or set CDP_PORT.

## Traps

- The MCP attaches to the user's real Chrome, on their real screen: that breaks the display rule.
- `new_page` tabs you do not close pile up in the user's browser.
- Screencasts are AV1: they do not play on the board until re-encoded.

## Cleanup

Close every page you opened (`close_page`); stop any Chrome you started by its PID.

## Brief

Use your own Chrome (browser-gpu or browser-headless). The `chrome-devtools` MCP is `--isolated --headless` (a throwaway profile); `chrome-devtools-real` is the user's own signed-in Chrome via `--autoConnect`: only with the user's OK, `list_pages` first, work in your own tab, close what you open, never navigate theirs. Older running sessions still have only the autoConnect server.
