#!/usr/bin/env bash
# Run a command as on a person's Linux desktop: a screen, an unlocked keyring to
# seal kept audio with, and an output that is playing a tone to record.
#
#   bash verify/linux-desk.sh node verify/src/run.mjs --app … --sound
set -euo pipefail
if [ "${1:-}" != --inside ]; then exec xvfb-run -a dbus-run-session bash "$0" --inside "$@"; fi
shift
XDG_DATA_HOME="$(mktemp -d)"
export XDG_DATA_HOME
printf 'verify\n' | gnome-keyring-daemon --unlock --components=secrets > /dev/null
pulseaudio --check 2> /dev/null || pulseaudio --start --exit-idle-time=-1
if ! pactl list short sinks | grep -q verify; then
  pactl load-module module-null-sink sink_name=verify > /dev/null
  pactl load-module module-sine sink=verify frequency=440 > /dev/null
fi
pactl set-default-sink verify
pactl set-default-source verify.monitor
"$@"
