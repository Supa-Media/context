# Storage move engine

> **Superseded in part (owner, 2026-10-15):** names, folders and privacy move onto tree rows and bodies to `notes/<noteId>.md`, so bucket sweeps, `privacy.md` and byte-copying moves are retired as the work in [notes-by-id](../storage-and-credentials/notes-by-id.md) lands.

## The bucket catches up behind the tree on its own, within five hours

The copy that catches a bucket up behind the file tree
([convex-tree](./convex-tree.md), phase 4) has to finish on its own, every
time, and quickly. These are the rules for how it moves bytes and how far it
may fall behind. Audit and plan: project file `move-engine/plan.md` (decided
2026-10-14, after Dev2 asked for an engine "robust enough and deterministic
enough to never fail").

- **A file that is not a note moves by the bucket's own copy** (decided
  2026-10-14, `move-engine/plan.md` step B), so its bytes never pass through
  Convex: one `CopyObject` up to 5 GiB, a multipart `UploadPartCopy` past
  that, every part pinned to the source version it started from, the
  completion only onto nothing, and any failure aborting the upload. A
  multipart copy is stamped `x-amz-meta-context-copy-of: <source etag>` so a
  pass that died before retiring the source recognises its own copy. The
  store reports `serverSideCopy: "same-store"` only where the connect probe
  proved a conditional copy; elsewhere a file over 24 MiB is left in place
  and the move shows "A file is too large to move on this storage" rather
  than overflowing the action. Notes still move by read and write, so their
  history and stamp go with them. A deleted note's marker at the destination
  is a clash like any stranger's object, never a failure for ever. Reading
  the source or dropping the part pin fails `__tests__/nodes/serverCopy.test.ts`.

- **Storage catches up within five hours, and staff hear when it won't**
  (decided 2026-10-14, `move-engine/plan.md` step C). Each pass records its
  pace on the move row, smoothed over passes, and admin › Search › Indexes
  shows each move's time left and one line for the deployment: files still to
  copy, the oldest move's age, and when the slowest bucket catches up. A move
  four hours old, on pace to miss five, or stuck is *late*: a check every 15
  minutes marks it once and mails the staff who turned on "Email me when
  storage falls behind", and its finish mails that it caught up — one mail
  each way per move, at most 12 an hour (`storageLag.ts`). Handles, counts
  and times only. Mailing on every check, or anybody off `ADMIN_EMAILS`,
  fails `__tests__/nodes/storageLag.test.ts`.
- **Between two workspaces, a file over 8 MiB stays where it is, named**
  (decided 2026-10-14, step D). A cross-workspace batch is read whole in one
  action and crosses the 16 MiB argument limit twice, so such a file used to
  wedge every batch after it. It is now sized with a HEAD before it is read,
  left in the source, and listed in the move's notice beside the encrypted
  notes ("too large to move between workspaces yet"). It stays there until the
  mover carries files between buckets (step F). Dropping either
  size check fails `__tests__/contextMoveLarge.test.ts`.
- **Files have a 20 MB limit, and a whole-bucket move leaves a bigger one where
  it is, named** (decided by the owner, 2026-10-14, replacing the chunked-seal
  question). The app's own uploads already stop at 5 MB; a bigger file only
  arrives by being put in a customer's own bucket some other way. A move to or
  from managed storage used to fail for good on the first file over 25 MB. Now
  each page's files over the limit are left in the source unread, named on the
  move (up to 50, and counted), and after the switch the owner sees "N files
  stayed behind" in Settings › Storage until they put it away. Nothing is
  deleted. Streaming large files through a Convex action was closed
  instead: the owner does not want file bytes going through Convex at all, and
  the byte work moves to a mover next to the bucket. Reconciling the whole page,
  or dropping the notice at the switch, fails
  `__tests__/managedHandoffControls.test.ts`.
- **A file moved or copied in one go keeps its bytes** (2026-10-14). `copyPath`
  decoded every object as text, which broke any image or PDF in a folder copied
  that way. A move copies no bytes since, and a copy runs on the gateway, which
  reads a file's bytes as they are (`apps/mcp/test/fileCopy.test.mjs`).
