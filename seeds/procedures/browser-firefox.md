---
id: browser-firefox
title: Firefox WebGPU (prefs, and what Xvfb cannot show)
tags: browser, firefox, webgpu
triggers: firefox, gecko, webgpu firefox, firefox_prefs, cross-browser
source: godotwebgpu memories feedback_browser_launch_flags and feedback_tests_on_xvfb (verified 2026-10-30); task 61 log
---
## Use when

A WebGPU page must also be checked in Firefox.

## Steps

1. Playwright with `{ headless: false, firefoxUserPrefs: FIREFOX_WEBGPU_PREFS }` from godotwebgpu's `webgpu_tests/scene_smoketest/firefox_prefs.mjs`; without the prefs Firefox has no WebGPU.
2. Run it under hidden-display (`xvfb-run -a`), with a throwaway profile, `PULSE_SINK=claude_silent`.
3. On Xvfb Firefox gets the real adapter (a non-fallback adapter, maxTextureDimension2D 32767; lavapipe tops out at 16384) and creates a device, but it cannot composite a WebGPU canvas: screenshots read back black.

## Don't use when

You need pixels from the WebGPU canvas: those checks SKIP on Xvfb (run on the real display only if the user agrees). Headless Firefox has no adapter.

## Traps

- dom.webgpu.allow-present-without-readback=false and gfx.webrender.software do not fix the black canvas.
- Do not mistake the black Firefox screenshot for a bug in the page: compare with Chrome (browser-gpu).

## Brief

Firefox WebGPU: `headless: false` with the WebGPU prefs, under `xvfb-run -a`. It gets the real adapter but its WebGPU canvas screenshots come back black on Xvfb, so skip pixel checks there. Headless Firefox has no adapter.
