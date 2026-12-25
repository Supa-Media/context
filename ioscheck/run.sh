set -x
mkdir -p /tmp/out /tmp/media
tar -xf /tmp/Context.app.tar -C /tmp
node ioscheck/media.mjs /tmp/media; ls -l /tmp/media
node ioscheck/store.mjs & sleep 1
xcrun simctl list devices available | grep iPhone | head -8
ID=$(xcrun simctl list devices available -j | node -e 'const d=JSON.parse(require("fs").readFileSync(0)).devices;const all=Object.entries(d).filter(([k])=>k.includes("iOS")).sort().flatMap(([,v])=>v).filter(x=>/^iPhone 1[67]( Pro)?$/.test(x.name));console.log(all.at(-1).udid)')
xcrun simctl boot "$ID"; xcrun simctl bootstatus "$ID" -b > /dev/null
xcrun simctl addmedia "$ID" /tmp/media/photo.jpg; sleep 2
xcrun simctl addmedia "$ID" /tmp/media/screenshot.png; sleep 2
xcrun simctl addmedia "$ID" /tmp/media/big.jpg
xcrun simctl install "$ID" /tmp/Context.app
xcrun simctl launch "$ID" com.apple.DocumentsApp; sleep 8
find ~/Library/Developer/CoreSimulator/Devices/$ID/data/Containers/Shared/AppGroup -maxdepth 2 -name "File Provider Storage" | while read -r d; do echo "$d"; cp /tmp/media/tide-table.pdf "$d/"; done
xcrun simctl terminate "$ID" com.apple.DocumentsApp
cd /tmp/out
xcrun simctl spawn "$ID" log stream --level default --predicate 'process == "Context"' > app.log 2>&1 &
xcrun simctl launch "$ID" lc.context.mobile; sleep 12; xcrun simctl io "$ID" screenshot 00-first.png; xcrun simctl openurl "$ID" "context://e2e-fixture?screen=mail-that-is-not-there"; sleep 8; xcrun simctl io "$ID" screenshot 00-other.png; ls ~/Library/Logs/DiagnosticReports > crashes-before.txt
maestro --device "$ID" test "$OLDPWD/ioscheck/look.yaml"; said=$?
sleep 15; cp ~/Library/Logs/DiagnosticReports/Context*.ips . 2>/dev/null; cp -R ~/.maestro/tests debug 2>/dev/null
maestro --device "$ID" hierarchy > hierarchy.json 2>/dev/null
xcrun simctl io "$ID" screenshot last.png
cat store.log
exit $said
