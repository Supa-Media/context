# A workspace object keeps its own word index

Decided 2026-11-03, for Dev's "keep working until reads and writes are less than 0.1 second". Search was the slowest
read: about 1.2 s for the answer in production, because each workspace's word search was a round trip to its
per-context D1 database over Cloudflare's HTTP API (`search/d1/client.js`), and a search reaches every workspace the
person can. A workspace whose notes live in its object (`home: object`) already holds every note's text there, so the
object keeps the same index beside it and a search is one call to the object.

## What it is

- **The same index, in the object.** `workspaceStore/searchIndex.js` keeps the search database's own tables (`notes`,
  `notes_private_fts`, `notes_team_fts`), filled from the same `projectNote` (`search/d1/project.js`) and asked by the same `searchSql` (`search/d1/query.js`). The gateway's answer is the same
  `answerFromProjection` (`search/d1/serve.js`): the same ranking, the same live `canSee` over every row before it
  leaves, the same count taken after that filter. The object takes the queries as asks (`{table, match, prefix,
  limit}`) and builds the SQL itself; it never runs SQL it was sent.
- **A cache of the text, never older than it.** SQLite triggers on the rows table and on the notes' text tables write
  every changed row and note key into two change tables, whatever wrote them. Before a search answers, the object
  looks at each changed row again: it indexes the note again where its text, path or tier changed, and drops the old
  path of a moved or removed one (`ws_search_held` says which row each indexed path came from). A change of member
  rules marks changed only the rows whose tier it moves (the first rules an object holds mark every row): marking
  every row sent 10,146 rows of one workspace back through the index after one sharing change, and every search there
  to the search database until the build caught up (Cloudflare logs, 2026-11-21). The meaning index does the same.
  Nothing is planned over the whole workspace on a search.
- **Chunks are removed by rowid.** The full-text tables' `path` column is `UNINDEXED`, so the search database's
  `DELETE ... WHERE path = ?` reads every chunk of every note. The object keeps each chunk's rowid
  (`ws_search_chunks`) and removes a note's chunks by them. Removing by path made each note's re-index cost grow with
  the size of the index: about 1.2 s per build call in production, and a full build of 18,000 notes took 90 s
  locally instead of 7.6 s.
- **Only changed chunks are written** (2026-12-24, SUPA-399). An edited note's chunks were all removed and added again,
  with its `notes` row and its rowids, although most edits touch one chunk. `keep` compares each held chunk's title,
  headings, tags and body with the note's now: the same words are left alone, changed ones are updated at their rowid,
  and chunks past the note's end or in the other tier's table are removed. On workerd, rows written for a word changed
  in a two-chunk note went from 20 to 8, for a line added to a seven-chunk note from 45 to 7, and for a passage near its
  top, which moves every chunk after it, from 45 to 13. An edited note keeps its rowids, so among rows of exactly one
  score it keeps its place instead of moving last. `apps/mcp/test/wordIndexKeepsChunks.test.mjs` holds the index to what
  one built from nothing holds after each kind of change.
