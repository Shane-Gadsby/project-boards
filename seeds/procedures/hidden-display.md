---
id: hidden-display
title: Run anything with a window on a hidden display (Xvfb)
tags: gui, display, screenshots, video
triggers: window, screenshot, screen shot, gui, click, hover, tooltip, xdotool, record the screen, video of, app opens, electron, egui, gtk, qt
source: ~/.claude/notes/gui-screenshots.md; Umber scripts/capture.sh; doc test-procedures (umber session, 2026-12-08)
files: xvfb-capture.sh, check-hidden-display.sh
verified: 2026-12-08 t61-procs ok
---
## Use when

Anything that opens a window: screenshots, clicks, hover, tooltips, recordings, a browser, an Electron or Godot window. The user's pointer, keyboard and focus are never touched.

## Don't use when

- Presenting to a real monitor, real pen pressure, anything the user must judge with their hands: that goes to the user as a `steps` hand-off (see user-hands).
- A page that needs no window at all (plain DOM and layout): browser-headless is lighter.
- Timing the GPU: read gpu-under-xvfb first, a full-size window gives wrong numbers.

## Prerequisites

xvfb-run, xdotool, import (ImageMagick) and ffmpeg installed. For sound, read silent-audio too: a hidden window still plays its sound out loud.

## Steps

1. Run the whole thing inside one hidden display, never on `DISPLAY=:0`:
   `xvfb-run -a -s "-screen 0 1600x1000x24" <script>`. Everything inside inherits the hidden `DISPLAY`. Unset `WAYLAND_DISPLAY` for the app.
2. Point the app's config and state at `mktemp -d` folders (see throwaway-config) so it never touches real settings.
3. No window manager runs there. Place the window with `xdotool windowmove $WIN 0 0` and `windowsize`, and `xdotool windowfocus --sync $WIN` before every key press, or keys go nowhere.
4. Hover and tooltips: `xdotool mousemove` moves Xvfb's own pointer; wait out the tooltip delay.
5. Stills: `import -window root out.png`. Video: `ffmpeg -f x11grab -framerate 30 -video_size WxH -i $DISPLAY -c:v libx264 -pix_fmt yuv420p out.mp4`, stopped with `kill -INT` (see video-h264).
6. Scale is 1.0 and GNOME's theme is not running.
7. A working harness is attached: `pb proc hidden-display --files <dir>` writes `xvfb-capture.sh` (starts Xvfb, runs your app, places the window, retries on black, gives you `click`, `key`, `shot`, `record` helpers) and the checks. Umber's `scripts/capture.sh` (in `/mnt/109313D2109313D2/projects/umber`) is the original it came from.

## Required flags

- `xvfb-run -a`: picks a free display number; never hard-code `:99`.
- `-s "-screen 0 WxHx24"`: say the size you want captured.

## Forbidden flags

- Never `DISPLAY=:0` and never a browser or app started without the Xvfb wrapper: test windows steal focus and cover the user's screen (the user, 2026-10-30).

## Checks

### tools installed

```sh
bash "$PB_PROC_FILES/check-hidden-display.sh" tools
```
Fix: sudo apt install xvfb xdotool imagemagick ffmpeg

### display is an Xvfb, not the desktop

```sh
bash "$PB_PROC_FILES/check-hidden-display.sh" display
```
Fix: run the check (and your script) under: xvfb-run -a -s "-screen 0 1600x1000x24" ...

### a test frame is not black

```sh
bash "$PB_PROC_FILES/check-hidden-display.sh" frame
```
Fix: restart the app and look again; never fall back to lavapipe (see black-frame-check).

## Traps

- Vulkan still renders on the real card under Xvfb (only presenting goes through X); GLX falls back to software. Log the adapter to check it is not llvmpipe.
- Now and then NVIDIA's frames never reach Xvfb and every shot is black with no error (seen 2026-11-28 for about 10 minutes, cause not found; vkcube did it too). See black-frame-check.
- `xvfb-run` keeps the screen behind a private Xauthority (the `-auth` file in the Xvfb command line). Run ffmpeg x11grab inside the same environment, or pass `XAUTHORITY`.
- An empty Xvfb screen is black whatever is drawn on its root window: take test pictures of a real window.

## Cleanup

Xvfb stops when `xvfb-run` exits normally. If a run was killed, find your own stale ones (process-cleanup): `ps -eo pid,args | grep "^[0-9 ]*Xvfb"`, and stop only the ones you started (Xvfb needs `kill -9`).

## Evidence

PNG stills and H.264 MP4 clips (video-h264), named for what they show. Say the display size and the adapter in the caption when it matters.

## Brief

- Run every window-opening command under `xvfb-run -a -s "-screen 0 1600x1000x24" ...`. Never on DISPLAY=:0; unset WAYLAND_DISPLAY.
- No window manager: `xdotool windowmove/windowsize`, and `xdotool windowfocus --sync <win>` before every key.
- Stills `import -window root out.png`; video `ffmpeg -f x11grab ... -c:v libx264 -pix_fmt yuv420p`, stop with `kill -INT`.
- Config and state in `mktemp -d`. Check the shot is not all black: `import -window root -colorspace gray -format '%[fx:maxima]' info:` must not print 0; restart the app if it does.
- Sound: PULSE_SINK=claude_silent (silent-audio).
