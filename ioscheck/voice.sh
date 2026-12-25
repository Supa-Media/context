set -x
mkdir -p /tmp/out
tar -xf /tmp/Context.app.tar -C /tmp
HERE=$PWD/ioscheck
flow() { perl -e 'alarm shift; exec @ARGV' "$2" maestro --device "$ID" test -e LOOK="${3:-x}" "$HERE/$1.yaml"; }
collect() { kill $(jobs -p) 2>/dev/null; cp ~/Library/Logs/DiagnosticReports/Context*.ips /tmp/out/ 2>/dev/null; cp -R ~/.maestro/tests /tmp/out/debug 2>/dev/null; cat /tmp/out/store.log; }
trap collect EXIT
# A runner may have no microphone at all; a phone always has one. A silent stand-in is one the simulator can open.
system_profiler SPAudioDataType | tee /tmp/out/audio.txt
if ! grep -q "Input Channels" /tmp/out/audio.txt; then brew install --cask blackhole-2ch; sudo killall coreaudiod; sleep 3; system_profiler SPAudioDataType | tee -a /tmp/out/audio.txt; fi
node ioscheck/store.mjs & sleep 1
ID=$(xcrun simctl list devices available -j | node -e 'const d=JSON.parse(require("fs").readFileSync(0)).devices;const all=Object.entries(d).filter(([k])=>k.includes("iOS")).sort().flatMap(([,v])=>v).filter(x=>/^iPhone 1[67]( Pro)?$/.test(x.name));console.log(all.at(-1).udid)')
xcrun simctl boot "$ID"; xcrun simctl bootstatus "$ID" -b > /dev/null
xcrun simctl install "$ID" /tmp/Context.app
cd /tmp/out
for i in $(seq 24); do sysctl -n vm.loadavg | awk '{exit !($2 < 5)}' && break; sleep 10; done; sysctl -n vm.loadavg
said=0
try() { echo "== $1 ${2:-}" >> store.log; curl -s -X POST http://127.0.0.1:4777/account/reset; flow "$1" 420 "${2:-}"; r=$?; [ $r = 0 ] || { said=$r; xcrun simctl io "$ID" screenshot "$1-${2:-}-stopped.png"; }; }
try voice-first
try voice-kept
try voice-press
try voice-reply light
xcrun simctl ui "$ID" appearance dark
try voice-reply dark
xcrun simctl ui "$ID" appearance light; xcrun simctl ui "$ID" content_size accessibility-large
try voice-reply large
xcrun simctl ui "$ID" content_size large
try voice-denied
exit $said
