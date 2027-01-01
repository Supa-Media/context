# Unused Convex functions

The repository search found no production callers for `resolveShare`,
`blockPerson`, `createGroup`, `addGroupMember` or `getWorkspace`. All five
registrations are gone from the code and scope list. The app can still list
and open shares, report and block a sender, list blocked people and unblock
them. Agents still use the existing group handlers.

## Verification

- Replaced 114 test calls with the agreed stand-ins. The counts of `test(`
  and `it(` match the starting commit in each of the 23 edited test files,
  with 378 cases in total. No assertions changed.
- Both removal steps passed type checks. The focused runs passed 244 share
  and block tests, 242 group and workspace tests, and 89 checks covering
  the removals, structure and registered arguments.
- Reviewers found no faults. No steps are parked.

- All four Convex shards passed with 8,670 tests passing and four skipped.
  Architecture reported 169 warnings and zero errors. The scope check passed
  with 1,974 entries.

The search covers this repository. It cannot rule out external callers.
The page cover repair and the calls awaiting an app release remain outside
the open steps.
