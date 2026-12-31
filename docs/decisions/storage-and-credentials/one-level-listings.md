# A question about one level reads one level (2026-12-24)

SUPA-203. On 2026-12-23, 11 PM to midnight ET, the busiest workspace's object computed for 41 of the hour's 60
minutes and refused 432 reads as overloaded. Two profiles of it put a quarter of that time in one place: listing the
files a reader may see (`ws.rows.manifest`), each call reading and judging every row under the folder it was asked
about. In six minutes of gateway logs, 210 of 711 listings were of the whole tree, about ten thousand keys, and 120 of
those were a new connection asking for the names at the top level, a dozen of them
(`mcp/sessionInstructions.js`, on `initialize` and `server/discover`). The owner, 2026-12-24: "can you make sure this
super long path isnt used anywhere else? I want to knock this out everywhere."

**Decision.** A caller that needs the names in one folder asks for one level, and the object answers one level
without walking what is below it.

- The object's one-level answer (`ws.rows.children`, `workspaceStore/manifest.js` `childrenPage`) reads the live file
  rows in path order a few at a time, and once it has a key the reader may see under a subfolder it starts again past
  that subfolder (`<folder>0`, the byte after `/`). Ten folders holding ten thousand notes cost tens of rows. Before,
  it read and judged every row under the folder, as the listing does.
- `tree/level.js` `levelLayout(store, folder)` is the gateway's one-level question: the object's answer where this
  session reads the object, else the served listing's (`tree/served.js`), in the shape `listImmediateLayout` gives.
  The connect sketch's top level is its first caller. New code that wants a folder's children uses it, never
  `treeKeys`, `treeEntries` or a listing of `""`.

**What does not change.** Every row is still judged by the object's own check (`serve.js` `judgeFor`), so a folder
is named only when the reader may see a note in it, and a subfolder none of whose notes the reader sees is walked to
its end, because only each note's own judgment says so. A folder the reader cannot see answers as an empty one and
still costs one read. The gateway judges every name again with `canSee`. An object that does not serve the ask
hands it to the listing; failing or behind is busy, as before.

**What a simplification would cost.** Jumping to just past the first key of a subfolder, not past the subfolder,
walks every subtree again. Jumping past `<folder>0` without including it drops a file whose name is a folder's plus
`0`. Skipping a subfolder because its folder rule hides it drops a note shared by name inside it.
`apps/mcp/test/objectChildren.test.mjs` holds the answer equal to a whole walk's over a tree of names that sort
around `/` and `0`, at both scopes, and bounds the rows read; `test/sessionInstructionsTree.test.mjs` holds that the
sketch asks one level, reads no manifest page, and names no folder `canSee` refuses (each confirmed by sabotage).

## A caller that reads a folder's notes asks for those notes (2026-12-24)

The same night, 384 of the 711 listings were of two org chart folders, the areas folder (about a thousand keys) and
the positions folder (260), on every `orient` and `project_authority`: the chart reads each position's note and each
area's `about.md`, and listed every mail, lesson and task file beside them to find those.

