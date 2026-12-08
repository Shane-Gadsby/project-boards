---
id: igpu
title: The integrated GPU (Raphael): speed on a small machine
tags: gpu, igpu, timing
triggers: igpu, integrated gpu, raphael, small machine, low-end, weak gpu, wayland, gnome-shell headless
source: doc test-procedures (Umber scripts/bench-igpu.sh)
---
## Use when

Checking speed on a small machine.

## Steps

1. Xvfb has no DRI3, so it cannot show the integrated GPU. Run a headless gnome-shell Wayland session with Mesa's EGL instead: Umber's `scripts/bench-igpu.sh` (in `/mnt/109313D2109313D2/projects/umber`).
2. Say in the result that it is the iGPU, and the mode.

## Traps

- gpu-under-xvfb's numbers are for the NVIDIA card, not this.

## Brief

For the iGPU use a headless gnome-shell Wayland session with Mesa's EGL (Umber's scripts/bench-igpu.sh); Xvfb has no DRI3.
