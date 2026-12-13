# Grep and glob (2026-12-13)

Asked for by Dev: Context should have a version of each of a coding agent's
core tools. Read is `fetch` (with `outline`, `section`, `lines`), Edit is
`write` with `edits`, and the to-do list and sub-agents are notes and bots.
Grep and Glob had no equivalent: ranked search shows the best dozen and is
about meaning as much as words, so "every line that says `TODO(sam)`" or
"every `status.md` under `projects/`" could not be asked.

## The shape

Both ride on `search` (`search_notes` inside), so no new tool, grant or
capability: `args { grep: true }` makes `query` exact text (a JavaScript
regex with `regex: true`, case matched with `case: true`, notes narrowed by
`files`, a glob), and `args { glob: true }` makes `query` a path pattern.
`tools/grepNotes.js` answers both; `search/grep.js` holds the matching.

- **One workspace.** This one, or the one `context` names. Search everywhere
  ranks across workspaces; an exhaustive answer across all of them would cost
  every workspace's listing on every call.
- **The same listing as `list_notes`** (`listVisibleNoteKeys`), so a note the
  caller may not see is never listed, read, counted or quoted. Encrypted
  bodies are never matched, as in search. The archive is left out unless the
  prefix or glob starts with it, as in search.
- **Bounded per call, never cut short silently.** Grep reads notes through the
  search budget, at most 250 notes and 500 lines a call, and says where to go
  on from (`cursor`, an index into the sorted visible paths). A note is read
  whole, past the opening the word index keeps.
- **Line numbers are the note's own**, so `fetch` with `lines` opens the
  match.

## Patterns that run away are refused

A regex runs in the gateway's own invocation, never in a workspace object, so
a slow one costs only its own call. Patterns known to backtrack without end
are still refused before they run: a repeated group that already repeats
(`(a+)+`, `(a|aa){2,}`), backreferences and lookbehind. Each line is cut to
4,000 characters before it is tested.

**What a simplification would cost:** grep inside the workspace object would
save the per-note reads, but a runaway pattern there stalls every reader of
that workspace. **Test:** `apps/mcp/test/grepGlob.test.mjs`.
