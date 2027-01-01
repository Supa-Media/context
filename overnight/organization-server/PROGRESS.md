# Organization server · six of eight steps passed

**Keep Organization installed. Do not release this branch.** The runner parked `wide-check` after three tries. The dependent `three-reviews` step cannot run. Three fresh reviewers completed independent checks for this handoff. Their findings remain open in [review.md](./review.md).

## What changed

The workspace object asks one registered app for the chart. Context retains position numbering and the stored chart reader. Orient looks up positions by name. Only the position memory guard still imports Organization directly outside the app and bindings.

The first six steps passed through `f752a3ebd`. The new import test caught a temporary extra import and passed after removal. The seven chart test files are in the unit list. The locked tests and thresholds are unchanged.

## Where it stopped

- The first attempt recorded nine writes for a verdict with no mail, one over the limit. That test passed alone and on both later runs.
- Both later runs passed the 1,917 and 746 test groups and the request row check. The final gateway precheck passed 1,299 of 1,300 selected unit tests and five of six integration entries.
- Write validation took 15.9 µs against a 10 µs limit on the last run. It passed in isolation at 2.75 µs. The cause is uncertain.
- The Areas test saw 12 sends, 1,208 reads and 76 writes for Run now, and 328 panel reads. The unchanged start at `bc9d66ba1` also failed all three measures with 12 sends, 1,209 reads and 76 writes, and 327 panel reads.

## What needs attention

Failed reads can resemble an empty or partial chart. Removing the app can revive a superseded delegate. Snapshot replacement can leave an outdated holder when the app returns. Ordinary reads and check-ins kept the same SQL counts with the app installed. Resolve the read and routing findings and prove the full change before considering removal.
