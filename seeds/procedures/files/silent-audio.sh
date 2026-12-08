#!/usr/bin/env bash
# Run a command with its sound sent to a silent PipeWire output instead of the user's speakers or headset.
# The output, "claude_silent", plays nowhere, but it can be recorded:
#   parecord -d claude_silent.monitor --file-format=wav out.wav
#   ffmpeg -f pulse -i claude_silent.monitor -t 20 out.wav
# Usage: silent-audio.sh <command> [args...]     e.g. silent-audio.sh xvfb-run -a godot --path . res://scenes/race.tscn
# Works for PulseAudio clients (Godot, SDL, browsers, paplay) through PipeWire's pulse layer. The user's default
# output is never changed, and nothing is saved to WirePlumber's per-app routing, so the same app still plays aloud
# when the user runs it.
set -euo pipefail
if ! pactl list short sinks | grep -q '[[:space:]]claude_silent[[:space:]]'; then
	pactl load-module module-null-sink sink_name=claude_silent sink_properties=device.description=Claude-silent-capture >/dev/null
fi
export PULSE_SINK=claude_silent
exec "$@"
