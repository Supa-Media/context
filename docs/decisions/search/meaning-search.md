# Search — by meaning

> A workspace object keeps its own meaning index ([object-meaning-index](./object-meaning-index.md)). The control plane's
> catch-up pass, its rollout walk and the gateway's `catchup.js`, with their tests, were removed on 2026-12-31. What they
> did is described below as history; the gateway's Vectorize client and its writes followed on 2027-01-01. The old indexes
> can still be released.

### Search by meaning is on for every workspace, free and Premium, and an owner can turn it off

Decided by the owner on 2026-10-07: "yes build it, and for free plan too", then,
on the two questions that followed, **one list** (results found by meaning sit
in the same list as the word matches, marked "Same topic, different words") and
**on for everyone** (every workspace gets it without asking; the owner can
switch it off).

That second answer deliberately reverses, for this one derivative, the rule in
[A database we own holds a copy of somebody's notes only where they asked](./gateway-search-and-projection.md#a-database-we-own-holds-a-copy-of-somebodys-notes-only-where-they-asked).
Search by meaning is the owner's call to make differently, and it is recorded
here so nobody "fixes" it back to opt-in. Fast search followed on 2026-10-08
([its own section](./gateway-search-and-projection.md#fast-search-is-on-for-every-workspace-free-and-premium-and-an-owner-can-turn-it-off)).

**What is kept, and where.** One Cloudflare Vectorize index per workspace,
named `context-meaning-<workspaceId>` from the immutable id, in the same account
and under the same credential as the per-context search databases
(`SEARCH_D1_API_TOKEN`, `SEARCH_D1_ACCOUNT_ID`). One index each, never a shared
index with a filter per tenant, for non-negotiable #2's reason: the index is
deleted whole when the workspace turns it off or is deleted, and one tenant's
query cannot reach another's vectors because it names a different index. The
account allows 50,000 indexes; that ceiling is a constraint on the product and
the reason this cannot fall back to namespaces inside one index.

Each note becomes at most 48 passages of about 1,500 characters, about 65,000
characters in all (`apps/mcp/src/search/meaning/project.js`), each embedded with Workers AI
`@cf/baai/bge-m3`. A vector's id is a hash of the note's path, never the path,
and its metadata is the path, the passage number and a tier. **No text is
stored in the index**: a snippet is read from the bucket at answer time. A
vector is not the note, but it is not nothing either. Embeddings can be partly
inverted, which is why this is a decision rather than an implementation detail,
and why off deletes the index rather than hiding it.

**Privacy is decided when the answer is served, never by the index.** The tier
(`team`, or `private` for private and group-addressed notes; a visibility we do
not recognise indexes nothing) is a ranking aid that keeps a member's top
results from filling up with notes they cannot open. Every hit still goes
through `canSee` against the live `privacy.md` before it is returned, so a note
whose visibility changed since it was indexed is filtered on the next search, not
on the next re-index.

**The row outlives the index.** `meaningIndexes` follows fast search's
discipline: no row means never set up, `disable` marks the row `releasing` and
schedules the delete, and the row goes only when Cloudflare confirms the index
is gone (a 404 counts). Deleting a workspace turns it off through the same path.
A failed delete leaves the row `releasing`, which is something to find, rather
than an index nothing points at.

What a "simplification" would cost: storing passage text in the metadata makes
snippets one request cheaper and puts note content in a second place we hold;
filtering by tier alone instead of `canSee` serves a note that was made private
an hour ago; a single shared index ends the clean delete. The tests that fail:
`apps/convex/__tests__/meaningSearch.test.ts` (setup, adoption, release order,
cascade) and `apps/mcp/test/meaningSearch.test.mjs` (passages, ids, tier, the
filter, nothing sent before every vector is checked).

### Notes reach the index two ways, and a map in the bucket says which are in

Decided 2026-10-07 while building it. A note saved by an AI client or a form was
embedded behind the response (gone 2027-01-01: the workspace's object embeds its own notes).
Everything else reaches the index through a **catch-up pass**
(`catchup.js`, run by the control plane in `lib/filesFns/meaningPass.ts`):
notes that existed before the index, what a move adds, edits made outside
the product, and edits made in the live editor, which skips the write path
because it commits every typing pause and re-embedding a note's passages per
pause buys nothing.

**The cap is sized for a recorded meeting, not an ordinary note.** It was
twelve passages until 2026-10-10, which stopped a 51-minute meeting's
transcript a little past its half-hour mark: the owner searched "leaving the
team" for the part of a call where someone talks about no longer doing their
role, and that part had never been embedded. 48 covers about an hour and a
half of talk. A lower cap is cheaper and makes long meetings unsearchable by
meaning past that point; `meaningCatchup.test.mjs` ("a map written under the
old twelve-passage cap…") fails if it returns to 12. Raising it again is the
same change: the map records the cap it was written under (`passages`), and a
pass that finds a smaller one embeds again the notes the census's listing says
are big enough to have filled it, and only those. Because every write leaves a
note's passages a run from 0, a rewrite asks the index whether passage *n*
exists (one `get_by_ids` for twenty notes) instead of deleting every id past
*n*, which keeps passes inside Cloudflare's 1,200-requests-in-five-minutes API
budget.

**A word hit that held only some of the words ranks below every meaning
match.** When no note holds every word typed, word search retries with any of
them (`toRelaxedMatchExpression`) and marks those hits `loose`. For a question
in plain words ("who left the team") that retry matches "the" and "team", and
fused evenly it buried the note the question was about (the owner,
2026-10-10). `mergeHits` puts loose hits after every meaning match unless
meaning found them too, and such a search reads up to six meaning-only notes
for snippets instead of three. Hits that held every word still fuse evenly.
`meaningServe.test.mjs` ("a loose word hit comes after every meaning match…")
fails if this is reversed.

Across workspaces (`fuseEverywhere`, `apps/mcp/src/tools/search.js`) a loose
hit's words count only while no workspace found a note holding every word;
otherwise it places by its meaning alone. Each workspace retries loosely on
its own, so one workspace's any-word hits are not comparable with another's
real matches: on 2026-11-03 the person's own note holding all of "speed
benchmark test note" placed tenth, under other workspaces' index pages that
held one word. `searchEverywhere.test.mjs` ("a note holding every word
outranks another workspace's loose hit…") fails if this is reversed.

Three more rules, decided on the same production evidence (2026-11-03). An
archived note, or a log (the Inbox's communication folders, Tex's log folders)
scales its fused score by 0.5 (`search/priors.js`), so a live note with the same
evidence places above it; the log still shows when nothing else matches
("2027 plan objectives owners"). Meaning-only extras are one budget for the
whole answer, not one per workspace: three, at the 0.5 floor, once any word hit
is strict; six, at the old floor, otherwise. A strict word hit with no meaning
score takes the median meaning rank, not nothing, because the index builds
behind searches and a fresh note has no fingerprint yet. That rule cannot tell
"not indexed" from "not among the matches", so it also lifts unrelated word
hits; a precise "is this note in the index" signal is the follow-up. Search
probes (`search-probes/`) are never meaning matches. Each is pinned by
`searchEverywhere.test.mjs`, `searchPriors.test.mjs` and `meaningServe.test.mjs`.

The pass diffs a census (`[path, version]` for every note) against a map of
what it last embedded, kept at `.context/search/meaning/v1/state.json`. That
is a **new file in the on-bucket layout**, and it is allowed for the reason
the R2 index is: Context-owned plumbing under `.context/search/`, a
disposable derivative, rebuildable from the notes, never the only copy of
anything. Losing it costs one full re-embed. It does not live in the control
plane because the control plane holds metadata and never a list of somebody's
note paths; it does not live in Vectorize because an index has nowhere to keep
one. It carries a `generation` (when the index was turned on), so an index
recreated after an off and an on is not mistaken for the old one.

**The census is a listing of the bucket, never the R2 shard index**
(2026-10-08). It was the shard index's docmap, reached by running a pass of
that index first, and on Dev2's 9,129-note @seyi that index never converged:
every catch-up pass spent itself there and the meaning index stopped at its
first 40 notes for a day while smaller workspaces finished. Search by meaning
is what replaces the bucket index, so it must not depend on it. The listing is
`listNoteObjects` (the shard index's own walk, which steps over `.context/`),
with the same version tokens the docmap held. A listing cut short deletes
nothing outside the folders it finished and never reports `ready`. A pass
embeds up to 100 notes so its listing pays for itself. Reverting to the docmap
fails "a bucket whose search index cannot be written still fills completely"
in `apps/convex/__tests__/meaningPass.test.ts`.

The pass is scheduled when the index is set up and chains while it moves. A
sweep every fifteen minutes restarts a stalled chain, catches each `ready`
index up once a day, and retries a failure that waiting can fix. A `ready`
index stays `ready` while it catches up, because the notes it holds are still
worth searching. An encrypted note is embedded as its title only, as fast
search projects it.

### An AI search asks both ways at once, and meaning can only add

Decided 2026-10-07 while building it, on the owner's "one list". `search_notes`
and ChatGPT's `search` ask the word search and the meaning index together
(`apps/mcp/src/search/meaning/serve.js`) and merge the two by reciprocal rank,
so a note both find rises and a note only meaning finds places among the word
hits. **Every word hit stays**; meaning adds at most three notes the words
missed, each marked "Same topic, different words" and shown with a snippet read
from the bucket at answer time. A note that cannot be read now (moved, deleted,
or outside what this connection's store will open) is dropped rather than
listed blind. Matches below a closeness of 0.40 are noise and dropped (0.55 until 2026-10-10, which dropped nearly every real match: measured on production indexes, what a person meant scored 0.40–0.63 and queries about nothing in the workspace topped out at 0.31–0.34; `MEANING_MIN_SCORE` records the measurements). When the words found notes with every word typed, a note only meaning found needs 0.50 (`MEANING_EXTRA_FLOOR_WITH_WORDS`, 2026-10-27): the search review found "one search bar" answered with unrelated tables at 0.4-something under the right note, and a loosely related match measured up to 0.44. A question the words could not answer keeps the 0.40 floor, and a match the words also found is never dropped, only ranked. Reverting fails "once the words found the note, a loosely related one found only by meaning is left out" (`apps/mcp/test/meaningServe.test.mjs`).

A failing model or index costs nothing but the merge: the word answer comes
back unchanged, the miss text says it searched words only, and one log line
carries a closed code. The extra cost per search is one embedding, one query,
and up to three reads, inside the free tier's 50-subrequest ceiling that the
word search's 40-op budget was set under. The tests that fail if any of this
is loosened: `apps/mcp/test/meaningServe.test.mjs`.

The app's own search asks the same way (`lib/fileOps/search.ts`, merging into
whichever word index answered), keyed by `path`, with the hit carrying
`meaningOnly` for the "Same topic, different words" label. The barrier looks
the index up beside fast search's database and, like it, **a search never
writes the row**: a deployment with no credential searches words only rather
than marking the index failed because somebody typed. A member who answers to
a group asks the index for every tier, since a group note is indexed as
`private`, and `canSee` with their granted names decides as it does for words.
Tests: `apps/convex/__tests__/consoleMeaningSearch.test.ts` and the "a console
search" block of `meaningPass.test.ts`.

### On for everyone means a walk over storage, a proof first, and an off that sticks

Decided 2026-10-07 while building the owner's "on for everyone". The
15-minute sweep walks `storageBindings` a page at a time and turns search by
meaning on for each bound workspace that has no `meaningIndexes` row
(`lib/meaningFns/rollout.ts`); at the end it starts over, so a workspace that
connects storage later is reached on a later lap. Bindings rather than
workspaces, because an index is built from a bucket: a workspace with no
storage has nothing to embed.

**A row of any kind is a decision, and the rollout never overrides one.** The
owner's switch (`meaningSearch.set`, owner-only like fast search) turning it
off keeps the row through the index's deletion and ends it at `off`; only the
owner turning it back on clears that. Losing storage releases the index too
(`fastSearch.releaseForStorage` releases both) and removes the row, unless the
owner had switched it off, so a reconnected workspace is picked up again.
Deleting the workspace keeps nothing.

**The credential is proven on one workspace before it is spent on all.** It
needs Vectorize and Workers AI permissions fast search never did. Until one
index is serving, the rollout turns on one workspace at a time and waits while
that one is being set up or has failed, so a missing permission costs one
failed row, retried every six hours, rather than one per workspace.
`MEANING_SEARCH_ROLLOUT=disabled` on the deployment stops the walk without a
deploy. Tests: `apps/convex/__tests__/meaningRollout.test.ts`.

**A delete carries at most 20 ids.** Vectorize refuses more in one request with
a 400 (code 40007). At 500, the first production rollout (2026-10-07) stopped
every workspace larger than one 40-note pass: the upsert landed, the cleanup
delete was refused, the row went `failed` on a code the sweep waits six hours
on, and the map was never written. `DELETE_BATCH` is 20, sent five at a time.
The row now keeps which call failed (`errorCause`, our closed set), and the
admin console's Search tab lists every index with a Restart button that keeps
the generation and never overrides an owner's off. Tests:
`apps/mcp/test/meaningCatchup.test.mjs`, `apps/convex/__tests__/meaningAdmin.test.ts`.

### Both indexes fill in tier order: T0 everything else, T1 the Inbox, T2 the Archive

Decided by the owner, 2026-10-08: "indexing everything other than inbox and
archive is priority 1, indexing inbox is priority 2 (since it changes so
much) indexing archive is priority 3 (whenever we can get to it)", shown in
the admin console, and named T0, T1, T2 there. Rows store them as priority
1–3. The tier is read from a note's top-level folder by its role
(`indexingPriority` in `packages/shared/src/folderRoles.cjs`), so
`0-inbox/a.md` is T1, `4-archive/` and `9-archive/` are T2, and a note at the
root or under `1-projects/inbox/` is T0. It decides **order and counts
only**: every note is still indexed, and nothing about what a search may
return changes.

The meaning catch-up embeds its diff in that order (`meaningDiff`), eight
notes at a time (`MEANING_PASS_CONCURRENCY`; one at a time, a 9,000-note
workspace filled at about 15 notes a minute). The fast index's backfill walks
its census in the same order, so its cursor is a place in that order, written
`<priority>\t<path>`; a cursor in the older bare-path form reads as the start,
which costs one sweep of version probes and copies nothing already current.
Fresh edits still go first in both. Each pass reports indexed and pending per
tier to its row (`priorities`, counts only), and admin › Search shows both
indexes' counts per workspace. A gateway-side fast index pass reports totals
only, so the row keeps the last per-tier counts the control plane's own
backfill sent. Tests: `apps/mcp/test/meaningCatchup.test.mjs`,
`apps/mcp/test/searchProjection/priority.test.mjs`,
`apps/convex/__tests__/meaningAdmin.test.ts`.

### A note's passages are filed under its note id, and a move only re-points them

Decided 2026-10-17 (plan section 3.6 of
[notes by id](../storage-and-credentials/notes-by-id.md)). A passage's id is a
hash of the note's **note id** plus the passage number (`meaningKeyOf`,
`apps/mcp/src/search/meaning/project.js`); the path is the key only for a note
with no id. The path and tier ride as metadata, as before, plus `noteId`.

So a move or a rename never asks the model again. The gateway's follow of a
`move_note` reads the moved note's passages back with `get_by_ids` and
upserts them under the new path and tier (`repathPassages`); the catch-up
pass, whose census is now keyed by note id from the tree's listing
(`meaningProjection.ts`), sees the same id at a new path and does the same for
moves made in the app and for every note of a moved folder. Before this, a
moved note was deleted and embedded again, and a moved folder's notes waited
for the catch-up to embed each one of them again.

**The path is not resolved at query time.** The plan said it would be. That
costs a `/gateway/note-ids/resolve` round trip on every search in every
workspace, while the search-speed work is taking a search down to three calls,
and the route answers only what the reader sees with no names, so a note
reached through a group or a grant would drop out of meaning results. Moves
are known when they happen, so the path is rewritten then. A re-path that did
not land costs recall until the catch-up's next pass, never a wrong answer:
a meaning-only hit is read at its path before it is shown, and one that is not
there is dropped.

**The switch-over has no gap and no new embeds.** A map written before this
holds paths. Each such note whose version still matches is adopted: its
path-keyed passages are copied under its id, and deleted only after the copy
has landed, so a search finds it throughout. A note changed meanwhile is
embedded under its id instead. An id
missing from a listing that was cut short is not deleted, since a moved note's
new folder may be the part the listing never reached. `meaningById.test.mjs`
and the "census is keyed by note id" case in
`apps/convex/__tests__/meaningPass.test.ts` fail if any of this is reversed.

### Fast search renames a moved note's rows, and reads it only for a new name

Decided 2026-10-17, the same plan section. A note moved to another folder under
the same file name keeps its rows: `followChange`
(`apps/mcp/src/search/d1/follow.js`) renames them in place, as it already did
for a moved folder, and moves the chunks to the other tier's table with an
`INSERT … SELECT` when the new folder changes the tier. Neither reads the note.
Before this, every moved note was read and projected again, and a moved
folder's notes whose tier changed were read one by one up to the read cap and
dropped past it until the sweep came round.

A note given a **new name** is still read and projected, because its title
follows its name: a rename rewrites the heading (`followHeading.ts`, "a note's
heading is its name"), and a note with no heading takes its title from the file
name. So does a note the projection does not hold yet, and a drawing. Keying
the rows by note id instead would not save that read: the title still has to
change on a rename. `apps/mcp/test/searchFollow.test.mjs` fails if a same-name move reads,
if a tier move drops the chunks, or if a rename stops reprojecting.

### Saving progress within one listing (SUPA-93)

A catch-up used to download and upload its entire version map for every
hundred notes, including several passes over the same listing. On stores
that enforce conditional writes, up to four passes share the pending map
for that listing. Each pass still rereads visibility rules. Commit at four
writes and on return, including a time limit, an unavailable rule set or
a model failure. A hard interruption can repeat up to four passes of
derived work. The source notes are never buffered or changed here.

A changed version or failed write prevents a ready answer. The next
attempt opens a fresh map. Without conditional creation the first save
is immediate. Without conditional updates every save remains immediate.
The persisted format and search generation stay the same.

A daily refresh can wait for an activity refresh already scheduled within
five minutes. Leave its progress unchanged until it runs. After fifteen
minutes overdue, recover it even if more activity arrived. A stalled build
or failed index retains its own retry.

Vector writes can finish in a different order from the map saves. After
a conflict, keep the winning map and mark disagreements within that
generation for another pass. This includes keys only one pass saw, so
removals remain recoverable. A failed comparison retries against the new
version up to three times. A later generation keeps its own map.

After three consecutive conflicts the losing pass puts its map in a
shared retry folder under the same search prefix. Each new
listing checks that prefix once on conditional stores. It processes at most
three repairs and clears them after comparison, including obsolete generations.
Normal indexing adds
one bounded storage request per listing. No note text goes into these files.

### December 31, 2026 · Retire the Convex background indexer (SUPA-93)

The owner accepts stale legacy results. The notes are the source for any
future rebuild. Remove the quarter-hour meaning sweep and its automatic
rollout. Activity, staff restarts, old queued passes and provisioning must
stop before opening storage. Leave Cloudflare SearchStore, the owner's
preference, index release and the notes alone. Existing search indexes
are retained.

The same day the code went too: the pass, the staff restart, the
`CONVEX_VECTORIZE_REBUILD` switch and the target in the gateway's binding.
There is no way to rebuild a Vectorize index from here any more.

Fresh bindings withhold the retired Vectorize target. Legacy vectors can
remain until release, including after note deletes. Owner opt-outs and
storage release still apply. Without a preference row, search by meaning
stays off until enabled by the owner. Settings show the preference, not
stale build counts. Keyword search is independent.
