# Signals

Apps can declare signals about notes and listen by current or former name.
The object saves note IDs with the write and delivers from its alarm in
batches of 50. Failed listeners retry separately. No bundled app uses this
yet. The offer list is unchanged. No Signals step is parked.

## What review changed

- Privacy. A sender could put words in the key. We keep a fingerprint
  instead, escaping unusual characters before hashing. Logs use known error
  names and fall back to Error.
- Delivery. A switch off and on in the same millisecond could let older
  work through. Switch-off now clears that tick's deliveries. Each delivery
  keeps the listener's name for the signal in `heard_as` in case the sender
  disappears before a restart. Retries take priority over cleanup.
- Alarm. A callback could hang the object. After 300 ms the alarm moves on
  and schedules a retry. Only the waiting app is blocked from sending during
  async work, even after timeout. A callback that never settles can still
  block that app's own sends until restart. Apps must keep their own host
  private and recognize repeated IDs.

## Checks and limits

The SDK, gateway, app removal, scan and architecture checks passed.
A separate run delivered 1,001 signals to three listeners and cleared
them in 21 batches. Seven review cases passed with
`node --test overnight/signals/parked/review.test.mjs`. That folder is
the runner's only writable location for a new test. Move these cases
into the gateway suite when integrating.

The 300 ms wait follows the app sheet handover budget. Unique keys still
use storage for 30 days. There is no upgrade from the intermediate
development schema. This feature has never been deployed.
