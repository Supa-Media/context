# Bots data

All four steps passed on the first proof. Nothing is parked.

Bots now owns the types for running a bot and the contracts for server calls, startup labels and folders. The console handles webhook reads, saves, tests and removals. Queries still wait for sign-in. The panel still receives the server’s error messages. Storage and permissions are unchanged.

The final proof passed the mobile typecheck, all 30 SDK checks, 600 tests across 50 suites, lint and the boundary checks. The webhook proof also passed 13 expired-session tests. The save and remove tests inject callbacks, so we checked the actual calls against the old handlers in review, including omission of an empty header.

## One integration detail

Review found that the fallback Areas page reads `host.seat`. Bots never reads it. The console extends `FolderPageHost` for that page at compile time, so mobile sees a field the standalone Bots contract omits. A future screen could accidentally rely on it. When joining the branches, the owner of `noAreasPage.tsx` can declare the optional seat on that page’s host props and remove the extension in `appHosts/bots/folder.ts` together.

Reviewers found no runtime regression. No live webhook was sent.
