# Lock screen and widget

All five steps passed. Nothing is parked. Work resumed from b94617311 in Codex Cloud and stayed local. I implemented, tested and reviewed the changes sequentially without delegation.

The recording card keeps only the newest waiting update and respects dismissal. Older builds keep their existing bridge. Pause and End consume the live meeting’s one-use key before acting. Resume still opens the app.

The widget shows upcoming meetings in four sizes with privacy-sensitive titles where shown. It clears the day on sign-out and stops claiming knowledge at local midnight. After 24 distinct starts on a longer day it shows Context until refreshed.

## Review and proof

A slow start followed by reconciliation and a different meeting could leave two cards. I reproduced that sequence and verified that only the second card remains after the fix. All five proof groups passed again, along with the app typecheck and architecture guard.

Node 24 exposed browser locks and 28 controller tests failed. The unchanged suite passed on Node 22.24.0 with pnpm 9.15.4. A Jest worker shutdown warning did not recur with open-handle detection.

## Still to check on iPhone

No iPhone inspection or native build was performed. Check the lock screen and Dynamic Island during rapid changes, dismissal, relaunch and delayed taps. Check the older app fallback and Live Activities disabled. Confirm title redaction, button destinations, fit at all four sizes, midnight rollover and sign-out on device.
