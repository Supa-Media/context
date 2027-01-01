# Organization and Mail screens

Both screen moves and both sets of doors passed. Nothing remains parked.
The rest of the app now imports through 11 Organization and 20 Mail doors.
Tests and fixtures can still reach the screens directly.

## What the reviewers found

- The full diff preserved screen text, layout, styling and import targets.
  The editor bundle changed only a source hash. Rebuilding it now gives a clean diff.
- We separated comment helpers from the views and kept the mail sender lazy.
- A build without Areas pulled in eight extra seat modules. Other routes loaded
  three workspace modules. We split the doors at `0da346ebc`. Static checks
  then found no new startup modules or cycles on web or native, with or without
  Areas and with code splitting on or off. We did not run a visual comparison.
- The folder check counts direct imports only. `OrgSide` and `OrgPanel` still
  use Mail's `useEscape` through a door. They no longer appear in the crossing
  list. The check could also miss a future import through a door from Areas.
  Following re-exports needs a separate change to the test.

## Proof history

The first plan parked Mail doors at `522e5440c` after three runs with
double-press failures and five-second timeouts in Mail and Projects.
The per-door commits remained on the branch. The affected suites passed
in isolation. The updated plan allowed reopening once. The unchanged
proof passed at `749c48d70`.

Rechecking the review fixes hit similar timing failures and a runner timeout
on Node 22. The full recheck passed on Node 24 with two test workers and
a 128 MB semi-space. No test limits changed. All 3,912 tests in 314 selected
suites passed. The selector left 779 more suites to full checks. Typechecking,
the SDK and boundary checks, and architecture passed (176 warnings).