**Decision.** `tree/level.js` `folderEntries(store, folder, narrowing)` lists a folder narrowed to what the caller
reads: `depth` levels (the listing's existing `withinDepth`), or `only: "abouts"`, the `about.md` notes alone, read on
their own index (`ws_rows_abouts`). The org chart (`organization/organizationFiles.js`) asks for the positions folder's
first level and the areas' `about.md` notes; orient's seats (`orient/area.js` `seatEntries`) for both at once, the
areas' `about.md` notes and the folder's first two levels, where the person cards are, in one call and only under
`mcp.orient-narrow-listing`, so that flag's rollback rolls it back.

**The narrowing is a saving, never a filter.** The control plane's listing does not narrow and answers the whole
subtree, so every caller still keeps the keys it wants and judges each with `canSee`. A narrowed answer carries
nothing a whole one would not. An `only` the object does not know is not served.

**What a simplification would cost.** Trusting a narrowed answer without the caller's own match and `canSee` opens a
note the tree handed by mistake. `test/objectManifest.test.mjs` holds the object's answer at both scopes,
`test/organizationFiles.test.mjs` that the chart asks narrowly and opens nothing hidden or beside the notes when the
tree hands everything, and `test/orientArea.test.mjs` that the seats read the same either way (each confirmed by
sabotage).

## A listing with a depth jumps over what is deeper (2026-12-24)

Asking for fewer levels narrowed what a listing judged and answered, not what it read: the object still read every row
under the folder and dropped the deep ones. In eleven busy minutes on 2026-12-24 the busiest workspace's listings read
4.5 million rows, about 8,000 a call; half of the ones logged returned 4 names or fewer.

**Decision.** With a `depth`, the object reads the live file rows in path order a page at a time
(`workspaceStore/levelRows.js`), and where a page ends inside a subfolder that is too deep, the next starts past that
subfolder. The front notes of a subfolder jumped over are read by name. Pages start at 4 rows and grow while the jumps
skip little, because one more query costs about as much as 8 rows: a folder that is nearly all kept, or is many small
subfolders, costs about one walk of it (2026-12-25; before, 1,000 subfolders of 5 notes took 1,003 queries, now 14).
Where jumps skip a lot, bigger pages are tried ever less often. A listing with no `depth` reads the subtree, as before:
it returns the subtree.

Where the object holds its file list in memory ([file-list-in-memory](./file-list-in-memory.md)), the levels are walked
there instead, and the list is brought up to date once for the listing, not once for each jump.

**What does not change.** The answer. Every row kept is judged by `sees`, and which rows are read turns on the paths
alone, so a folder the reader may not see still costs what it costs one who may.

**What a simplification would cost.** Judging before jumping would let the time taken say what a hidden folder holds.
Leaving out the front notes drops a bot's card. One statement that seeks from name to name reads the fewest rows, but took
twice as long as the whole read on a folder that is nearly all kept. `test/levelRows.test.mjs` holds the answer equal to
the whole read's over random trees, readers, folders and pages, from the rows and from the kept list, and bounds both the
rows read and the queries (each confirmed by sabotage).

## Bot cards are listed only as deep as a card can be (2026-12-24)

After the two changes above went live, the largest listings left were of the bots folder: about 3,700 keys, every
note every bot wrote, read and judged to find a few dozen cards on every bot run, runner call and mail send (56 in ten
minutes of logs, a quarter to half a second each). A caller that lists for the cards alone marks its listing
`cardLevels` (`botRunner/cards.js`, `tools/notes/mailRoleTo.js`), and `tools/notes/botCards.js` then asks each folder
with a `depth`: three levels of the bots folder, two of the older one in the areas folder, one of `people/`. Depth, not
`only: "abouts"`, because a card's file name is matched in any case and the index is not. Orient is left as it is: it
reads those folders once for everything it shows, and narrowing the cards there would add trips.
`test/botRunnerCards.test.mjs` holds the depths asked and that an owner's card is found, capitals included.

## The org section lists the policies' folders (2026-12-24)

A seated bot's orient, and `orient { about: "org" }` on every bot run, listed the whole tree (ten thousand keys, 1.3 s
a call in the logs) for `orgGuide.js` `policiesOf`, which keeps only the notes under the two policies folders. Both
callers in `orient/tool.js` now pass `POLICIES_ROOTS` to `visibleEntries`, so under `mcp.orient-narrow-listing` those
two folders are listed and nothing else. `test/orgGuide.test.mjs` holds that the whole tree is not asked and the
answer is the same.

## The gateway's own chart reads front matter in one ask (2026-12-24)

With the listings narrowed, an orient's chart still opened every position note and every area's `about.md` one at a
time: about a hundred trips to the workspace's object for front matter it already keeps parsed and re-reads only when
a note's text changes (`workspaceStore/facts.js`). The owner, 2026-12-24: "I feel like this should be a O(1) call",
and the chart stays "based on the folder structure".

**Decision.** For the gateway's own read-only callers (`markdownReads`: orient's chart and a runner's review pass,
`notes/markdownRead.js`), `organizationFiles` asks the object's facts for all the position notes in one call and
all the area notes in another (`ws.facts` `props`, judged there as this reader's reads are), and opens only a note
the facts do not answer for (sealed, too long, not on the object). The notes stay the source of truth: nothing new is
stored, and a save is seen on the next ask because the facts compare each note's text version. The front matter is
parsed by the same `noteProperties` either way.

**What does not change.** A caller that writes, or hands a note's etag to a client to write with, opens each note as
before: the etag here is the version the facts were read at, as a stored-Markdown read's is the stored object's. Only
paths the caller already judged with `canSee` are named, and the object judges each again.

**What a simplification would cost.** Reading the facts for every caller hands the console an etag its save would
be refused on. Dropping the fallback loses a sealed position from the chart. `test/organizationFiles.test.mjs` holds
both, and that the chart is the same either way (each confirmed by sabotage).

## The notes beside a note: one level (2026-12-25)

SUPA-203. A group chat's `read_note` names the notes beside the one it opened (`tools/notes/namedAlike.js`). It listed
the note's whole folder, every file below it, to keep the ones directly in it. It now asks `folderEntries(store,
folder, { depth: 1 })`, the folder's first level, and keeps what `canSee` allows as before. The names are the same;
`test/namedAlike.test.mjs` holds that the ask is at depth 1. Search's index census (`search/shards/listing.js`) still
lists every folder when the index is behind; narrowing it is a separate change.
