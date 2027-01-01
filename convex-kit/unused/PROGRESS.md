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
- Both reviewers found no faults. No steps are parked.

The full Convex suite, architecture check and final scope check are pending.
