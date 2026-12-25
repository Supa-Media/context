#!/usr/bin/env bash
# Let a cloud Mac record: a loopback sound card, a tone playing through it into
# the microphone, and the app's permissions written into this machine's own
# privacy database. The tone goes on after this ends. Never run it on a Mac
# somebody uses.
#
#   bash verify/mac-desk.sh "/Applications/Context.app"
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "CI only: this rewrites the Mac's privacy database"; exit 1; }
id="$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$1/Contents/Info.plist")"

brew install --quiet blackhole-2ch switchaudio-osx
sudo killall coreaudiod || true
for _ in $(seq 20); do
  SwitchAudioSource -a | grep -q "BlackHole 2ch" && break
  sleep 1
done
SwitchAudioSource -t output -s "BlackHole 2ch"
SwitchAudioSource -t input -s "BlackHole 2ch"
osascript -e 'set volume output volume 100' || true

allow() { # service, database
  sudo sqlite3 "$2" "INSERT OR REPLACE INTO access
    (service, client, client_type, auth_value, auth_reason, auth_version, indirect_object_identifier, flags, last_modified)
    VALUES ('$1', '$id', 0, 2, 4, 1, 'UNUSED', 0, CAST(strftime('%s','now') AS INTEGER));"
}
allow kTCCServiceMicrophone "$HOME/Library/Application Support/com.apple.TCC/TCC.db"
allow kTCCServiceAudioCapture "$HOME/Library/Application Support/com.apple.TCC/TCC.db"
allow kTCCServiceScreenCapture "/Library/Application Support/com.apple.TCC/TCC.db"
sudo killall tccd || true

tone="$(mktemp -d)/tone.wav"
python3 - "$tone" <<'P'
import math, struct, sys, wave
out = wave.open(sys.argv[1], "wb")
out.setnchannels(2)
out.setsampwidth(2)
out.setframerate(48000)
second = [int(9000 * math.sin(math.tau * 1000 * n / 48000)) for n in range(48000)]
out.writeframes(b"".join(struct.pack("<hh", v, v) for v in second) * 600)
P
nohup afplay "$tone" > /dev/null 2>&1 &
sleep 1
