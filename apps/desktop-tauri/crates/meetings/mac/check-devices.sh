#!/bin/bash
# Record real sound on a real Mac with nobody at it, for CI only.
#
#     mac/check-devices.sh "<path to Context recording test.app>"
#
# It installs a loopback sound card, gives the test app its permissions by
# writing them into this machine's own privacy database, plays a tone, and fails
# unless each side heard what it should. Never run it on a Mac somebody uses.
set -euo pipefail

[ "${GITHUB_ACTIONS:-}" = true ] || { echo "CI only: this rewrites the Mac's privacy database"; exit 1; }
app=$1
id=lc.context.recording-test

sw_vers
csrutil status || true

brew install --quiet blackhole-2ch switchaudio-osx
sudo killall coreaudiod || true
for _ in $(seq 20); do
  SwitchAudioSource -a | grep -q "BlackHole 2ch" && break
  sleep 1
done
SwitchAudioSource -a
SwitchAudioSource -t output -s "BlackHole 2ch"
SwitchAudioSource -t input -s "BlackHole 2ch"
osascript -e 'set volume output volume 100' || true

set_permission() { # service, database, 2 to allow or 0 to refuse
  sudo sqlite3 "$2" "INSERT OR REPLACE INTO access
    (service, client, client_type, auth_value, auth_reason, auth_version, indirect_object_identifier, flags, last_modified)
    VALUES ('$1', '$id', 0, $3, 4, 1, 'UNUSED', 0, CAST(strftime('%s','now') AS INTEGER));"
}
user_db="$HOME/Library/Application Support/com.apple.TCC/TCC.db"
system_db="/Library/Application Support/com.apple.TCC/TCC.db"
permissions() { # microphone, system audio, screen
  set_permission kTCCServiceMicrophone "$user_db" "$1"
  set_permission kTCCServiceAudioCapture "$user_db" "$2"
  set_permission kTCCServiceScreenCapture "$system_db" "$3"
  sudo killall tccd || true
  sleep 1
}

work=$(mktemp -d)
python3 - "$work/tone.wav" <<'P'
import math, struct, sys, wave
out = wave.open(sys.argv[1], "wb")
out.setnchannels(2)
out.setsampwidth(2)
out.setframerate(48000)
for start in range(0, 48000 * 60, 4800):
    values = (int(9000 * math.sin(math.tau * 1000 * n / 48000)) for n in range(start, start + 4800))
    out.writeframes(b"".join(struct.pack("<hh", v, v) for v in values))
P
# Again and again, so the tone outlasts every case below.
(while true; do afplay "$work/tone.wav"; done) &
player=$!
trap 'kill $player 2>/dev/null || true; killall afplay 2>/dev/null || true' EXIT
sleep 1

try() { # name, seconds, options
  local name=$1 seconds=$2
  shift 2
  echo "== $name"
  # Opened as an app, so macOS holds it to its own permissions and not to the
  # terminal's.
  open -W -n --stdout "$work/$name.txt" --stderr "$work/$name.err" "$app" \
    --args --seconds "$seconds" --expect-hz 1000 "$@" || true
  cat "$work/$name.txt" "$work/$name.err"
}

failed=0
expect() { # name, text
  if grep -q "$2" "$work/$1.txt"; then
    echo "ok: $1: $2"
  else
    echo "::error::$1: expected \"$2\""
    failed=1
  fi
}

# The loopback card plays into the microphone, so both sides hear the tone.
permissions 2 2 2
try both 8
expect both "Your microphone: HEARD"
expect both "own sound: HEARD"

# Now nothing reaches the microphone, so what the other side hears can only
# have come from the speakers.
SwitchAudioSource -t output -s "Null Audio Device"
for route in tap screen-capture; do
  if [ $route = tap ]; then try tap 8; else try screen-capture 8 --screen-capture; fi
  expect $route "Your microphone: NOT HEARD"
  expect $route "own sound: HEARD"
done
SwitchAudioSource -t output -s "BlackHole 2ch"

# Another input is picked in the middle, and then the first one again.
(
  sleep 4
  SwitchAudioSource -t input -s "Apple Virtual Sound Device"
  sleep 3
  SwitchAudioSource -t input -s "BlackHole 2ch"
) &
try input-changed 12
expect input-changed "Your microphone: HEARD"
expect input-changed "own sound: HEARD"

# macOS says nothing when system audio is refused. The recorder has to notice.
permissions 2 0 0
try refused 38
expect refused "Your microphone: HEARD"
expect refused "event: SystemSilent"

# Screen Recording allowed, system audio refused: the recorder changes route.
permissions 2 0 2
SwitchAudioSource -t output -s "Null Audio Device"
try tap-refused 10
expect tap-refused "own sound: NOT HEARD"
try other-route 30
expect other-route "Your microphone: NOT HEARD"
expect other-route "own sound: HEARD"
SwitchAudioSource -t output -s "BlackHole 2ch"

permissions 0 2 2
try no-microphone 3
expect no-microphone "The microphone was not allowed"
exit $failed
