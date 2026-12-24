#!/bin/bash
# Record real sound on a real Mac with nobody at it, for CI only.
#
#     mac/check-devices.sh "<path to Context recording test.app>"
#
# It installs a loopback sound card, gives the test app its permissions by
# writing them into this machine's own privacy database, plays a tone, and fails
# unless both the microphone and the system-audio side heard that tone. Never
# run it on a Mac somebody uses.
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

allow() { # service, database
  sudo sqlite3 "$2" "INSERT OR REPLACE INTO access
    (service, client, client_type, auth_value, auth_reason, auth_version, indirect_object_identifier, flags, last_modified)
    VALUES ('$1', '$id', 0, 2, 4, 1, 'UNUSED', 0, CAST(strftime('%s','now') AS INTEGER));"
}
user_db="$HOME/Library/Application Support/com.apple.TCC/TCC.db"
system_db="/Library/Application Support/com.apple.TCC/TCC.db"
allow_all() {
  allow kTCCServiceMicrophone "$user_db"
  allow kTCCServiceAudioCapture "$user_db"
  allow kTCCServiceScreenCapture "$system_db"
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
afplay "$work/tone.wav" &
player=$!
trap 'kill $player 2>/dev/null || true' EXIT
sleep 1

try() { # name, options
  local name=$1
  shift
  echo "::group::$name"
  # Opened as an app, so macOS holds it to its own permissions and not to the
  # terminal's.
  open -W -n --stdout "$work/$name.txt" --stderr "$work/$name.err" "$app" --args --seconds 8 "$@" || true
  cat "$work/$name.txt" "$work/$name.err"
  echo "::endgroup::"
}

failed=0
allow_all
try tap --expect-hz 1000
grep -q "computer's own sound: HEARD" "$work/tap.txt" && grep -q "Your microphone: HEARD" "$work/tap.txt" || failed=1
try screen-capture --expect-hz 1000 --screen-capture
grep -q "computer's own sound: HEARD" "$work/screen-capture.txt" || failed=1
exit $failed
