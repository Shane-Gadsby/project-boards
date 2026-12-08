---
id: headless-blender
title: Blender in background mode only
tags: blender, headless, assets
triggers: blender, glb, render preview, bpy, add-on, addon, .blend
source: barro docs/TESTING.md; ar-wing-racing tools/blender/render_all.sh
---
## Use when

Any script or test that drives Blender: it only ever runs in background mode, never on the user's desktop.

## Steps

1. Binary: `$BLENDER`, or `/mnt/109313D2109313D2/applications/blender/blender`, or one on the PATH (Blender 4.2 or newer).
2. `blender -b --factory-startup -P script.py -- args`: `-b` is background, `--factory-startup` ignores the user's add-ons and settings so results do not depend on them.
3. Previews: ar-wing-racing's `tools/blender/render_all.sh` calls `$B -b --python tools/blender/render_preview.py -- model.glb +y 3q=out.png`.
4. No GPU is needed for logic checks (about a second). A round trip with a real app runs the app on hidden-display.

## Forbidden flags

- No `blender` without `-b`: it opens a window on the user's desktop.

## Brief

Run Blender only as `blender -b --factory-startup -P script.py -- ...` (binary: `$BLENDER`, `/mnt/109313D2109313D2/applications/blender/blender`, or PATH). Never without `-b`.
