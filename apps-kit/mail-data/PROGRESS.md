# Mail data

All four steps passed on `codex/apps-mail-data`. Nothing is parked.

Mail now declares what it needs from eight host groups. The console handles picture reads, bot queries, save refusals and opening links. Mail screens pass workspace IDs as strings. The same readers and writers still handle each operation.

Offline messages retain the original retry record, including the IDs already seen before a send. A lost answer still calls for checking what landed before sending again. Storage and retry logic are unchanged.

## Review

Reviewers flagged a dependency on the full console data object and a startup type that failed without the screen declarations. Mail now names only the data it needs and checks which screen types are available. The editor and comments contracts could have referred back to each other after integration. Mail now passes the room and comment state back to the editor without inspecting them.

The lead found that positions required unrelated chart data. Mail now accepts just an ID, actor, kind and optional title. A type check confirmed those four keys are sufficient, and all nine position naming tests passed with the existing chart data.

## Verification

The final run passed all eight contract checks, mobile typechecking, 24 SDK checks, 1,041 mobile tests and lint. Another 56 tests passed for account separation and offline cleanup. The architecture check reported no errors and 174 warnings across the repository.

## Still to verify

The lead will check the joined Mail branches. In particular, check comment and editor types together and keep both workers’ removals from the boundary lists. This branch was tested in isolation. No live message was sent to test delivery.
