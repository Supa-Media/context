# Grep and glob (2026-12-13)

Asked for by Dev: Context should have a version of each of a coding agent's
core tools. Read is `fetch` (with `outline`, `section`, `lines`), Edit is
`write` with `edits`, and the to-do list and sub-agents are notes and bots.
Grep and Glob had no equivalent: ranked search shows the best dozen and is
about meaning as much as words, so "every line that says `TODO(sam)`" or
"every `status.md` under `projects/`" could not be asked.

## The shape

Both ride on `search` (`search_notes` inside), so no new tool, grant or
capability: `args { grep: true }` makes `query` exact text (a regex in
ripgrep's syntax with `regex: true`, case matched with `case: true`, notes narrowed by
`files`, a glob), and `args { glob: true }` makes `query` a path pattern.
`tools/grepNotes.js` answers both; `search/grep.js` holds the matching.

- **One workspace.** This one, or the one `context` names. Search everywhere
  ranks across workspaces; an exhaustive answer across all of them would cost
  every workspace's listing on every call.
- **The same listing as `list_notes`** (`listVisibleNoteKeys`), so a note the
  caller may not see is never listed, read, counted or quoted. Encrypted
  bodies are never matched, as in search. The archive is left out unless the
  prefix or glob starts with it, as in search.
- **Bounded per call, never cut short silently.** At most 500 lines a call,
  and a `cursor` (the last path read) says where to go on from. A note is
  read whole, past the opening the word index keeps.
- **Line numbers are the note's own**, so `fetch` with `lines` opens the
  match.

## Grep runs in the workspace object (2026-12-13)

Dev asked for grep to search everything, in one call, the way ripgrep does
(projects/grep-in-object in @supa). Where a workspace's notes live in its
object, `ws.grep` (`workspaceStore/grepHere.js`) reads them there, judged by
the same `judgeFor` as the object's listing, so a hidden folder answers as an
empty one and a note the reader may not see is never read for them. Where
they do not, the gateway greps as before, through the search budget, at most
250 notes a call. Both answer the same cursor.

