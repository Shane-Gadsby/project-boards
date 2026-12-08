---
id: visual-evidence
title: What counts as evidence for a visual change
tags: evidence, look, screenshots, video
triggers: look, screenshot, before after, a/b, compare, renderer parity, show the user, visual, animation, flicker, regression
source: the board's global rules 1 and 2; task 61 log (project boards doc)
---
## Use when

Anything the user judges by eye: a rendering difference, a UI change, before and after, option A or B, anything over time.

## Steps

1. Stills for each variant, cropped to what matters and captioned (a "look" hand-off: `pb look "<title>" a.png::Before b.png::After`).
2. Video for anything whose point is behaviour over time: animation, motion, timing, flicker, transitions, loading, sync (video-h264). A screenshot cannot show it.
3. For renderer parity compare with a native reference render of the same scene.
4. Take them the right way: hidden-display (or browser-gpu) with the checks, silent-audio.
5. Say which procedure took them: `pb look ... --procedure hidden-display`. When the user says a look was wrong, this tells whether the procedure or the change was at fault.

## Traps

- Never describe a visual difference only in words, and never ask the user to go and look for themselves.
- The server refuses a `look` without at least one screenshot or video.
- A black frame or a software adapter looks like a real result: run the checks first.

## Evidence

PNG stills per variant; H.264 MP4 for behaviour; the procedure id on the hand-off.

## Brief

Visual A/B goes to the user as a `look` with a captioned screenshot of each variant; behaviour over time goes as a short H.264 video of each. Take them with hidden-display or browser-gpu, run the checks, and pass `--procedure <id>` to `pb look`.
