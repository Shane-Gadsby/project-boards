---
id: godot-native-window
title: Godot with a window on Xvfb (Vulkan), captures and movies
tags: godot, gui, gpu, video
triggers: godot, gdscript, scene, shader, shader error, write-movie, fixed-fps, race, capture, game window, tscn
source: ar-wing-racing tools/capture.sh and tools/video.sh; ~/.claude/notes/gui-screenshots.md; doc test-procedures
files: xvfb-capture.sh
---
## Use when

Checking exported scenes, shaders or a game's look: shaders do not compile headless, so draw them in a window under Xvfb with the Vulkan driver and look for `SHADER ERROR`. Stills of a scene; short clips of it.

## Don't use when

Pure logic, imports and loading with no drawing: godot-headless. Anything that must run on the user's real display.

## Prerequisites

hidden-display, silent-audio. The Godot WebGPU build is at `/mnt/109313D2109313D2/applications/godot-webgpu/godot-webgpu`.

## Steps

1. A windowed Godot under Xvfb uses Vulkan on the real card; log the adapter and check it is not llvmpipe (gpu-under-xvfb).
2. Stills (ar-wing-racing `tools/capture.sh`): `/mnt/109313D2109313D2/applications/silent-audio/silent-audio.sh xvfb-run -a -s "-screen 0 1920x1080x24" timeout 180 "$G" --path . --resolution 1920x1080 res://scenes/race.tscn -- --capture=OUT --shots="2,5,10"`, filtering the output for `CAPTURED|GPU |ERROR|Vulkan`.
3. A clip with Godot's movie writer (`tools/video.sh`): `xvfb-run -a -s "-screen 0 1920x1080x24" timeout 1500 "$G" --path . --resolution 1280x720 --fixed-fps 30 --write-movie "$TMP/clip.avi" --quit-after $((SECS*30)) res://scenes/race.tscn`, then `ffmpeg -i clip.avi -c:v libx264 -pix_fmt yuv420p -crf 22 -preset medium out.mp4` (video-h264). `--write-movie` records the game's audio with no sound device (`AUDIO=1` keeps it as AAC).
4. Timing: gpu-under-xvfb (quarter-size window).

## Required flags

- `--path .` and an explicit scene; `--fixed-fps 30` with `--write-movie`.

## Traps

- A shader error is only visible with a window: grep the log for `SHADER ERROR`.
- Godot's `--audio-driver Dummy` gives no sound at all, so audio timing cannot be tested with it (godot-headless).

## Cleanup

Delete the avi and temp folders; stop the Godot you started by its PID.

## Brief

Windowed Godot runs under `xvfb-run -a -s "-screen 0 1920x1080x24"` with `PULSE_SINK=claude_silent`; Vulkan draws on the real card (log the adapter). Clips: `--fixed-fps 30 --write-movie clip.avi --quit-after N`, then H.264 with ffmpeg. Grep the log for SHADER ERROR.
