# App and console — the live map's history

The console map replays what happened (Today, This week) and shows notes moving
between a person's workspaces. Its graph is a search decision
([search/workspace-map](../search/workspace-map.md)); these are the two history
sources it reads, and what each reveals.

### A replay reads the activity feed, and a move line carries its pairs (2026-10-07)

Today / This week is replayed from `activity.md` through `files.listActivity`
— the file both writers already keep — rather than from a new event log. Two
changes made that possible, both additive:

**`since`.** `listActivity` took only a `limit`, defaulting to 50, which cuts a
busy week. It now takes `since` (epoch ms); with `since` and no `limit` it
returns every line in the window, up to the 400 the file keeps (about three
months of a busy shared context). Lines are still grouped — repeat saves by
one hand inside half an hour are one line — so a replay is as coarse as the
feed, which is the feed's own decision about what is worth showing.

**`moves: [from, to][]` on a `moved` or `archived` line.** Every reader forwards a line's
`paths` to where the note is *now*, so a move's own line reads `[to, to]` by
the time anyone sees it, a bulk move keeps only its destinations, and a grouped
line mixes several moves. The pairs are written once by `entryFor`, merged on
grouped lines, and **never forwarded**, because they are history. That makes
them the one part of a line `paths` cannot clear, so `visibleEntries` (shared
by the gateway and the console) re-asks `canSee` on both ends of every pair for
any reader below owner and drops a pair that fails — the line stays, since its
forwarded `paths` passed. Lines written before this read back with no pairs; a
cross-context move names one path in each bucket and carries none (see below).
Reversing the per-pair filter fails "a member does not receive a pair whose old
folder is private now" (`apps/mcp/test/activity/movePairs.test.mjs`) and
"a member gets a pair only while both of its ends are visible to them"
(`apps/convex/__tests__/files/activityReplay.test.ts`).

What AI clients read is kept apart, in the customer's bucket, since 2026-10-07
([stored reads](../gateway-protocol/stored-reads.md)); a replay asks each
workspace's gateway for its reads beside these lines.

### Moves between workspaces are read from the control plane, and an agent's move now leaves a row there (2026-10-07)

A move between two workspaces happens in two places. A console move already
has a `contextMoves` row with both ids, both paths, the mover and when it
finished. An AI client's `move_note` across contexts left rows only in the two
buckets' own `.context/audit/` folders — and walking every bucket a person
belongs to, listing and reading audit objects for a week, is not something a
map open can afford.

*Superseded 2026-10-26: every agent move between workspaces now runs the console's engine (`acrossKeyed.js`), so its `contextMoves` row is the record and the report below has no caller ([notes-by-id](../storage-and-credentials/notes-by-id.md)).*

**The smaller sound change was to report it.** `acrossContexts.js` calls
`reportContextMove` after the move lands (deferred, swallowed, never able to
fail the move), `POST /gateway/moves` hands it to `recordAgentMove`, and that
writes the same `file.moveOut` / `file.moveIn` audit pair a console move
writes, with `{toWorkspaceId, toPath, via: "agent"}` on the source's row. It is
the first gateway report that carries paths, and that is argued, not
accidental: the record is an audit row, and audit rows carry paths for every
console move already ("paths are metadata, content is not"). It carries no
content. `recordAgentMove` records nothing unless the actor is an `editor` or
`owner` of both workspaces now, and the route answers `{ok: true}` whatever
happened, like its neighbours.

**What `workspaceMoves.list({from, to})` reveals.** Only moves between two
workspaces the caller is a member of now (never a pinned reach), in a window of
at most 31 days, and only those whose source path and destination path the
caller can see now — each judged by its own bucket's live `privacy.md` through
the credential barrier (`visiblePaths`), a folder by the file tree's own
folder rule. A move that fails either end is **dropped, not shown with a null
path**: the feed's rule is that a change somebody may not see is absent, never
greyed and never counted, and "Seyi moved a note you cannot see between your
two workspaces" is the countable gap that rule exists to prevent. For the same
reason no object count is returned — a console folder move's `movedObjects`
counts notes at the mover's clearance. Reversing the filter fails "an editor
sees the moves both of whose ends they can see, and no other"
(`apps/convex/__tests__/workspaceMoves.test.ts`).

### A replay is served from a history index in the context's own database (2026-10-09)

_Since 2027-01-01 the table is in the workspace's own **tables object**, not its D1 search database
([messages-backup](../communications/messages-backup.md#the-macs-texts-index-and-the-replays-history-have-an-object-of-their-own-2027-01-01)).
The mirrored lines were carried over; the rest is rebuilt from the bucket as somebody asks._

A replay used to cost three round trips per workspace — `files.listActivity`
reading `activity.md`, a console grant, and a gateway walk of
`.context/reads/` one UTC day at a time for at most eight days — and was cut
short by the file's 400-line cap, so a busy week lost its start. The gateway
now keeps a **history table in each context's own search database**, beside
the tree table (`apps/mcp/src/history/`): `activity.md`'s lines (mirrored on
every write and on every ask, because the console writes the file without
passing through the gateway), the `.context/audit/` records from before the
first mirror (built with the file's own `entryFor`, so its substance rules
hold), and the stored reads. Rows carry times, kinds, paths, `by`/`via` and
the event-time flag — **never note text, never a line's summary**.

**A save writes only the lines that differ.** D1 charges by the row written and
the mirror runs on every change, so a row's id is its line's time and its place
among lines of that same time, never its position in the file: the newest line
is first, and one new line used to rewrite the whole span, about 1,200 rows
written where 2 were needed. `apps/mcp/test/historyMirrorWrites.test.mjs`
counts the rows each kind of save writes and compares the table with the file.

It is a **disposable derivative** (non-negotiable #3): rebuilt from the bucket
by a resumable, budgeted backfill that goes back only as far as somebody asks
and says `complete: false` until it gets there; deleting the database loses
nothing. One database per context, never a shared one. **Nothing in a row
decides who sees it**: every answer re-runs the same filters the bucket's
history is served through — `visibleEntries` after forwarding, with the
console grant's group names, exactly as `files.listActivity` does, for lines;
`readFilterFor` for reads — against the live `privacy.md`.

It is served as new parameters on the existing route,
`GET /agent-activity?history_since=&history_until=` (console only), in one
answer of lines and reads with `complete`/`truncated`; and
`?history_days=1&tz_offset_min=` counts the same filtered rows per local day
for a range picker. Without a database (fast search off, a self-hosted
gateway) or when it fails, the same answer is built from the bucket as before
and says when that is short; an older gateway ignores the parameters and the
console falls back to the two old asks. Reversing the per-caller filters fails
the checks recorded in `apps/mcp/test/historyRoute.test.mjs`.
