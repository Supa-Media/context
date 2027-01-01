# Signals

Apps can declare signals about notes and listen by current or former name.
The object saves note IDs with the write and delivers from its alarm in
batches of 50. Failed listeners retry separately. No bundled app uses this
yet. The offer list is unchanged. No Signals step is parked.

## What review changed

- Privacy. A sender could put words in the key. We keep a fingerprint
  instead, escaping unusual characters before hashing. Logs use known error
  names and fall back to Error.
- Delivery. Switch-off now uses the original send time to clear work from
  that millisecond, including retries due later. Each delivery remembers
  the name the listener knows in case the sender disappears before restart.
- Startup. Sending during startup could start the object again. The alarm
  request now waits until startup finishes.
- Alarm. A callback could hang the object. After 300 ms the alarm moves on
  and schedules a retry. Late success cancels that retry before it is due.
  A crash or an attempt already underway can still cause repeats. Listeners
  must recognize the signal ID. A callback that never settles can block
  that app's own sends until restart.

## Checks and limits

The SDK, gateway, app removal, scan and architecture checks passed.
A separate run delivered 1,001 signals to three listeners and cleared
them in 21 batches. The 12 extra tests include a save with its own key so
an earlier save cannot satisfy the assertion. Run them separately with
`node --test overnight/signals/parked/*.test.mjs`. These tests still need
a permanent home in the gateway suite.

The 300 ms wait follows the app sheet handover budget. Unique keys still
use storage for 30 days. There is no upgrade from the intermediate
development schema. This feature has never been deployed.
