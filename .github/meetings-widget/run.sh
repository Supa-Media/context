#!/usr/bin/env bash
set -euo pipefail
here="$PWD/.github/meetings-widget"
widgets="$PWD/apps/mobile/targets/context-widgets"
work=$(mktemp -d "$RUNNER_TEMP/meeting-fixture.XXXXXX")
out="$RUNNER_TEMP/widget-evidence"
mkdir -p "$out"
python3 "$here/project.py" "$widgets" "$work"
# Independently check the original widget, including its ActivityConfiguration.
xcrun --sdk iphonesimulator swiftc -typecheck -application-extension \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" \
  -target "$(uname -m)-apple-ios17.0-simulator" \
  "$widgets/MeetingActivityAttributes.swift" "$widgets/ContextMeetingLiveActivity.swift"
xcrun simctl list devices available --json > "$work/devices.json"
device=$(python3 "$here/evidence.py" device "$work/devices.json")
{
  git rev-parse HEAD
  xcodebuild -version
  shasum -a 256 "$widgets/MeetingActivityAttributes.swift" "$widgets/ContextMeetingLiveActivity.swift"
  xcrun simctl list devices available | grep -F "$device"
} > "$out/provenance.txt"
cd "$work"
xcrun simctl boot "$device" || xcrun simctl list devices | grep -F "$device" | grep -F '(Booted)'
xcrun simctl bootstatus "$device" -b
xcodebuild test -project Evidence.xcodeproj -scheme Evidence -configuration Debug \
  -destination "platform=iOS Simulator,id=$device" -derivedDataPath "$work/Derived" \
  -parallel-testing-enabled NO -resultBundlePath "$work/Result.xcresult"
xcrun xcresulttool export attachments --path "$work/Result.xcresult" --output-path "$work/attachments"
python3 "$here/evidence.py" export "$work/attachments" "$out"
cp "$here/README.md" "$out/"
# Make only the six synthetic fixture screenshots readable by log-only QA clients.
python3 - "$out" <<'PY'
import base64, pathlib, sys
for mode in ('light', 'dark', 'island'):
    for phase in ('recording', 'paused'):
        name = f'fixture-{mode}-{phase}.png'
        encoded = base64.b64encode((pathlib.Path(sys.argv[1])/name).read_bytes()).decode()
        for n in range(0, len(encoded), 1024):
            print('FixturePNG', name, n, encoded[n:n+1024])
PY
