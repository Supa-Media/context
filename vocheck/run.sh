set -eux
mkdir -p /tmp/out
HERE=$PWD/vocheck
cd /tmp/vofocus
export SIM_NAME="${SIM_NAME:-iPhone 18 Pro}"
ID=$(bash -c '. scripts/lib.sh && sim_udid')
if [ -z "$ID" ]; then
  xcrun simctl list devices available
  SIM_NAME=$(xcrun simctl list devices available | awk '/^-- iOS 27/{f=1;next}/^-- /{f=0}f&&/iPhone/{sub(/^ +/,"");sub(/ \(.*/,"");print;exit}')
  export SIM_NAME
  ID=$(bash -c '. scripts/lib.sh && sim_udid')
fi
VOFOCUS_BRAND=0 scripts/runner.sh > /tmp/out/runner.out 2>&1 &
RUNNER=$!
TOKEN_FILE=$PWD/build/runner-8740.token
up=0
for i in $(seq 180); do
  [ -f "$TOKEN_FILE" ] && curl -sf -m 5 -H "Authorization: Bearer $(cat "$TOKEN_FILE")" localhost:8740/status && { up=1; break; }
  kill -0 $RUNNER || break
  sleep 5
done
[ $up = 1 ] || { cat /tmp/out/runner.out; exit 1; }
xcrun simctl list runtimes | grep iOS
xcrun simctl install "$ID" /tmp/Context.app
# Lets `openurl` open the app's links without the "Open in Context?" prompt, which nobody can answer here.
xcrun simctl spawn "$ID" defaults write com.apple.launchservices.schemeapproval "com.apple.CoreSimulator.CoreSimulatorBridge-->context" -string lc.context.mobile
node "$HERE/drive.js" "$ID" "$TOKEN_FILE"
curl -s -m 30 -X POST -H "Authorization: Bearer $(cat "$TOKEN_FILE")" localhost:8740/shutdown || true
cp build/runner.log /tmp/out/ || true
