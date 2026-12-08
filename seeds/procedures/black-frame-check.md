---
id: black-frame-check
title: Check a shot is not all black (NVIDIA under Xvfb) and restart the app
tags: gui, display, gpu, screenshots
triggers: black, blank screenshot, all black, empty frame, nothing drawn, first frame
source: ~/.claude/notes/gui-screenshots.md (seen 2026-11-28); Umber and Frameling scripts/capture.sh
files: xvfb-capture.sh, check-hidden-display.sh
---
## Use when

Every screenshot or video taken on a hidden display, before you trust it. A shot that is black is not "the app drew nothing": it can be the card's frames never reaching Xvfb.

## Don't use when

The app really draws a black screen (a black canvas test): compare against a known good shot instead.

## Steps

1. After the window appears, take a frame and read its brightest value:
   `import -window root -colorspace gray -format '%[fx:maxima]' info:`
   If that prints `0` the frame is black.
2. Wait a few seconds for the first frame (a window is black before its first draw), then if it is still black, stop the app and start it again. Twice at most; a second black window stops the run with a message instead of saving black shots.
3. Never fall back to lavapipe: it is far too slow to drive.
4. `xvfb-capture.sh` (attached to hidden-display) does steps 1 to 3 and warns on any black `shot`.

## Checks

### a test frame is not black

```sh
bash "$PB_PROC_FILES/check-hidden-display.sh" frame
```
Fix: restart the app (and the Xvfb); if it keeps happening, tell the user, do not use software rendering.

## Traps

- Seen 2026-11-28 for about 10 minutes with NVIDIA, no error, cause not found; vkcube did it too, so it is not the app.
- An empty Xvfb screen is black too: the check opens its own small window to photograph.

## Brief

After every shot on a hidden display check it: `import -window root -colorspace gray -format '%[fx:maxima]' info:` printing 0 means black. Restart the app once; a second black window means stop and report, never fall back to lavapipe.
