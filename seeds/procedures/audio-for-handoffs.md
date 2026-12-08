---
id: audio-for-handoffs
title: Sound for a hand-off: record it, caption it, say "unmute"
tags: audio, sound, video, handoff, look
triggers: sound look, audio look, hear, listen, record the audio, sound effect, with sound, music, loudness, lufs
source: task 61 log (sessions); ~/.claude/notes/gui-screenshots.md
---
## Use when

The user should judge a sound (an effect, music, an alarm) in a `look` hand-off.

## Prerequisites

silent-audio, so it was recorded rather than played out loud.

## Steps

1. Record from the monitor of the silent sink: `parecord -d claude_silent.monitor --file-format=wav out.wav`, or `ffmpeg -f pulse -i claude_silent.monitor -t 20 out.wav`. Godot: `--write-movie` captures its audio with no device.
2. Make an MP4 with caption cards (what is playing, one card per variant), loudness-normalised to -16 LUFS so variants are comparable: `ffmpeg -i in.mp4 -af loudnorm=I=-16:TP=-1.5:LRA=11 -c:v libx264 -pix_fmt yuv420p out.mp4` (video-h264).
3. In the look's context say "unmute": a video on the board starts muted-looking and the user must know to turn the sound on.
4. Name the procedure: `pb look ... --procedure audio-for-handoffs`.

## Traps

- A look with sound and no caption cards gets compared by volume, not by sound: normalise first.

## Evidence

H.264 MP4 with AAC audio, captions, -16 LUFS.

## Brief

Record sound from `claude_silent.monitor`, make an H.264 MP4 with caption cards at -16 LUFS, and write "unmute" in the look's context. Pass `--procedure audio-for-handoffs` to `pb look`.
