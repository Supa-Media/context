# SDK and server reads

All four open steps passed. Nothing is parked.

Work can show the phone’s complete folder copy while the server answers.
Editors and readers use only their own access level. A cached page takes
priority over the mirror. A refusal clears the page and blocks another
preview for that folder on the same source until access succeeds. A
network failure leaves the preview visible.

The SDK and server share matching, sorting and totals. The SDK defers to
the server for incomplete or unsupported queries. Local cursors work only
for the same query and rows.

## Review and checks

Review found that addition order could change a total. The SDK follows
SQLite’s UTF-8 path order within one batch. Above 64 rows it defers sums
and averages when exact integer addition cannot be guaranteed. A separate
retry check confirmed that a refused preview stays hidden until recovery.

Follow-up checks reproduced front notes returning after refusal and a
preview surviving cancellation. A refusal now clears front notes and their
bodies. Closing the last reader removes its pending preview. Online Work
fronts use the batch reader so a refusal reaches the cache even when the
queue releases the caller first. A newer server success still wins.

The server and parity tests passed, including 400 generated questions.
All eight device-first tests, 13 Work tests, 256 mobile regression tests,
the SDK guard and the full mobile typecheck passed. One navigation test
timed out on the first run. It passed alone and the suite passed with
one Jest worker. No test or time limit changed.

## Still unknown

Actual time to first display on a physical phone is unmeasured. Other
lists, approvals and reducing launch requests remain outside the open plan.
