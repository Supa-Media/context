# A workspace object keeps its own meaning index

Decided 2026-11-03. Dev chose on the search decision card that every search waits for its meaning results ("Words in
object, always wait meaning"), with every read under 0.1 s. Search by meaning was two network calls: the query's
embedding (Workers AI, `@cf/baai/bge-m3`) and a query to the workspace's Vectorize index over Cloudflare's HTTP API.
A workspace whose notes live in its object (`home: object`) now also keeps its passages' fingerprints there. A
search is then the embedding and one call to the object, and the embedding is the only network step left.

## What it is

- **The same passages and model.** `workspaceStore/meaningIndex.js` cuts each note with `meaningPassages`
  (`search/meaning/project.js`) and embeds the passages with the binding embedder (`search/meaning/embed.js`), so its
  scores are the cosine Vectorize gives and the floors in `search/meaning/serve.js` keep their meaning.
- **Kept small, scanned whole.** Each passage is kept as one bit per dimension (its sign, 128 bytes, also held in
  memory) and one byte per dimension (1 KB, with its scale). A query scans every passage's bits by Hamming distance,
  keeps the closest `CANDIDATES` (400), and scores those by their bytes. Locally, 52,000 passages take about 20 ms per
  query once loaded. The first query after the object starts reads the bits in, which took about 0.3 s locally.
- **Read in a note at a time when woken** (2026-11-28). Beside each row in `ws_meaning_held`, its passages' ids and
  chunks (`ids`) and their bits end to end (`bits`) are kept too, written with the passages by every build. An object
  just woken reads that copy: one row and one buffer a note, not one a passage (50,000 passages, 5 a note: 52 ms
  against 179 locally; a fifth of production's meaning queries in an hour were the first after a wake). It is read in
  passage id order, the order the passages' own table reads in, so every answer is the same. A row with no copy (an
  index written before it, or by code rolled back to before it) or one that does not add up makes the whole read go
  passage by passage, as before; each build packs up to `PACK_ROWS` such rows first and counts what is left as a
  change waiting. The copy adds about 144 bytes a passage to the 1.2 KB the passage already takes.
- **Caught up behind, never in front.** The same trigger-written change log as the word index (`changeLog.js`, as
  `ws_meaning`) says which rows changed. `ws.meaning.build` embeds at most `BUILD_PASSAGES` (512) per call behind a
  response, and the object answers other calls while it waits on the model. A row whose text is unchanged (a move, a
  change of member rules) has its path and tier rewritten without a model call. A row stays on
  the log while the model is asked, is written only if it still holds the text that was embedded, and comes off the
  log in the transaction that writes it (2026-12-25): a build that fails or an object that restarts forgets no note.
  A build gathers its rows first and asks the model for all their passages together, 32 to a call and
  `EMBED_PARALLEL` (4) calls at once: one note at a time, at about 130 ms a call, a 512-passage build took a minute
  and a large workspace's first build never finished (production, 2026-11-03).
- **An edit keeps the passages it did not change** (2026-12-24, SUPA-399). Every edit used to send all of a note's
  passages to the model and write them all again. Each passage now has a `hash` of the model's name and the exact text
  it was sent, title included (`passageHash`). A passage held for the same words stands, wherever in the note it now
  is, and takes the note's path, tier and its new place in the table, in memory and in the packed copy; the rest go to
  the model and are written over the ones no longer wanted. The hashes are worked out before anything is written, so
  replacing a note's passages is still one step with no wait in it. On workerd, a word changed in a note of 29
  passages went from 94 rows written and 29 passages sent to 7 rows and 2 passages. A line near the top or a new title
  changes every passage's text, so all are sent, and 34 rows are written. A passage from before the hash is made again
  the first time its note changes. **A new model needs a new `LAYOUT`**, which empties the index.
  `apps/mcp/test/meaningKeepsPassages.test.mjs` fails until both change, and holds the index to what one built from
  nothing is after each kind of change.
- **The query goes first, and the build only when something waits** (2026-11-28). A search used to send a build
  call just ahead of its query, and the query waited behind that build's start: its reads of the changed notes and
  its writes to the change log, which the object holds every answer behind until they are stored (production: a
  query whose index was already in memory took p50 481 ms and p95 6.1 s summed over 3.4 workspaces). Now the query
  applies, before it answers, what changed and needs no model (`settle`: a move, a change of tier, a removal, up to
  `SETTLE_ROWS` rows), so it answers those exactly as a build ahead of it did, and says how many changes still wait.
  The gateway sends a build behind the response only when that is more than none, or when the object said nothing.
  A changed text is found by its last fingerprint until the model has its new one, as before: the build that sends
  it to the model never made the query wait for the answer. While a build runs, the query settles nothing, as a
  build found busy settled nothing.
- **Built on the object's alarm too** (`workspaceStore/indexBuild.js`). Once a build call says changes are still
  waiting, the object wakes a second later and builds both indexes again, until nothing waits; a failed model waits
  a minute. This lives only in memory: an evicted object forgets it, and the next search's build call starts it
  again.
- **Snippets from the object.** The snippets for the notes a search found only by meaning come from the object in
  one call (`ws.meaning.snippets`), read beside the text, instead of from the search database (about 170 ms) or a
  read of each note (two calls each). The gateway asks only for paths its `canSee` already let through.
- **Served once built.** Until its first build has finished, the object answers `served: false` and the gateway asks
  Vectorize exactly as before (`search/meaning/objectMeaning.js`). After that it answers from what it holds: a note
  saved a moment ago ranks by its last fingerprint until the next build, which is what Vectorize did too (the write
  path embedded behind the save). Who may see a match is still the gateway's live `canSee`, run on every match.
- **Vectorize stays.** Its write path and catch-up pass are unchanged. It answers a workspace whose notes are not in
  its object, one whose object has not finished building, the console's own searches, and every search while
  `MEANING_FROM_OBJECT=off`.

## The index is read into memory while the model is asked

Decided 2026-11-18. An object that has just woken reads every passage's bits from its tables before its first
query. That reading used to start when the query arrived, after the gateway had waited on the model for the query's
fingerprint (production: `phase:meaning_embed` about 150 to 200 ms, then `obj:ws.meaning.query` about 290 ms a
call). A search now sends `ws.meaning.warm` as it starts (`objectMeaningWarm`), so the object reads while the model
answers and the query that follows only scans. The warm call keeps nothing and changes no answer. The gateway times
each call by what the object says it did: `inside:meaning_query_cold` or `inside:meaning_query_held`, and
`inside:meaning_warm_loaded` or `inside:meaning_warm_held`.

The warm call goes only after that workspace's word search has answered (`search/wordsFirst.js`, 2026-11-21). An
object answers one call at a time, and in a large workspace the warm-up's read held the word search until meaning came
back: live, Words ended on the same millisecond as Meaning in nearly every search, so Rerank word hits could not start
early and added about 310 ms. The word search is about 20 ms of the object's time, well inside the model's embedding
call, so meaning loses nothing. `apps/mcp/test/searchWordsFirst.test.mjs` fails if the warm call can go first.

Rerank word hits is then called once per workspace, by Words over a `uses` wire, the moment that workspace's word
search answers, rather than once for every workspace after the slowest has answered (Dev2, 2026-11-21: "rerank each
workspace's word hits as soon as that workspace answers"). With one call after all of them, the search waited for the
slowest workspace's word search and then for the whole batch; now each workspace's call starts as soon as it can and
reads only its own hits. It is still a node, logged once per workspace, so nothing runs that the config does not
name. A test in `apps/mcp/test/searchConfig.test.mjs` holds one workspace's word search until another's hits were
read, and fails if the reranker waits for every workspace.

A search also waits for a workspace's rerank only so long once Meaning has answered (`waitAfterMeaning` on Rerank word
hits, 2026-11-22): past that, that workspace's hits go on in the word search's order, unread, and the call's scores are
still remembered for the next search. Live after the per-workspace change, a search over six workspaces still added
about 160 ms at p50, all of it the slowest workspace's own rerank after its late word search. Main keeps the wait at
5,000 ms, which is no change; a lower wait is a ranking choice, made in the search config. A test in
`apps/mcp/test/searchConfig.test.mjs` fails if the wait is not kept, or if a search with Meaning off gets a deadline.

A query's fingerprint is also kept in the gateway's memory for ten minutes for the person who asked it
(`search/meaning/queryVectors.js`), so the same words asked again skip the model. It is kept per person, never per
workspace: shared, a member could tell that somebody else had just searched the same words by their own search
coming back faster.

`apps/mcp/test/searchSpeedEquality.test.mjs` fails if a warmed query answers differently from one on an object just
woken, or if one person's kept fingerprint answers another's search.

## What it costs

- Each object holds about 1.2 KB per passage: some 60 MB for a workspace of 50,000 passages, within an object's 10 GB.
  Dropping the tables loses nothing, and the next build fills them again.
- Every passage is embedded twice, once for Vectorize and once for the object, until Vectorize is retired.
- A workspace's first build embeds every note: about 9 s of local work for 52,000 passages, started by a search's
  build calls (`MEANING_BUILD_CALLS`) and carried on by the alarm.
- The object starts building when a search's query says changes wait, or when a save, move or removal of a note is written behind
  its response (`meaningBuildBehind`, 2026-11-03: a save with no search after it had no fingerprint until one came).
  Live-editor saves (`meaning: false`) do not start it. A search only asks where meaning search is on for that
  workspace. One whose owner turned it off keeps whatever it built until its next layout change.
- A group chat's home notes live in that chat's own object and are not in this index, as with the word index.

Reversing this means setting `MEANING_FROM_OBJECT=off`, or deleting `meaningIndex.js` and `objectMeaning.js`.
`apps/mcp/test/workspaceMeaningIndex.test.mjs` fails if the tier filter, the no-re-embed path for moves, the retry
after a failed model, the batched model calls or the served-after-build rule goes;
`apps/mcp/test/workspaceIndexBuild.test.mjs` fails if the alarm stops building, never stops, or stops backing off.
`apps/mcp/test/meaningQueryFirst.test.mjs` fails if a search stops reading its own writes (a save, a move, a removal,
a change of tier, a changed text), if the build is sent ahead of the query again, or if it is sent with nothing
waiting. `apps/mcp/test/meaningPackedRead.test.mjs` fails if a woken object's packed read gives any other answer than
the passages' own table, reads every passage when every row is packed, or trusts a missing or broken copy.
