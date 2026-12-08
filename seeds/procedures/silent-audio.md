---
id: silent-audio
title: Keep every sound Claude makes off the user's speakers
tags: audio, sound, pulse, pipewire
triggers: sound, audio, music, beep, play, speaker, headset, volume, mute, record the sound, wav, godot audio, browser audio, video with sound
source: ~/.claude/notes/gui-screenshots.md (Sound section); /mnt/109313D2109313D2/applications/silent-audio/silent-audio.sh
files: silent-audio.sh, check-silent-audio.sh
verified: 2026-12-08 t61-procs ok
---
## Use when

Always, for anything that might make a sound: a hidden window still plays its sound out loud. Everything Claude launches plays to `claude_silent`, a PipeWire null sink: nobody hears it, but it can be recorded.

## Don't use when

The user asked to hear it. Then say so in a hand-off and let them play it; never change their output.

## Prerequisites

The sink is defined in `~/.config/pipewire/pipewire.conf.d/90-claude-silent.conf`, so it survives reboots. Its priority is lowest, so it never becomes the default output.

## Steps

1. `~/.claude/settings.json` sets `PULSE_SINK=claude_silent`, so every new Claude Code shell and sub-agent inherits it. A session or worker started before that has no such variable: check `echo $PULSE_SINK`, and pass it explicitly in worker prompts and scripts.
2. If the sink is missing (`pactl list short sinks`), recreate it: `pactl load-module module-null-sink sink_name=claude_silent`.
3. Scripts that may run outside a Claude shell (project `tools/*.sh`): prefix the launch with `/mnt/109313D2109313D2/applications/silent-audio/silent-audio.sh`. It creates the sink if it is missing, then runs the command with `PULSE_SINK` set. A copy is attached: `pb proc silent-audio --files <dir>`.
4. To record: `parecord -d claude_silent.monitor out.wav`, or `ffmpeg -f pulse -i claude_silent.monitor`. Godot's `--write-movie` puts the game's audio in the movie without any device; `--audio-driver Dummy` gives no sound at all.
5. Rescue a stream that is already playing out loud: `pactl move-sink-input <id> claude_silent`. Never move the user's own streams (Spotify, their Chrome), and never change the default sink.

## Required flags

- `PULSE_SINK=claude_silent` on every launch, and in every sub-agent prompt.
- Browsers: `--mute-audio` unless the sound is being recorded (browser-headless).

## Forbidden flags

- Never `pactl set-default-sink`, and never move a stream you did not start.

## Checks

### claude_silent sink exists

```sh
bash "$PB_PROC_FILES/check-silent-audio.sh" sink
```
Fix: pactl load-module module-null-sink sink_name=claude_silent

### PULSE_SINK is set in this shell

```sh
bash "$PB_PROC_FILES/check-silent-audio.sh" env
```
Fix: pass PULSE_SINK=claude_silent explicitly, or wrap the launch in silent-audio.sh; this shell started before settings.json set it.

### no stray WirePlumber target

```sh
bash "$PB_PROC_FILES/check-silent-audio.sh" wireplumber
```
Fix: remove the "target" field from ~/.local/state/wireplumber/stream-properties and run systemctl --user restart wireplumber (see Traps).

## Traps

- A move is saved by WirePlumber per application name (`~/.local/state/wireplumber/stream-properties`, a `"target":"claude_silent"` entry), so the user's own runs of that app would go silent too. Setting `PULSE_SINK` at launch saves nothing, so prefer it.
- The rescue: editing that file is not enough, because WirePlumber 0.5 keeps the target in memory and writes it back. Remove the `"target"` field, then `systemctl --user restart wireplumber` (a second's drop in the user's music).
- Then prove it: play a silent file under that app name without `PULSE_SINK` (`env -u PULSE_SINK paplay --property="application.name=<app>" --property=media.name=probe zeros.wav`) and check that the probe stream, matched by its `media.name`, lands on the user's output. A real run of the same app may be live, so never match by app name alone.
- A harness started from another tool (a cron job, a systemd unit) does not inherit `PULSE_SINK`.

## Cleanup

Nothing to remove: the sink stays. Delete your recorded wav files when the look is answered.

## Evidence

A wav recorded from `claude_silent.monitor`, or a video with sound (audio-for-handoffs).

## Brief

- Everything you launch must play to the silent sink: `PULSE_SINK=claude_silent` on the command (pass it explicitly to workers and scripts; or prefix with `/mnt/109313D2109313D2/applications/silent-audio/silent-audio.sh`). Browsers also get `--mute-audio` unless recording.
- Record from `claude_silent.monitor`. Never change the default sink, never move the user's own streams.
- A stream that escaped: `pactl move-sink-input <id> claude_silent`, then follow the WirePlumber rescue in `pb proc silent-audio` (it saves a per-app target that silences the user's own runs).
