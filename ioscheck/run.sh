set -x
mkdir -p /tmp/out /tmp/media
tar -xf /tmp/Context.app.tar -C /tmp
node ioscheck/media.mjs /tmp/media; ls -l /tmp/media
HERE=$PWD/ioscheck
flow() { perl -e 'alarm shift; exec @ARGV' "$2" maestro --device "$ID" test "$HERE/$1.yaml"; }
collect() { kill $(jobs -p) 2>/dev/null; cp ~/Library/Logs/DiagnosticReports/Context*.ips /tmp/out/ 2>/dev/null; rm -rf /tmp/out/debug; cp -R ~/.maestro/tests /tmp/out/debug 2>/dev/null; cat /tmp/out/store.log; }
trap collect EXIT
node ioscheck/store.mjs & sleep 1
# The same small photo sent by the Mac itself every 5 s: if this is slow too, the machine is, not the app.
( while sleep 5; do echo "$(date -u +%T) load $(sysctl -n vm.loadavg) curl $(curl -s -m 100 -o /dev/null -w '%{time_total}' --data-binary @/tmp/media/photo.jpg http://127.0.0.1:4777/ping)"; done > /tmp/out/control.log 2>/dev/null ) &
xcrun simctl list devices available | grep iPhone | head -8
ID=$(xcrun simctl list devices available -j | node -e 'const d=JSON.parse(require("fs").readFileSync(0)).devices;const all=Object.entries(d).filter(([k])=>k.includes("iOS")).sort().flatMap(([,v])=>v).filter(x=>/^iPhone 1[67]( Pro)?$/.test(x.name));console.log(all.at(-1).udid)')
xcrun simctl boot "$ID"; xcrun simctl bootstatus "$ID" -b > /dev/null
xcrun simctl addmedia "$ID" /tmp/media/photo.jpg; sleep 2
xcrun simctl addmedia "$ID" /tmp/media/screenshot.png; sleep 2
xcrun simctl addmedia "$ID" /tmp/media/big.jpg
xcrun simctl install "$ID" /tmp/Context.app
xcrun simctl launch "$ID" com.apple.DocumentsApp; sleep 8
find ~/Library/Developer/CoreSimulator/Devices/$ID/data/Containers/Shared/AppGroup -maxdepth 2 -name "File Provider Storage" | while read -r d; do echo "$d"; cp /tmp/media/*.pdf "$d/"; done
xcrun simctl terminate "$ID" com.apple.DocumentsApp
cd /tmp/out
# A phone just started indexes its photos and starves everything else: wait for that, 4 minutes at most.
for i in $(seq 24); do sysctl -n vm.loadavg | awk '{exit !($2 < 5)}' && break; sleep 10; done; sysctl -n vm.loadavg
xcrun simctl spawn "$ID" log stream --level default --predicate 'process == "Context" AND (subsystem == "com.apple.CFNetwork" OR subsystem == "com.facebook.react.log")' > app.log 2>&1 &
flow look 420; said=$?
xcrun simctl io "$ID" screenshot last.png
for flow in new reply states; do echo "== $flow" >> store.log; flow $flow 540; r=$?; [ $r = 0 ] || { said=$r; perl -e 'alarm shift; exec @ARGV' 60 maestro --device "$ID" hierarchy > "hierarchy-$flow.json" 2>/dev/null; xcrun simctl io "$ID" screenshot "$flow-stopped.png"; }; done
exit $said
