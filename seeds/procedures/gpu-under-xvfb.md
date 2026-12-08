---
id: gpu-under-xvfb
title: GPU work under Xvfb: the real card, and timings that are not 5x wrong
tags: gpu, display, timing, vulkan
triggers: gpu time, frame time, ms per frame, fps, benchmark, timing, performance, profile, vulkan, llvmpipe, swiftshader, how fast
source: ~/.claude/notes/gui-screenshots.md (ar-wing-racing-26, 2026-12-07); doc test-procedures
files: check-gpu.sh
---
## Use when

Anything that claims a speed, or any run on a hidden display that uses the GPU: frame or pass times, benchmarks, "is it the real card".

## Don't use when

- Load, boot or container paths where the renderer does not matter: ci-software-gpu is fine there.
- The integrated GPU (Raphael): Xvfb has no DRI3, so use a headless gnome-shell Wayland session with Mesa's EGL (Umber's `scripts/bench-igpu.sh`).

## Prerequisites

hidden-display. gpu-preflight first, so another program is not holding the card.

## Steps

1. Check the adapter is the real card, not llvmpipe or SwiftShader: log it, and run the adapter check below.
2. Render at full size but show a quarter-size window. Each 1080p frame copied from NVIDIA Vulkan to Xvfb costs about 70 ms, so a full-size window runs at about 12 fps and leaves the GPU idling at low clocks (about 210 MHz on a 4080): measured GPU times come out about 5x too high and noisy.
   In Godot: root `content_scale_mode` VIEWPORT, `content_scale_size` = full size, window = full size / 4.
3. Average the GPU time over all frames, skipping the couple after any readback.
4. Run GPU tests one at a time (`--test-threads=1`); in parallel on a busy card they fail in dozens.
5. Write the card, the mode (Xvfb) and the window size beside the number, and name this procedure in the log: `pb update <task> --note "..." --procedure gpu-under-xvfb`.

## Checks

### the Vulkan adapter is the real card

```sh
bash "$PB_PROC_FILES/check-gpu.sh" adapter
```
Fix: check the NVIDIA driver (nvidia-smi); do not test renderer-dependent things on llvmpipe.

### nothing else is using the card

```sh
bash "$PB_PROC_FILES/check-gpu.sh" busy
```
Fix: wait, or ask the user. Never kill their process.

## Traps

- GLX falls back to software on this display; only Vulkan gives the card.
- Timings at full window size are about 5x too high (above): do not compare them with numbers from a real display.
- Parallel GPU tests on a busy card fail in dozens (Umber's experience).

## Evidence

The number with card, mode and window size beside it; the `pb update --procedure gpu-under-xvfb` log line.

## Brief

- Under Xvfb, render full size but show a quarter-size window; average GPU time over all frames, skip the couple after any readback.
- Log the adapter; it must be the real card, never llvmpipe/SwiftShader.
- One GPU test at a time. Run `pb proc check gpu-under-xvfb` first. Say card, mode and window size beside every number.
