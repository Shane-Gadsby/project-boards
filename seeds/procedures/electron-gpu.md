---
id: electron-gpu
title: Electron apps under Xvfb (software and card modes)
tags: electron, gui, gpu
triggers: electron, frameling, colour profile, force-color-profile, srgb, gpu-check
source: doc test-procedures (Frameling docs/colour-and-gpu.md, scripts/lib/gpu-check.cjs)
files: xvfb-capture.sh
---
## Use when

Frameling and any Electron app: screenshots, colour checks, anything that depends on which renderer you really got.

## Steps

1. Run under hidden-display (`xvfb-run -a`), config in a throwaway folder (throwaway-config; Frameling: `FRAMELING_CONFIG_DIR`).
2. Use Frameling's `software` and `card` modes described in its `docs/colour-and-gpu.md`, with `--force-color-profile=srgb`.
3. `scripts/lib/gpu-check.cjs` says which renderer you actually got: run it first.
4. Frameling's `native/scripts/capture.sh` has the black-frame restart (black-frame-check).

## Traps

- Electron trees outlive their agent (one ran 6 hours under a deleted worktree): process-cleanup.
- A software renderer standing in for the card is a quiet wrong result.

## Brief

Electron under `xvfb-run -a`, config in a throwaway folder, `--force-color-profile=srgb`, and check which renderer you got (Frameling's scripts/lib/gpu-check.cjs) before judging pixels. Kill only the Electron you started.
