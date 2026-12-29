# An agent reads part of a long note, and never saves that part as the whole note

Decided by the owner on 2026-11-23, after asking whether Context uses up people's tokens: "design allowing fetch to
only read sections ... lets have some parity" with code-reading tools.

## Why

Every note read was the whole note. Context writes the longest notes itself: a day of email is often 60 to 140 KB and
reached 270 KB (about 67,000 tokens), and a meeting transcript reaches 100 KB. A search hit on one email is keyed
`<day>.md#msg-…`, and the read threw the anchor away and returned the whole day. Hand-written notes are mostly under
10 KB and were fine.

Code tools settled this long ago: Claude Code's `Read` takes a line range and stops at a cap with a pointer to read on;
Serena hands out a symbol overview, then one symbol; the Obsidian MCP servers read a note's document map, then one
heading's section, and patch by the same address. Context's notes are Markdown, so headings play the part of symbols.

## What an agent can do

- **`read_note` takes `outline`, `section` or `lines`** (and `fetch` passes them through as `args`):
  - `outline: true` lists the note's shallowest two heading levels, each with its line range, an approximate token
    size and how many deeper headings sit under it; `{ depth: 3 }` lists more.
  - `section` is a heading's words (`"Risks"`), a path (`"Plan > Risks"`, `\>` for a literal `>`) or the line it
    starts on, and returns that heading and everything under it.
  - `lines` is a 1-based range (`"120-180"`, `"412-"`).
- **A `fetch` id can name the part.** `note.md#Plan#Risks` is the section, the way an Obsidian link names one. A
  search hit's message id (`<day>.md#msg-…`) is that one message, not the day.
- **A part is at most 32,000 characters.** A longer range ends at a whole line with a `more:` line naming the next
  range. One line over 2,000 characters is cut and marked, so a range never returns a single 200 KB line.

What counts as a heading is what a reader draws as one: never inside a code fence, an HTML comment, front matter or a
captured message's untrusted fence. A note's machine blocks (the ```` ```comments ```` and ```` ```mail ```` fences)
belong to no section, so a section can never take a thread or a mail record with it.

**Those blocks can be anywhere in a note** (2026-12-22). They are written at its end, but text added after one, by hand
or by a client that appends, puts it in the middle. Only the block's own lines are set apart (`noteStructure`'s
`machine`, a list of line ranges); the text below it is the note's like any other, so edits reach it, an append lands
after it, the shrink guard counts it, and a restore keeps each block where it was. Until then everything from the first
block on was treated as the block, and an edit below it said "0 matches". A section with a block inside it is read and
replaced only as far as the block, and its read names the lines that go on below.

## A model's fetch of a long note is capped

A `fetch` with no part named reads a note up to 32,000 characters as before. A longer one returns its outline and the
lines from its start that fit, marked as a part (`;part`), with a `more:` line naming the next lines; a day of
messages returns its outline alone, its threads with how many messages each holds. `args { full: true }` reads it
whole. Several notes in one `notes:` read share 64,000 characters; a note past that comes back as its outline.

Only a model's v2 `fetch` is capped (`session.js` passes `fetchCap`; `tools/notes/readCapped.js`). Tex's own code, the
gateway's writers and every legacy `read_note` call read whole, because they compare or save what they read.

## Changing a part