- **File bytes move in the gateway's mover, never through Convex** (decided by
  the owner, 2026-10-14: a Worker mover rather than rclone in a container).
  The control plane still decides what moves and keeps the rows, pace, retries
  and alerts; a page that opens files goes to `POST /internal/mover/page` on
  the gateway (`apps/mcp/src/moves/mover.js`) with the gateway secret and a
  single-use, five-minute ticket minted for that one page. The mover spends the
  ticket at `/gateway/mover/open` and gets both buckets back; the request names
  nothing, so a leaked secret alone opens nothing, and a ticket for a page the
  move has passed opens nothing either. The page logic is one module both sides
  run (`moves/migrationPage.js`), and `STORAGE_MOVER_ORIGIN` unset runs it in
  the Convex action as before, which is the brake and what a self-hosted
  deployment gets. A Worker holds six connections and 128 MB, so its waves are
  six wide and 16 MiB. Whole-bucket moves went first (they carry the most
  bytes); queued folder moves, moves between workspaces, the encryption walk
  and one-go moves follow. Letting the action read a bucket while the mover is
  set, skipping the ticket's page check, or reusing a ticket fails
  `__tests__/storageMover.test.ts`; dropping the mover's secret check fails
  `apps/mcp/test/mover.test.mjs`.
- **The encryption walk seals and opens objects in the mover too.** A ticket
  names one job, a move's page or a walk's (`walkRunId`), never both. A walk
  ticket opens only while the walk row is on the same run, phase and cursor,
  and the mover receives that workspace's own bucket and data key for that one
  page (`lib/managedEncryptionFns/walkMover.ts`, `moves/walkPage.js`). The
  census and the step that mints the key stay in Convex, since neither reads an
  object. A mover that does not answer is tried again in 30 seconds rather than
  failing the workspace and pausing the rollout: the bucket did nothing wrong,
  and the watchdog's stall limit still ends a walk whose mover never returns.
  Skipping the ticket's phase or cursor check, sealing in the action while the
  mover is set, or failing on no answer fails
  `__tests__/storageMoverWalk.test.ts`; dropping the bucket's workspace or key
  check fails `apps/mcp/test/moverWalk.test.mjs`.
- **A move into another workspace is carried by the mover, which holds both
  workspaces' keys for one batch** (decided by the owner, 2026-10-14: "Two
  keys"). This deployment still never holds two customers' storage secrets in
  one scope: the credential barrier opens one workspace per call as before,
  and only the gateway, for one ticket, gets both buckets
  (`lib/contextMoveMover.ts`, `moves/contextMovePage.js`). Everything a person
  could be exposed by stays here: the batch is planned by name in the source
  (`contextMovePlan`), the destination's merge check and narrowing exceptions
  are written before anything lands (`contextMovePrepare`), the ticket names
  the exact files and opens only while the move runs out of its workspace and
  every file sits under its source and lands under its destination, and each
  tree hears afterwards what arrived and what left (`contextMoveArrived`,
  `contextMoveForget`). The mover keeps the move's own discipline per file:
  land only if absent, retire the source only on the etag it read, and take
  the copy back when somebody edited the note in between. Files up to the 20 MB
  limit now cross (the 8 MiB cap was the Convex argument limit). One cost,
  accepted: a note the mover finds encrypted to its own workspace was already
  given its narrowing exception at the destination, which stays as a private
  rule for a path nothing is at. Clearing it would race a writer who creates
  that path, and a stale private rule exposes nobody. A queued move still
  settling around either path holds the pass back for 30 seconds, as an
  unanswered mover does. Carrying a batch in the action while the mover is set,
  a ticket opening a file outside its move, or failing on no answer fails
  `__tests__/contextMoveMover.test.ts`; the whole move suite runs both ways in
  `__tests__/contextMoveEndToEnd.test.ts`; retiring without the etag, landing
  over something, carrying an encrypted note or one page naming one workspace
  twice fails `apps/mcp/test/moverContextMove.test.mjs`.
