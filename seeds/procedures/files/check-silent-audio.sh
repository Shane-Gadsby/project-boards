#!/bin/bash
# Checks for the "silent-audio" procedure. One check per call, so `pb proc check` can print PASS/FAIL for each:
#   check-silent-audio.sh sink | env | wireplumber
# Exit 0 or 1, and one line saying why (with the fix on a failure).
case "${1:-}" in
sink)
	if pactl list short sinks 2>/dev/null | grep -q '[[:space:]]claude_silent[[:space:]]'; then
		echo "listed by pactl list short sinks"
	else
		echo "no claude_silent sink; recreate it with: pactl load-module module-null-sink sink_name=claude_silent"
		exit 1
	fi
	;;
env)
	if [ "${PULSE_SINK:-}" = claude_silent ]; then
		echo "PULSE_SINK=claude_silent"
	else
		echo "PULSE_SINK is '${PULSE_SINK:-}' here, not claude_silent; this shell started before settings.json set it. Pass PULSE_SINK=claude_silent to every launch and every sub-agent prompt, or wrap the launch in silent-audio.sh"
		exit 1
	fi
	;;
wireplumber)
	f="$HOME/.local/state/wireplumber/stream-properties"
	if [ -f "$f" ] && grep -q '"target":"claude_silent"' "$f"; then
		echo "$f remembers an app moved to claude_silent, so the user's own runs of that app are silent too; remove the \"target\" field and run systemctl --user restart wireplumber (the rescue steps in this procedure's Traps)"
		exit 1
	fi
	echo "WirePlumber remembers no app moved to claude_silent"
	;;
*)
	echo "usage: check-silent-audio.sh sink|env|wireplumber" >&2
	exit 2
	;;
esac