Lines are matched by the Rust `regex` crate, ripgrep's engine, compiled to
WebAssembly (`apps/mcp/wasm/grep`, built to `src/search/grep.wasm` by
`node apps/mcp/wasm/grep/build.mjs`). It runs in time linear in the text, so
no pattern can run away and none is refused for being slow; it has no
lookaround or backreferences, and those are refused as invalid. A Durable
Object's clock does not move while it computes, so a call is capped by the
bytes it reads (24 MB, about a quarter of a second of the object's time),
stopping after the note it is on.

**A failed object grep is never answered note by note** (2026-12-24). That
morning @supa's object ran out of memory over and over. Two things kept it
down once greps had run it out: a grep caught by a restart was sent again to
the restarted object, all of them at once; and when it still failed, the
gateway read up to 250 notes one by one from that same object. Now `ws.grep`
is not asked again after a restart (`workspaceStore/restartRetry.js`), and a
call that throws answers "busy, try again". The gateway still greps where the
object says it did not serve one. **Test:** `grepObjectFallback.test.mjs`.

**What a simplification would cost:** a JavaScript regex in the object can
backtrack without end and stall every reader of that workspace; a cap by time
never fires inside an object; dropping the object path leaves a large
workspace at 250 notes a call. **Test:** `apps/mcp/test/grepInObject.test.mjs`
and `apps/mcp/test/grepGlob.test.mjs`.

## Grep answers from a trigram index (2026-12-24)

Dev asked for a grep that is nearly free, weighed reusing the word index, and chose a separate one (2026-12-24). Each
note is cut at line ends into parts of 2 to 8 KB, and an FTS5 table keeps which three-letter runs each part holds
(`detail='none'`, no text: `workspaceStore/grepIndex.js`). A grep asks it for the pattern's rarest runs
(`apps/mcp/wasm/grep/src/plan.rs`), judges each note offered, reads only those, and matches them with the same engine as
before (`grepIndexSearch.js`). The grep that reads every note stays, and answers whenever the index cannot: not built
yet, more than 100 notes or 2 MB changed since it caught up, rules just changed, or an error. Both give the same matches
in the same order and the same cursor (a path), so a page can go on from either.

**Why not the word index.** It leaves out front matter, comments, mail threads and drawings, so it would need two more
indexes beside it, and its slowest searches took 757 ms against 43 ms. The separate index costs about 0.8 bytes stored
for each byte of notes.

**`CONTEXT_GREP_INDEX`** is `on`, `build` (kept, not answered from) or `off`. `off` drops the tables and their triggers
the next time an object starts. **Turn it off and deploy before removing the code**: the triggers live in the database, so
code that is only reverted leaves them writing a log nobody reads.

**Built on the alarm** (`indexBuild.js`), 48 KB at a time, starting with a workspace's first grep. A workspace nobody
greps pays nothing. After that a save adds 2 rows, and about 8 more when its note is indexed, within a minute.

**What it must keep:**

- The index only offers places to look; it may offer too many, never too few. A changed note is read whole until indexed.
- A note is judged before it is read, and nothing in an answer (`read`, `encrypted`, whether there is more) may depend on
  a note its reader cannot see. A shortcut that counted a folder's rows did, and let a member spell out a hidden note's
  path by moving a cursor; it was found before release and now runs only on tables the reader sees in full.
- A reader none of whose names is in the access rules is never answered from the private tables. **Accepted:** for a
  member who does hold a named grant, the time a search takes still varies with how many private notes hold its letters
  (about 0.1 ms a note in a local test), never what it answers. Closing it needs a table per audience.
- One note never holds up the rest. One the index cannot take, such as one with a line over 2 MB, is set apart and read
  whole by every grep until it changes (`grep_note_apart` in the logs).
- A search of the whole workspace that the index cannot narrow (one or two letters, a regex with no fixed text) takes a
  turn in `grepConcurrency.js`, as the grep that reads every note does.

Measured in local workerd, 15,000 made-up notes (131 MB), 202 patterns of the kind bots send: the middle search took
1.7 ms and nine in ten finished within 10 ms, against 105 ms and 207 ms for the grep that reads every note, which stops
at 24 MB a call.

**Test:** `grepIndex.test.mjs` (the same answers as reading every note, page by page and while notes change),
`grepIndexAccess.test.mjs` (attacks on the access rules) and `grepIndexBuild.test.mjs` (the build, its cost and `off`).

## Greps of a large folder keep a bounded part of it (SUPA-203, 2026-12-24)

An object may use 128 MB. With 25 greps at once over a made-up folder of 15,000 notes, reading every note held 124 MB,
because each listed the whole folder before it got in line. The index held 180 MB where it could not narrow the pattern
(two letters), because each kept every note it had read. Now a grep counts the notes it may read only until it knows there
are more than 250, gets in the line that was already there, and lists the folder once its turn comes. So one whole list
is held at a time. From the index a grep forgets a note with no match, and a changed one is read again.

- **The list is whole before the first note is read.** Listing the rest again while reading was tried: a note that moved
  ahead of the reading was missed, and one that moved behind it came back twice.
- **No queue was added**, so there is no new wait that could tell a reader how much a hidden folder holds. Reading every
  note, a hidden folder is now listed as one that is not there. It used to be listed in full, so the time it took grew
  with what it held.
- **What it costs:** a folder of more than 250 notes has the start of its list read twice.
- **To turn it off:** set `CONTEXT_GREP_BOUNDED` to `off` on the Worker that runs the workspace objects. A grep then
  keeps everything again. `CONTEXT_GREP_CONCURRENCY=off` also takes the line away, so each keeps its whole list.

**Test:** `grepMemory.test.mjs` measures 25 at once both ways, moves notes while they are read, and checks that a hidden
folder costs what a missing one does.
