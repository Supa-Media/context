set -ux
mkdir -p /tmp/out
HERE=$PWD/ioscheck
ID=$(xcrun simctl list devices available -j | node -e 'const d=JSON.parse(require("fs").readFileSync(0)).devices;const all=Object.entries(d).filter(([k])=>k.includes("iOS")).sort().flatMap(([,v])=>v).filter(x=>/^iPhone 1[67]( Pro)?$/.test(x.name));console.log(all.at(-1).udid)')
xcrun simctl list devices available | grep -B3 "$ID"
xcrun simctl boot "$ID"; xcrun simctl bootstatus "$ID" -b > /dev/null
for i in $(seq 24); do sysctl -n vm.loadavg | awk '{exit !($2 < 5)}' && break; sleep 10; done
cd /tmp/out
collect() {
  cp ~/Library/Logs/DiagnosticReports/Context*.ips /tmp/out/ 2>/dev/null
  # The reason a crash gives for itself, and the app's own errors.
  for f in /tmp/out/Context*.ips; do [ -f "$f" ] && { echo "== $f"; node "$HERE/crash.js" "$f"; }; done
  grep -iE "error|exception|fatal|terminating" /tmp/out/app.log | head -60
}
trap collect EXIT
xcrun simctl spawn "$ID" log stream --level default --predicate 'process == "Context"' > /tmp/out/app.log 2>&1 &
dump() { maestro --device "$ID" hierarchy > "$1.json"; echo "== $1"; node "$HERE/labels.js" "$1.json"; }
said=0
pass() {
  xcrun simctl install "$ID" /tmp/Context.app
  for note in first second; do
    perl -e 'alarm shift; exec @ARGV' 420 maestro --device "$ID" test "$HERE/$note.yaml" || { said=1; xcrun simctl io "$ID" screenshot "$1-$note-stopped.png"; }
    xcrun simctl io "$ID" screenshot "$1-$note.png"
    dump "$1-$note"
  done
}
pass shipped
# The control: take the label off the native boxes round the web view. What is still labelled is the text box.
cd "$HERE/../apps/mobile"
sed -i '' '/^ *accessibilityLabel={accessibilityLabel}$/d; s/<View style={styles.wrap} accessibilityLabel={accessibilityLabel}>/<View style={styles.wrap}>/' features/console/files/LiveEditor.tsx
git diff --stat features/console/files/LiveEditor.tsx
npx expo export:embed --platform ios --dev false --reset-cache --entry-file node_modules/expo-router/entry.js --bundle-output /tmp/Context.app/main.jsbundle --assets-dest /tmp/Context.app
cd /tmp/out
pass textbox-only
exit $said
