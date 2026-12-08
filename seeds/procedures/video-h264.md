---
id: video-h264
title: Board videos are H.264 (re-encode AV1 screencasts)
tags: video, evidence, ffmpeg
triggers: video, mp4, screencast, record, recording, clip, animation, av1, webm
source: task 61 log (project boards doc, apps-24)
---
## Use when

Any video that goes on the board in a look or a task: behaviour over time (animation, motion, timing, flicker, transitions, loading, sync) is shown by video, a screenshot cannot show it.

## Steps

1. Encode as H.264 in an MP4: `ffmpeg -i in.ext -c:v libx264 -pix_fmt yuv420p -movflags +faststart out.mp4` (odd sizes: add `-vf "pad=ceil(iw/2)*2:ceil(ih/2)*2"`).
2. Screencasts from the chrome-devtools MCP and from CDP are AV1 or webm: re-encode them first.
3. Long enough to show the behaviour; caption each variant.
4. Check: `ffprobe -v error -show_entries stream=codec_name -of csv out.mp4` prints `h264`.

## Checks

### a video encoder is available

```sh
ffmpeg -hide_banner -encoders 2>/dev/null | grep -q libx264 && echo "ffmpeg has libx264"
```
Fix: sudo apt install ffmpeg

## Traps

- pb upload converts a video the page cannot play (not H.264 yuv420p, an odd frame size, a huge bitrate) with ffmpeg when it is installed; `--no-convert` sends it untouched. Encode it properly yourself anyway, so what you looked at is what the user sees.
- Xvfb grabs: stop ffmpeg with `kill -INT` or the file has no index.

## Brief

Videos for the board are H.264 in an MP4 (`ffmpeg -c:v libx264 -pix_fmt yuv420p -movflags +faststart`). Re-encode AV1/webm screencasts. Verify with ffprobe that codec_name is h264.
