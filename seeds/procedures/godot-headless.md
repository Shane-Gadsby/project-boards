---
id: godot-headless
title: Godot headless: imports, loading, net tests, audio timing
tags: godot, headless, ci
triggers: godot headless, import, load test, net test, multiplayer, host and clients, dummy renderer, audio timing, quit-after
source: task 61 log (godotwebgpu-03, ar-wing-racing-df); ar-wing-racing tools/net_test.sh
---
## Use when

Imports, scene loading, logic and network tests that draw nothing; offline audio timing.

## Don't use when

Shaders or anything drawn (they do not compile headless): godot-native-window. The editor in `--headless` has a 2x2 window.

## Steps

1. `godot --headless --path . ...` for imports and loading.
2. When audio timing matters: `--display-driver headless --rendering-driver dummy --audio-driver PulseAudio`, with `PULSE_SINK=claude_silent` (silent-audio).
3. Local multi-instance (ar-wing-racing `tools/net_test.sh NCLIENTS PORT`): a headless host and N clients on localhost in real time (not `--fixed-fps`): the host with `--host=PORT --net-wait=N`, each client with `--join=127.0.0.1:PORT`, logs in `$NET_OUT`, `timeout 400` on each, `wait` for all.

## Traps

- `--headless` is a 2x2 editor: it renders nothing useful.
- Pick distinct ports per run; stop only the Godot processes you started.

## Cleanup

`wait` for your own background PIDs; kill by PID, never `pkill -f godot` (process-cleanup).

## Brief

`godot --headless` is for imports, loading and net tests (host plus clients on localhost, distinct ports). Shaders need a window (godot-native-window). Audio timing: `--display-driver headless --rendering-driver dummy --audio-driver PulseAudio` with PULSE_SINK=claude_silent.