`write_note` (and `write`'s `args`) changes one part, and the gateway builds the whole new text from the note as it
stands and saves it through the ordinary whole save (`tools/notes/writePart.js`):

- **`section` with `content`** replaces that heading and everything under it. It overwrites lines, so it takes the
  etag its section read gave, which carries the section's hash (`;part#<hash>`): if the note changed elsewhere since,
  the write still lands when that section's own text is unchanged, and otherwise it is refused with only that section
  as it stands now, never the whole note.
- **`section` with `insert: "append"` or `"prepend"`** adds `content` at the section's end or start, with no etag.
- **`insert: "append"` or `"prepend"` with no `section`** (2026-11-30) adds `content` to the note's body, with no
  etag (`tools/notes/writeBody.js`): an append after its last line with words, before the machine blocks (comments,
  mail) that end it and never inside one; a prepend after its front matter and after a `# Title` that opens the body. A note
  that does not exist yet is created with the content. `insert: "replace"` with no `section` is still a whole save.
  Before this, an insert with no section fell through to a whole save with `insert` ignored, and on 2026-11-28 a
  64-line note was replaced three times by the 13 lines meant to be added to it.
- **`edits: [{ old, new, replace_all? }]`** (up to 20, all or nothing) finds and replaces, like Claude Code's `Edit`,
  with no content and **no etag** (decided by the owner, 2026-11-23, as a recorded exception to "writes pass back the
  version they read"): each `old` must occur exactly once (within `section` when one is named), so an edit made stale
  by somebody else's change finds nothing and changes nothing. A failure says "0 matches" or names every line a match
  is on.
- Edits never look inside the note's machine blocks, and a part write that would remove a comment's anchor
  (`<!--c:…-->`) is refused.

## The guard

A part saved as the whole note deletes everything the agent did not read. Two checks stop it, because one alone can
be dodged:

1. **A part's etag ends in `;part`.** `callTool` (`tools/partialEtag.js`) takes the mark off for every tool, so moves,
   visibility and the etag-place check see an ordinary version, and refuses a whole-note `write_note` (content, and
   neither `section` nor `edits`) given a marked etag, or a batch item given one, before anything is stored.
2. **A tool's whole-note save may not cut a long note by more than half.** A save with no etag, or with an etag from
   an earlier whole read of the same version, carries no mark. So `write_note`, when called as a tool, refuses a save
   that would replace a stored note of 16,000 characters or more with less than half as much, unless it passes
   `replace: "whole"`. Since 2026-11-30 it also refuses one that would keep fewer than half of the lines with words in
   a note with at least 8 of them, whatever its length, and says how many it would remove ("would remove 51 of 64
   lines"); the character bar alone let a 64-line note be cut to 13 lines. Encrypted notes are not checked; `write`
   action `save_many` checks each note, as each is one ordinary save. The gateway's own writers (comments, remember, mail, meeting summaries) are not checked: they
   read the whole note and save it back whole.

## A note's versions

`read_note { versions: true }` (`fetch` with `args { versions: true }`) lists a note's recent versions, newest first,
with each one's etag, when it was saved and its line count; `version: "<etag>"` reads one; `write_note { restore:
"<etag>" }` puts one back as a new save, so a restore can itself be undone (`tools/notes/versions.js`). Asked for by
Billy and Grok Bot (2026-11-30) after a tool save wiped a 64-line note to 13 lines, so a wipe that got through can be
seen and reversed.

- **Nothing new is stored.** The versions are the document's last 16 saves, rebuilt from the markers its editing
  state already keeps (`@context/collaboration` `noteVersions`, `packages/collaboration/src/history.js`), plus the
  first version the oldest marker follows when its file is kept. A rebuilt text that misses its marker's length and
  hash is left out, never shown wrong. Markers now carry the time they were saved (`at`); older ones say "time not
  kept". Idle versions kept in the bucket only are not listed.
- **The same access as the note.** Every call reads the note through `toolReadNote` first, so a note the caller may
  not see is "not found" in the same words, and a restore is a save through `toolWriteNote` against the version just
  read, with its write access, privacy, audit and conflict check.
- **Comments and mail are kept as they are now.** Only the text above them goes back, and a restore that would take
  out a comment's anchor is refused, as a part write is. Encrypted notes and drawings are not read here.
- A purge (`redact`) removes the versions with the history, as it should.

Dropping the anchor check strands a comment's thread; restoring the version whole drops mail sent since; restoring
without the current etag overwrites a save that landed meanwhile. `apps/mcp/test/noteVersions.test.mjs` and
`packages/collaboration/test/history.mjs` fail if any of these is reversed.

## What stays the same

- **Privacy.** The part is cut from the answer `toolReadNote` already gave, after `canSee` passed and the body was
  read. A hidden note is refused with the same words and the same cost, outline or not, and a refusal says nothing
  about headings.
- **The gateway's own readers.** Only the `read_note` tool reaches the part reader (`tools/notes/readPart.js`). Every
  internal caller of `toolReadNote` still gets the whole note.
- **The live text.** A part is cut from the text a whole read returns, which is the collaboration text while somebody
  is typing.
- **Encrypted notes and drawings** are read whole; asking for part of one is refused.

## What a simplification would cost

- Cutting inside `toolReadNote` would truncate notes: comments, remember, mail and summaries read through it, edit and
  save the whole thing back.
- Dropping the `;part` mark leaves only the size check, which misses a section saved over a short note.
- Dropping the size check leaves only the mark, which misses a save with no etag. Keeping only its character bar
  misses every hand-written note, most of which are under 16,000 characters (`writeSafety.test.mjs`).
- Routing `insert` with no section back to the whole save replaces a note with what was meant to be added to it.
- Leaving the mark on the etag for other tools makes every move or visibility change after a part read a false
  conflict.

`apps/mcp/test/sectionReads.test.mjs`, `sectionWrites.test.mjs` and `sectionCap.test.mjs` fail if any of these is reversed; their headers record the sabotage runs.

## An agent can fetch the note body separately from display metadata (SUPA-511)

A note read mixes the note's own text with display lines the app adds around it: the header lines (`etag`, `path`,
`visibility`, dates, comments/mail notices, embeds, attachments, mocks), `sync`, `named_alike`, the app `link`, `part`/
`more`, the routine brief, the mail footer, the identity hint and the waiting line. Writing the whole answer back
risks duplicating display lines or cutting note text. `read_note` (and v2 `fetch` of a note, through the shared
translation in `packages/shared/src/texContract/v2SearchFetch.cjs`) takes an opt-in `structured: true` argument.

- **Opt-in and default unchanged.** Without `structured: true` — or when the rollback flag `mcp.fetch-structured-body`
  is off — the answer is byte-for-byte the plain header, blank line and body it has always been. The same privacy
  check, read path, live collaboration text and refusal words run for both forms; a refusal is never wrapped in JSON,
  so a caller without access gets the identical answer either way.
- **The structured answer** is one JSON object in the tool's text content:
  - `metadata`: the final header fields, same keys and values as the plain header text: placed `etag`, `path`,
    `visibility`, dates, `trust`, `encryption`, `document_id`, `moved_from`, embeds/attachments/mocks, `comments`,
    `mail`, `sync`, `named_alike`, `link`, and for parts/caps `part` and `more`. Header fields are read from the final
    header text only (the part before the first blank line), never from note body text, so a note whose own words say
    `mail:` or `# Run brief` cannot leak into metadata.
  - `body`: the note text shown. For a whole read of an unencrypted note it is the stored (or collaboration) text
    byte-for-byte. For an encrypted note it is the decrypted plaintext the read already returns, not the stored
    ciphertext envelope (`metadata.encryption` marks it `v1`); encrypted notes are always read whole. For a
    section, lines or capped read it is the fragment shown. For an outline-only read it is `""`. For a chat history
    file (`kind: tex-history`, a person's own or a group page) it is the visible page shown: the untrusted-quotation
    notice and the ledger JSON.
  - `partial`: `false` for a whole read; `true` for any outline/section/lines read, a capped fetch (`readCapped.js`),
    or a chat history page that names older entries left for another page (`view.older`), so a capped or paged answer
    is never labelled whole. A group chat's history file read without `before`/`job` is its newest bounded view and
    follows its `view.older` too, so a view with older entries left is marked partial as well. The etag keeps its
    `;part` mark (and section hash), so a whole-note save from a partial etag is refused exactly as before.
  - `display`: display lines appended after the body, omitted when none: `routine_brief`, `mail_footer`,
    `identity_hint`, `waiting_line`; for capped/outline reads `outline` and `guidance` for the outline and reading
    instructions that are not note text; and for a drawing `drawing` for its description and `guidance` for the
    caution that the drawing is unchanged and cannot be overwritten with text.
- **Round trip.** Saving `body` as `content` with `metadata.etag` as `expected_etag` leaves a whole-read unencrypted
  note byte-identical in storage. For an encrypted note the save succeeds and the decrypted plaintext is identical,
  but encryption uses a fresh IV/nonce, so the stored ciphertext bytes differ; this is the encrypted-note exception
  and is not a lost round trip.
