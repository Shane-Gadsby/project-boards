---
id: multi-monitor-standin
title: Multi-monitor layouts on Xvfb: a stand-in xrandr
tags: gui, display, monitors
triggers: multi-monitor, multiple monitors, second monitor, dual screen, xrandr, listmonitors, monitor layout
source: ~/.claude/notes/gui-screenshots.md (OpenTabletDriverGUI / Penpal session)
---
## Use when

An app that reads the monitor layout (multi-monitor tablet mapping, window placement across screens) and must be tested on a hidden display.

## Steps

1. Xvfb takes `xrandr --setmonitor` but does not list those monitors.
2. Put a stand-in `xrandr` first on `PATH` that replays the real desktop's `--listmonitors` and `--query` output (capture them once into files).
3. Run the app under hidden-display with that `PATH`.

## Traps

- Keep the stand-in in your own scratch folder, never in a system path: it must only apply to your run.

## Brief

For multi-monitor layouts under Xvfb put a stand-in `xrandr` first on PATH that replays the real desktop's `--listmonitors` and `--query` output; Xvfb does not list `--setmonitor` monitors.
