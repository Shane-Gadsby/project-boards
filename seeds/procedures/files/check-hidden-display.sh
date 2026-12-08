#!/bin/bash
# Checks for the "hidden-display" procedure. Run them inside the display you will use:
#   xvfb-run -a -s "-screen 0 1600x1000x24" pb proc check hidden-display
#   check-hidden-display.sh tools | display | frame
# Exit 0 or 1, and one line saying why (with the fix on a failure).
case "${1:-}" in
tools)
	missing=""
	for t in xvfb-run xdotool import ffmpeg; do command -v "$t" >/dev/null 2>&1 || missing="$missing $t"; done
	if [ -n "$missing" ]; then
		echo "not installed:$missing (sudo apt install xvfb xdotool imagemagick ffmpeg)"
		exit 1
	fi
	echo "xvfb-run, xdotool, import and ffmpeg found"
	;;
display)
	if [ -n "${WAYLAND_DISPLAY:-}" ]; then
		echo "WAYLAND_DISPLAY=$WAYLAND_DISPLAY is set, so a GTK, Qt or Chrome app may open on the user's real desktop; run it as: env -u WAYLAND_DISPLAY ..."
		exit 1
	fi
	d="${DISPLAY:-}"
	if [ -z "$d" ]; then
		echo "DISPLAY is not set; run under: xvfb-run -a -s \"-screen 0 1600x1000x24\" <your script>"
		exit 1
	fi
	if [[ "$d" =~ ^:0(\.[0-9]+)?$ ]]; then
		echo "DISPLAY=$d is the user's desktop; run under: xvfb-run -a -s \"-screen 0 1600x1000x24\" <your script>"
		exit 1
	fi
	n="${d%%.*}"
	if pgrep -af "^Xvfb $n( |\$)" >/dev/null 2>&1 || ps -eo args= | grep -q "^Xvfb $n\b"; then
		echo "DISPLAY=$d is an Xvfb server; WAYLAND_DISPLAY is unset"
	else
		echo "DISPLAY=$d is not :0 but no Xvfb is serving it; if it is another real display, use xvfb-run -a instead"
		exit 1
	fi
	;;
frame)
	"$0" display >/dev/null || { echo "not on a hidden display, so no test frame was taken ($("$0" display))"; exit 1; }
	# An empty Xvfb screen is black whatever is drawn on its root, so open a small window to take a picture of. A black
	# result then means the capture path is broken, not that nothing was there. Only that window is stopped afterwards.
	win=""
	for app in xmessage xclock xterm; do
		command -v "$app" >/dev/null 2>&1 && { win=$app; break; }
	done
	[ -n "$win" ] || { echo "no xmessage, xclock or xterm to draw a test window with (sudo apt install x11-utils x11-apps)"; exit 1; }
	case "$win" in xmessage) "$win" -timeout 8 "test frame" >/dev/null 2>&1 & ;; *) "$win" >/dev/null 2>&1 & ;; esac
	pid=$!
	m=0
	for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
		sleep 0.25
		m=$(import -window root -colorspace gray -format '%[fx:maxima]' info: 2>/dev/null)
		[ -n "$m" ] && [ "$m" != 0 ] && break
	done
	kill "$pid" 2>/dev/null
	if [ -z "$m" ]; then
		echo "import could not read the display; is ImageMagick installed (sudo apt install imagemagick)?"
		exit 1
	fi
	if [ "$m" = 0 ]; then
		echo "the test frame is all black: frames are not reaching Xvfb (seen with NVIDIA, 2026-11-28); restart the app, never fall back to lavapipe"
		exit 1
	fi
	echo "brightest value $m of 1 in a test window"
	;;
*)
	echo "usage: check-hidden-display.sh tools|display|frame" >&2
	exit 2
	;;
esac
