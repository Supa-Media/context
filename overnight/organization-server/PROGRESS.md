# Organization server · eight of eight steps passed

**Keep Organization installed.** The runner finished with no steps parked. Removal and release still need separate decisions. See [the review](./review.md) for the remaining risks.

## What changed

The workspace object asks one app for the chart. A registered provider that supplies no reader or no list of positions now fails the read. Context keeps position numbering and the stored chart reader. Orient asks for positions by name. Outside Organization and its bindings, only the position memory guard still imports the app directly.

Three reviewers checked chart reads, permissions and storage. A fresh reviewer checked the provider fix, its tests and the corrected routine callback in the area owner fixture.

## Evidence

- The first run stopped at the wide check. The starting commit also failed the Areas cost test during the same time window. The updated plan allowed one reopening. The later runs passed Areas. Running the validator on separate CPUs from the other integration processes kept its timing under 10 µs. No test limit or locked test changed.
- The wide check passed at `c6616389a` with 1,917 and 746 tests, the request row check, all six integration entries and 1,300 selected gateway tests.
- Eight new cases failed before the provider fix and passed afterward. A working empty chart and an absent app stayed valid. The final proof at `0551405bd` passed 19 chart tests, all six integration entries and 1,309 selected gateway tests. The validator took 5.15 µs.

## Still open

Missing facts and failures opening listed notes can still hide positions. The owner exception for position memory can permit a second folder. These behaviors predate this change.

Removing the app could reactivate a superseded delegate and leave a position routine registered. Replacing all rows while it is absent could restore an outdated holder when it returns. The updated plan defers these decisions. No switch or storage migration was added.