- **The two tables are for corpus statistics, as in the search database**
  ([backfill-and-switch](./backfill-and-switch.md#corpus-statistics-are-per-tenant-which-is-why-it-is-a-database-each)):
  a note goes in the team table only where the member rules make it `team`, and a change of rules moves it. Which
  results a reader keeps is the gateway's `canSee`, after the object answers.
- **Nothing else is asked.** `search/objectSearch.js` asks the object. Where it fails, or has more to catch up than one
  search may spend, the search says it is still catching up ([below](#no-second-search-index-2027-01-01)).

**A saved code result is tagged in the index** (SUPA-373). Its words are a stranger's, and a search that shows any of
them has to say so, but an index row holds no front matter. `projectNote` files every chunk of one under the tag
`code-result!`, and each query answers whether its row has it, so the mark holds
after the note is both moved and renamed. A tag needs no new column and no rebuild: nobody had saved a result before
this. Test: `apps/mcp/test/codeResultUntrusted.test.mjs`.

## The one narrowing of "a search never builds an index"

[shard-routing](./shard-routing.md#a-search-reads-a-ready-index-and-never-builds-one) separates what a search reads
from what maintains the index, because maintenance was a bucket listing and hundreds of round trips in front of the
answer. Here, catching up is work inside the object over text it already holds, with no round trip, and it is
bounded: at most `QUERY_ROWS` (32) changed rows and `QUERY_BYTES` (32 KB) of note text before an answer, and never a
note longer than that. More than that and the search is not served here. `ws.search.build` catches up behind the
response, `BUILD_ROWS` (400) rows and `BUILD_BYTES` (64 KB) of text a call, one call after another (`BUILD_CALLS`).
Each call is short because the object answers nothing else while it runs. The budget is text, not time, because a
Durable Object's clock does not move while it computes.

The first production version (2026-11-03) planned the whole workspace on every call and removed chunks by path. A
build call held Seyi's workspace object for about 1.2 s, fetches queued behind it for 12 to 17 s, and one timed out
at 60 s. It was switched off in production (`SEARCH_FROM_OBJECT=off`) until the triggers, rowid removal and
text budget above replaced it.

## A query cuts a snippet for the rows it keeps, and the retry runs only when it is read

Decided 2026-11-18, from production's `mcp_entry` (search median 974 ms over 271 calls, of which `obj:ws.search` was
about 200 ms a call) and a local copy of the same queries.

- **Rows are read in FTS5's own rank order** (`rankedSearchSql`, `search/d1/query.js`). `searchSql` sorts by an
  expression, so SQLite built every matching row whole, snippet and chunk text included, before keeping 200: a
  query whose words matched 4,600 chunks cut 4,600 snippets. Ordered by `rank`, the snippet is cut for the rows
  read. The rows and their order are the same: rows of one score are put back in the table's own order
  (`rankedRows`), and a query whose cut falls between rows of one score is answered by `searchSql` itself, as is
  every query with a folder prefix (most of its matches are outside the folder, so rank order reads more, not less).
- **The any-word retry waits on the strict half** (`unlessRows`). It is the dearest of a search's three expressions
  and was run on every search, though it is read only when no strict row is one the caller may see. The object now
  leaves it unrun (`null`) when the strict half found rows; if none of those rows passes the gateway's `canSee`, the
  gateway asks for the retry alone (`answerFromProjection`, `SKIPPED`). The search database's path is unchanged: a
  round trip there costs more than the query.
- **Only a private-scope search leaves the retry unrun** (`lazyRetry`, `search/objectSearch.js`). A second call is
  one a caller can time. For a team caller it would be made exactly when a note they may not read holds every word
  they typed, which is the existence of that note told by a stopwatch. A private-scope caller may read every row, so
  there is nothing for the second call to tell. A team search runs the retry beside the strict half, as before.
- **The any-word retry asks content words, not filler** (2026-12-09, `toRelaxedMatchExpression`). Any of the words
  is a match, so "the", "how" or "what" alone (and "the"* as a prefix) matched nearly every chunk, and the object
  ranked its whole table. In production that retry was most of search's p95 (4.7 s against a 2 s target): a search
  asks every workspace at once, the largest one answered at 2.1 s p50 and 6.8 s p95, and calls that ran the retry
  were 787 ms p50 and 6.9 s p95 against 263 ms and 2.8 s for calls that skipped it. The filler words
  (`FILLER_WORDS` and the one- and two-letter ones) are now left out of the retry while one word is not filler; a
  question of filler alone asks its words. It is still a superset of the strict half, since a chunk holding every
  word holds every content word. Locally (20,000 chunks) a question with filler went from 85 to 92 ms a call to 5 to
  46 ms; questions without filler are unchanged, and search-hard's word answers are the same lists. Reversing it
  makes `searchWordsRevamp.test.mjs`'s filler test fail.

Locally (4,000 notes, 16,000 chunks) a search's call went from 115 to 334 ms down to 53 to 165 ms.
`apps/mcp/test/searchSpeedEquality.test.mjs` answers a fixed set of queries both ways and fails on any difference in
the rows, the hits or their order.

## What it costs

- Each object holds a second copy of its notes' words; dropping the tables loses
  nothing, and the next search fills them again.
- A first search in a workspace that has never been indexed says it is still catching up while the object
  catches up behind it (locally about 7.6 s of object time for 18,000 notes, in calls of about 20 ms).
- A person's Tex notes are indexed from the Tex tables in their workspace's object. A group chat's home notes live in
  that chat's own object and are not in this index, so a word search the object answers does not find them; this is
  a known gap to close by asking those objects beside it.
- Meaning search (embedding the query and asking the vector index) is not changed here.

Each note's rows, and its place on the log, change in one transaction (2026-12-25), so a build that fails leaves the
note as it was and still waiting. `apps/mcp/test/wordIndexKeepsChunks.test.mjs` stops a build at every write in turn.

`apps/mcp/test/workspaceSearchIndex.test.mjs` fails if the tiers, the text triggers, the text budget, the refusals or
the live `canSee` filter go.

## A note goes by its folder's name too, and logs come last

Decided 2026-12-29 and widened 2026-12-30, from the search audit Dev2 asked for: of 53 questions about our own notes,
the right one came first for 27. What led the misses, and what each rule does:

- **A word only in the folder's name lost the note.** A search asks every word, and `policies/company/creed.md` says
  "company" nowhere, so "company creed" never found it; `projects/instant-pages/about.md` was named "about". Every
  note now goes by the folder it is in and its file (`search/noteName.js`), in the object's word index, the name
  search, the shared word scale and the title evidence. The word
  index goes further (below). A folder's name never lifts its notes alone
  (`nameFor`, `search/evidence.js`, read by the name search and the title evidence): it counts for the note that
  stands for the folder, or beside a word of the note's own. Otherwise "book club november host" was ten notes from
  `book-club/` and not the rota that names the host. A query of nothing but the folder's name does find the folder's
  notes, the one that stands for it first.
- **A long name that holds the words beat the name that is the words.** Among notes whose names hold as much of the
  query, the closest title or name leads (`closeness`, `search/named.js`): "code guide" is `code-guide.md` before
  `code-guide-review-2081.md`.
- **Logs took the places.** `bots/<owner>/<bot>/helpers|sessions|reviews/` quote the names of the notes they worked
  on. They take the same `logPrior` as saved chats (a bot's card, rules and mail do not), and the word hits now list
  what bots and Tex wrote as they ran, the activity log and archived notes after every other note (`logsLast`,
  `search/priors.js`). The prior alone was too late: a list is cut to a depth and scored by place, so a hundred runs
  above a project's note had already pushed it down. A person's own email, messages, calendar and captures keep their
  places, and where no note holds every word the order stands.

Measured offline over a copy of those notes with this code, right note first: 36 to 46 of 50 questions on words alone,
and level (16 to 15 of 36) on questions written from note bodies with the paths hidden. The Enterprise RAG questions
are unchanged (229 of 343) and the hard set rises from 31 to 35 of 42.

Notes already indexed get their name in place: each search or build looks at a few held paths (`nameByFolder`,
`workspaceStore/searchIndex.js`), writes the first chunk of at most eight, reads no note and leaves nothing waiting.
Logs and archived notes wait for their next edit. **What a simplification would cost:** raising `LAYOUT` instead
empties every workspace's index, and its searches find nothing until it is built again. **Tests:**
"notes are named eight a call…" (`workspaceSearchIndex.test.mjs`), "a note goes by its folder's name and its file's…"
(`searchWordsRevamp.test.mjs`), "a bot's runs, sessions and reviews are logs…" (`searchPriors.test.mjs`), and "the
note whose name is what was asked leads…" and the checks after it (`searchProjection/named.test.mjs`), and "a folder's
name alone never lifts its notes…" (`workspaceSearchIndex.test.mjs`).

### Every folder but the top one (2026-12-30)

The word index and the shared word scale file a note under every folder above it except the top one (`indexName`,
`search/noteName.js`), not only the nearest. A note in `areas/bible-study/luke/` was missing from "bible study on luke",
because the note says "study" nowhere and the folder that does is two above it. The top folder counts only for a note directly in
it, because it sorts a workspace rather than naming anything: with it, every note under `bots/` answers to "bots". The name search and
the title evidence still weigh the nearest folder alone, so a far folder makes a note a word
hit and never a named one.

Measured offline over the same copy: 80 queries made of the last two folder names of 80 random deep folders found a note
of that folder first 50 times, up from 45, and in the first twelve 65 times, up from 59. The 90 questions written for the
audit did not change. The whole path, top folder included, lost one of them. Notes already indexed are renamed the same
way as before, eight a call, with their place in `names_by_path`.

**What a simplification would cost:** using `noteName` here again loses those notes; adding the top folder ranks every
note of a large folder for its name. **Tests:** "a note is found by a folder two above it…" and "an index already named by
the nearest folder…" (`workspaceSearchIndex.test.mjs`), and "the word index files a note under every folder…"
(`searchWordsRevamp.test.mjs`), which
holds the shared word scale to the same name.

**The separate search store keeps the same names and the same order.** `SearchStore` (SUPA-461) has its own word index,
so it files notes by `indexName` too and lists logs last too (`indexWordChunks`, `searchStoreOps.js`; `serveWord`,
`searchStoreServe.js`). A copy made before that gets the names from its alarm, a hundred notes or 512 KB at a time out of the
text it holds, and answers meanwhile (`nameWordPassages`); raising `SCHEMA_LAYOUT` instead would empty the copy, and its searches
would answer busy until it was filled again. **Tests:** "the new store ranks word hits as the old one does…" and "a copy
made before it held folder names…" (`searchSplitFindings.test.mjs`).

## No second search index (2027-01-01)

Asked for by Dev2, 2026-12-30: take out everything that only falls back to Convex or its copies. Each workspace's
notes were also copied into a D1 database of its own, which the control plane made, filled, swept and repaired, and the
gateway wrote on every save. By the end no search was answered from one: in ten hours of production on 2026-12-31, 199 of
200 searches were answered by the workspace's object and one was told the object was busy.

- **The object is the only answer.** Where a store is answered by its workspace's object (`answersFromObject`,
  `search/objectSearch.js`) and the object fails or is behind, the search finds nothing and says it is still catching up
  (`indexIncomplete`, `search/visibleNotes.js`). It reads no bucket, no index in a bucket and no note, and it never says
  "no notes".
- **A save writes no index outside the object.** The bucket's own index (`search/shards.js`) is kept only for a store
  with no object behind it.
- **Convex makes no search database.** It can still delete one (`fastSearchProvision.releaseIndex`): when a workspace is
  deleted or its storage changes, or when staff run "Old search copies" (`old-search-copies.yml`), which deletes every
  workspace's old database and old meaning index.
- **Nothing reads the old databases** (2027-01-01). The one thing only they held, each workspace's oldest replay lines,
  was copied into its own tables first, idle workspaces included (`workspaceTables.js`). The gateway is never told of a
  database or given the token for one. Convex deletes one when its workspace or its storage goes, and empties it of a Mac's texts when the Messages backup is deleted.

**What a simplification would cost:** falling back to a listing or a scan when the object is behind reads a whole bucket
for one search, and answers from names a rule may have moved since. **Tests:** "an object that is behind…" and "a save in
a workspace whose object answers…" (`apps/mcp/test/searchOnlyFromObject.test.mjs`).
