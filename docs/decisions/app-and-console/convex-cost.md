# App and console — what Convex reads and writes on a clock and on every save

### No full-tree reread on a timer, and no write per save to a row every listing reads

*Decided 2026-10-19*, after Convex database reads climbed from about 2 GB a
day to 55 GB a day between 2026-10-15 and 2026-10-18. Writes stayed under 2%
of the I/O.

**Why.** `nodes` rows are heavy. Each carries the note's front matter, first
heading and first paragraph ([convex-facts](./convex-facts.md)). Any job that
walks a whole tree therefore costs the size of every row in it. A Convex
subscription also re-runs whole whenever a document it read changes. Two
patterns combined to produce the bill:

- **A clock that rereads trees that did not change.** The id-copy cron
  (`noteIds.keepCurrent`) started a fresh pass for every finished workspace
  every 15 minutes. Each pass walks every row. In a keyed workspace every row
  is already fresh, so every pass found nothing, 96 times a day per tree.
- **A per-save write to a row that every live listing reads.** The edits
  gathered after a save lived on `nodeTrees`, and every `listFolder` and feed
  `head` reads that row. Every save therefore re-ran every open listing of
  every member. The grant's `lastUsedAt` was also stamped on every gateway
  request, a typing collaborator's keystrokes included, and each stamp
  re-ran the owner's subscribed grant list.

**The rules.**

- A cron that walks a tree runs only when the tree changed since its last
  walk. The change log head (`nodeLog`) is the signal: `copyPassOwed` for the
  id copy, `factsDue` for the facts. A cron never rereads a tree because
  time passed.
- Bookkeeping that changes per save, per request or per keystroke never
  lives on a document that subscribed listings read. It gets its own row:
  `nodeTreeEdits`, not `nodeTrees`.
- "Last seen" stamps are throttled. `touchGrant` writes at most once every
  five minutes.
- A tree read of a workspace on its object stays on the object while the only
  push still waiting is a content edit. A push that may narrow, replace the
  tree, or clear the binding, and a waiting list too long to see the end of,
  is read from Convex's rows. Scanning every node document for a content edit
  was most of `nodes.listLive`.
- A token's workspace list is saved and reused while the grant, its
  memberships, its groups, handles and emails, and each workspace's access
  version are unchanged. The access snapshot is not read again for that list.
  The version lives on its own small row, written in the same transaction as
  `nodeAccessState.version`. A revoked grant or a removed membership never
  reuses the list.
- A reader that needs both the mirror and the rules reads the access
  snapshot once (`readerView`).
- A live frame with nobody to relay to is authorized at most every 30 seconds
  per socket. A revoked sender is still closed within that time, and still
  receives nothing.

**What a simplification would cost.** Putting a per-save field back on
`nodeTrees`, or letting a cron restart a pass because it finished, brings the
bill back.

**Tests that fail.**

- `noteIdsCopy.test.ts`: the cron starts nothing for an unchanged tree.
- `gatewayTreeTouch.test.ts`: a save writes nothing a folder listing reads.
- `grants.test.ts`: the stamp is written at most once every five minutes.
- `relayV2SpeculativeUpdates.test.mjs`: solo keystrokes are authorized once.
- `workspaceObjectTreeReads.test.ts`: a share taken back is not read from the
  object, and a content edit still waiting is.

### Every file operation logs what it sent (2026-12-06)

Convex's Usage page shows one Data Egress total for `files.runFileOperation`,
which is every operation the file barrier runs: saves, Gmail day notes, index
and projection passes. A total that size cannot say which sender to cut. The
barrier wraps its stores' `fetchImpl` in a meter
(`functions/lib/filesFns/egressMeter.ts`) and logs one line per operation that
sent anything: `file_op_egress` with the operation `kind`, `requests`, body
`bytes` and `unsized` (streamed bodies). Counts only: no URL, key, path or
body. Calls made outside the stores (D1, Vectorize, Google) are not counted
here, so the logged sum is a floor of the function's egress.

**Tests that fail.** `egressMeter.test.ts`: UTF-8 byte counting, requests
passed through unchanged, and a log line with no URL in it.

### A Gmail pass writes a month of the attachment manifest, not all of it (2026-12-06)

The meter above, with store writes counted by category, named the sender: each
mailbox kept one attachment manifest (`attachments/.manifest.json`), and a
pass that resolved even one attachment (often a signature logo already stored,
so only a new `resolved` line) wrote the whole file back. One mailbox's had
grown to 4.8 MB, about 1.4 GB a day and nearly all of `runFileOperation`'s
egress. A pass now writes only the month shard of the day it rendered,
`attachments/.manifest-<yyyy-mm>.json`, holding what the original does not;
the original is read and never rewritten by a pass, and the sweep and
`readManifest` walk the original and every shard. The cost: a file whose bytes
were first stored in another month is stored once more for this one.
Simplifying back to one file brings the full rewrite back.

**Tests that fail.** `gmailSync/manifestShards.test.mjs` (run by
`gmailSync.test.mjs`): a pass leaves the original byte-identical, writes only
the new entries to the month shard, and the sweep writes back only the
manifest that changed.

### Large Gmail attachment lists roll over to daily files (SUPA-93, 2026-12-30)

A [55-second production sample](https://github.com/Supa-Media/context/actions/runs/52807669827)
recorded 8,326,236 bytes in a single manifest write. After 512 resolved
attachments, new entries go to the day's file beside the monthly file.
The threshold limits repeated writes of large months. A single busy day
can still grow large. Each render checks one extra key and an identical
new attachment can be stored again on another day after rollover.

Keep the daily reader and expiry sweep on rollback. Older releases cannot
see daily entries. Restoring an older month leaves existing days in use,
including their expiry records. Sync leaves the old mailbox and full
month in place. The existing expiry sweep still updates expired records.
The manifestShards test covers restore, re-opening, write size and expiry.

### One recovery check for file and sharing pushes (SUPA-93, 2026-12-30)

Writes still schedule their own push. A single minute timer looks for lost work
in both Cloudflare queues. It reads up to four rows per queue and four marks.
A full probe wakes that queue's existing sweep, including when parked entries
might hide a later change. A smaller probe starts only overdue pushes. The
same check handles an abandoned writer and wakes the unmarked report cleanup
when its oldest records expire. An idle minute needs one invocation instead of
two actions, two queries and two cleanup mutations. The monthly bill still
depends on actual activity and database traffic.
