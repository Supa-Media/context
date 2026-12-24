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

## A trigram index, tried and not yet switched on (2026-12-24)

Dev asked for a grep that is nearly free. `workspaceStore/grepIndex.js` is the test version: each note is cut at line
ends into parts of 2 to 8 KB, and an FTS5 table keeps which three-letter runs each part holds (`detail='none'`, no
text). A grep asks it for the pattern's rarest runs (`apps/mcp/wasm/grep/src/plan.rs`), reads only the notes offered,
judges each one, and matches it with the same engine as before. Nothing calls it yet.

Measured in workerd on a laptop-class machine, 15,000 made-up notes (131 MB), 202 patterns of the kind bots send:

| | Today | With the index |
| --- | ---: | ---: |
| Middle search | 105 ms | 0.8 ms |
| 9 in 10 finish within | 207 ms | 4.4 ms |
| Slowest | 269 ms | 21 ms |

Today's times are for one call, which stops after 24 MB; the index covers every note in one call.

- **What stays slow.** Each note offered is read, about 0.05 ms, so a pattern of common words costs by how many notes
  hold its letters. One or two letters, or a regex with no fixed text, reads notes in order until it has its lines.
- **What it costs.** About 0.8 bytes stored for each byte of notes (108 MB here), and 4 to 9 more rows a save.
- **What it must keep.** The index only offers places to look; it may offer too many, never too few. A changed note is
  read whole until it is indexed. A team reader is never answered from, or slowed by, the private tables.

**Test:** `apps/mcp/test/grepIndex.test.mjs` compares it with reading every note.
