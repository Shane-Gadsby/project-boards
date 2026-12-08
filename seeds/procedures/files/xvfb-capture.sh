#!/bin/bash
# Screenshots and videos of any GUI app on a hidden X display, never on the desktop someone is using.
# Generalised from Umber's scripts/capture.sh (the same black-frame restart); from the "hidden-display" procedure on the
# Project Boards server (pb proc hidden-display --files <dir>).
#
#   APP_WINDOW='My App$' xvfb-capture.sh <steps.sh> -- <app command and args...>
#
# Starts Xvfb (1600x1000, or SIZE=WxH), runs the app on it, waits for its window (APP_WINDOW is an xdotool --name regex;
# without it, any window that opens), places it at 0,0 at SIZE, waits for a first frame that is not black (restarting the
# app once if it stays black), waits SETTLE seconds (default 2; 0 to catch what happens as it opens), then sources
# <steps.sh> with these helpers:
#   move X Y        pointer to window coordinates (the window sits at 0,0)
#   click X Y       move there and click (left button)
#   drag X1 Y1 X2 Y2 [steps]
#   key KEYS        xdotool key syntax, e.g. key ctrl+o (focuses the window first: no window manager runs here)
#   typetext TEXT   type text into the window
#   pause SECONDS
#   shot NAME       PNG of the whole screen -> $OUT/NAME.png (warns when it is all black)
#   record NAME     start an H.264 MP4 of the screen -> $OUT/NAME.mp4
#   stop_record     finish it (SIGINT, which lets ffmpeg close the file)
# Output goes to $OUT (default ./captures); the app's log is $OUT/app.log. Config and state go to fresh folders so the
# app never touches the real ones: XDG_CONFIG_HOME / XDG_DATA_HOME / XDG_STATE_HOME / XDG_CACHE_HOME under $APP_STATE
# (set ISOLATE_XDG=0 to leave them alone, and point the app's own config variable at $APP_STATE yourself).
# Sound goes to the silent sink (PULSE_SINK=claude_silent) unless PULSE_SINK is already set.
# Only the processes this script started are stopped, on any exit.
set -euo pipefail

SIZE=${SIZE:-1600x1000}
if [ -z "${HIDDEN_CAPTURE:-}" ]; then
    export HIDDEN_CAPTURE=1 SIZE
    exec xvfb-run -a -s "-screen 0 ${SIZE}x24" "$0" "$@"
fi
unset WAYLAND_DISPLAY   # an app must never reach the real desktop's Wayland session

STEPS=$(realpath "$1"); shift
[ "${1:-}" = "--" ] && shift
[ $# -gt 0 ] || { echo "usage: xvfb-capture.sh <steps.sh> -- <app command...>" >&2; exit 2; }
OUT=$(realpath -m "${OUT:-./captures}")
mkdir -p "$OUT"

MADE_STATE=""
[ -n "${APP_STATE:-}" ] || { APP_STATE=$(mktemp -d); MADE_STATE=1; }
export APP_STATE
if [ "${ISOLATE_XDG:-1}" = 1 ]; then
    export XDG_CONFIG_HOME="$APP_STATE/config" XDG_DATA_HOME="$APP_STATE/data" XDG_STATE_HOME="$APP_STATE/state" XDG_CACHE_HOME="$APP_STATE/cache"
fi
if [ -z "${PULSE_SINK:-}" ]; then
    pactl list short sinks | grep -q '[[:space:]]claude_silent[[:space:]]' || pactl load-module module-null-sink sink_name=claude_silent >/dev/null
    export PULSE_SINK=claude_silent
fi

# Whether the screen is all black, as it is before the first frame lands, and as it stays when
# the card's frames never reach Xvfb (seen with NVIDIA now and then: it then works again later).
black() { [ "$(import -window root -colorspace gray -format '%[fx:maxima]' info: 2>/dev/null)" = 0 ]; }

APP=""
REC=""
cleanup() {
    [ -n "$REC" ] && kill -INT "$REC" 2>/dev/null && wait "$REC" 2>/dev/null || true
    [ -n "$APP" ] && kill "$APP" 2>/dev/null || true
    [ -z "$MADE_STATE" ] || rm -rf "$APP_STATE"
}
trap cleanup EXIT

# Start the app, wait for its window and its first drawn frame. Twice at most: a window that stays
# black is restarted once, and a second black one stops here rather than saving black shots.
for attempt in 1 2; do
    "$@" > "$OUT/app.log" 2>&1 &
    APP=$!
    WIN=""
    for _ in $(seq 1 ${WINDOW_WAIT:-80}); do
        if [ -n "${APP_WINDOW:-}" ]; then WIN=$(xdotool search --name "$APP_WINDOW" 2>/dev/null | head -1 || true)
        else WIN=$(xdotool search --onlyvisible --name '.' 2>/dev/null | head -1 || true); fi
        [ -n "$WIN" ] && break
        sleep 0.25
    done
    [ -n "$WIN" ] || { echo "the app's window never appeared; see $OUT/app.log" >&2; exit 1; }
    xdotool windowmove "$WIN" 0 0
    xdotool windowsize "$WIN" "${SIZE%x*}" "${SIZE#*x}"
    for _ in $(seq 1 ${FIRST_FRAME_WAIT:-40}); do black || break; sleep 0.25; done
    black || break
    kill "$APP" 2>/dev/null; wait "$APP" 2>/dev/null || true; APP=""
    [ "$attempt" = 2 ] && { echo "the window stayed black on $DISPLAY (frames not reaching Xvfb); see $OUT/app.log" >&2; exit 1; }
    echo "the window stayed black; starting the app again" >&2
    sleep 1
done
sleep "${SETTLE:-2}"

move() { xdotool mousemove "$1" "$2"; sleep 0.15; }
click() { move "$1" "$2"; xdotool mousedown 1; sleep 0.05; xdotool mouseup 1; sleep 0.4; }
drag() {
    local n=${5:-20}
    move "$1" "$2"; xdotool mousedown 1
    for i in $(seq 1 "$n"); do
        xdotool mousemove $(( $1 + ($3 - $1) * i / n )) $(( $2 + ($4 - $2) * i / n )); sleep 0.02
    done
    xdotool mouseup 1; sleep 0.3
}
# No window manager runs under Xvfb, so give the window keyboard focus first.
key() { xdotool windowfocus --sync "$WIN" 2>/dev/null || true; xdotool key "$@"; sleep 0.3; }
typetext() { xdotool windowfocus --sync "$WIN" 2>/dev/null || true; xdotool type --delay 40 -- "$1"; sleep 0.3; }
pause() { sleep "$1"; }
shot() {
    import -window root "$OUT/$1.png"
    if black; then echo "warning: $1 is all black" >&2; fi
    echo "$OUT/$1.png"
}
record() {
    ffmpeg -loglevel error -y -f x11grab -framerate "${FPS:-30}" -video_size "$SIZE" -i "$DISPLAY" -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$OUT/$1.mp4" &
    REC=$!
    sleep 0.5
}
stop_record() { [ -z "$REC" ] || { kill -INT "$REC" 2>/dev/null; wait "$REC" 2>/dev/null || true; REC=""; }; }

# shellcheck source=/dev/null
source "$STEPS"
stop_record
