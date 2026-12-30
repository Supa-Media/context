# Comments on notes

People and agents can highlight words in a note and comment on them. They can
reply, resolve and reopen threads, and a resolved thread keeps its history, as
in a shared document. The owner asked for this on 2026-09-27 and set two
conditions: comments live in the note's own file, and agents can read, add
and resolve them. The format is `packages/shared/src/comments.cjs`, which the
gateway, the console and the publishing renderers all share.

## Comments are in the note, never beside it

A comment has two parts. The first is an anchor: a pair of HTML comments
around the words, `<!--c:k7f2-->free, you cheapo<!--/c:k7f2-->`. The second is
a fenced ` ```comments ` block at the end of the note, with one thread per
header line and one log line per event:

```
```comments
k7f2 "free, you cheapo"
- 2026-09-27T07:30:12Z Codex: This seems a little unprofessional. Maybe tone it down.
- 2026-09-27T07:31:40Z @dev2: eh, I don't really care
- 2026-09-27T07:31:45Z @dev2 resolved
```
```

Keeping comments in the file follows non-negotiable #3. They are exported
with the note, readable in any editor, and nobody has to rebuild them from
somewhere else. A sidecar file or a control-plane table might look simpler,
but comments would then fall behind every rename and move, and a note taken
out of the product would lose its conversation.

## The log is append-only

Resolving adds a `resolved` line, and reopening adds a `reopened` line. A
thread's status is whichever of the two came last. Resolving never deletes
anything, which is how resolved threads keep their history. Because every action is an
insertion, two people replying at once merge through the collaborative editor
without either reply being lost. A status field rewritten in place would make
them compete for the same line.

A comment's continuation lines are indented four spaces. A closing fence may
be indented by at most three, so no comment can end the block early.
`comments.test.mjs` sabotage-tests this.

## A tag asks, a reply answers, resolving accepts

Decided by the owner, 2026-12-27 (SUPA-493): a comment uses the four messages of mail
([note-mail-four-messages](./note-mail-four-messages.md)). Nothing is kept beside the thread: who owes what is read from
its own lines every time (`packages/shared/src/commentAsks.cjs`), by the gateway, the app and the bots' work lists alike.

| In a comment | Is |
| --- | --- |
| A tag, `@name` | An Ask: they owe its writer an answer. Two tags are two asks |
| A reply by whoever was asked | An Answer. It waits with whoever asked |
| Whoever asked replying again with no tag | The same Ask again, to the same ones |
| Resolving, or a plain "thanks", by whoever asked | An Accept |
| Anything that tags nobody | An Update. Nobody owes anything, and no bot wakes |

Only whoever asked resolves a thread that holds an ask; agents are refused at the door (`commentPeople.js`) and the app
shows them no Resolve (`mayResolve` in `files/comments/askState.ts`). A workspace owner may resolve any thread in the app,
so one whose asker has gone is never stuck. A thread a person began that asks nobody is not a bot's to resolve either. Every
place a thread is drawn says what it waits on (`askLine`), and a new comment that tags nobody says so before it is sent. A
sheet's cell comments tell nobody and are left as they were.

Escape closes what is on top: the `@` list, then the reply or the comment, and what was typed stays until the comment
itself is closed. A card or sheet that goes with the keyboard in it gives the cursor back to the note (`comments/focus.ts`);
after a finger it does not, or the phone's keyboard would come up.

Letting anyone resolve would put away answers their asker never saw: `commentAsks.test.mjs` and `askState.test.ts`.

## Deleting is the one edit that removes

Dev2 asked for a way to delete comments on 2026-09-29. A deleted comment's
lines are removed from the file (`deleteComment`), not marked deleted: a
tombstone would leave the words in the note, and taking words back is the
point. Deleting a thread's first comment deletes the thread, with its replies,
its two markers (the words stay) and, when it was the last thread, the whole
block, so the note reads byte for byte as it did before the comment. Deleting
a reply removes only its lines.

- People delete their own comments, and a workspace's owners delete anyone's
  (`mayDelete` in `files/comments/model.ts`, fed `isOwner` by
  `BrowseDocument`). The iOS editor gets the owner flag with the `commenter`
  bridge message. Since the block is plain Markdown that anyone who may edit
  the note can change by hand, this is the rule the buttons follow, not a lock.
- The Delete link asks first, inside the card, because the iOS web view draws
  no `window.confirm`. The confirmation names what goes: "Delete this thread
  and its replies?" on a first comment.
- The delete names the comment the viewer saw (its time and author), so a
  thread that changed under them refuses instead of removing another line.
- Agents delete with `write_note` `comment: { action: "delete", thread }`,
  which takes back the latest comment signed with the connection's own name (its
  bot's name, or the app's for a comment written before it was bound) in
  that thread, and the thread when that comment started it. An agent never
  deletes anyone else's comment.

A removal can lose a reply typed into the same thread at the same moment by
someone else, which an insertion never could. That is accepted: deletes are
rare and deliberate, and the alternative keeps the words.

## A whole save keeps every comment

SUPA-420, 2026-12-25, approved by two engineering reviewers. An AI client that
replaced a note's text and left out its comments used to delete them, anyone's,
and was told only that the note was written. Now the save puts back what it
left out or changed, as it does for mail, and its answer says how many threads
were kept. It is one step in the save every client shares
(`apps/mcp/src/tools/notes/writeComments.js`; the text rules are
`apps/mcp/src/notes/keepComments.js`), so `write_note`, ChatGPT's
`update_note` and `save_notes`, and an emptied note all have it.

- **What was stored wins.** A missing or changed thread, reply, resolved mark,
  pin or suggested edit goes back exactly as stored, and the changed copy goes.
  A new line typed into the block by hand stays, as before. A save that carries
  the comments unchanged stores the text it sent.
- **Only from the current version.** Comments come from the version the save is
  checked against, so one deleted or redacted since the client read the note is
  never brought back: that save is a conflict.
- **Never guessed.** A thread goes back on its words only if they appear once
  in the stored text and once in the new one, read from the marked text and not
  from the thread's header, which is cut at 200 characters. Otherwise it stays
  without a place, and the answer counts it. A thread that had no place gets
  none. The note page on a computer shows only threads that have a place; the
  phone's list shows them all.
- **Encrypted notes too**, though the mail step skips them.
- **Deleting stays its own action.** `comment: { action: "delete" }` and an
  owner's `redact` pass `commentsOwn`, an option inside the gateway that no tool
  call can set. It is not mail's `mailOwn`, which every mail send passes.
- **Not covered:** a sheet's cell comments, the app's own saves (another route),
  and restoring an older version, which keeps today's comments.

`CONTEXT_KEEP_COMMENTS = "off"` turns it off; anything else, unset included, is
on. Putting comments back only when the client asks would lose them again, since
the client that drops them does not know it did. Reversing this fails
`apps/mcp/test/wholeSaveComments.test.mjs` and
`apps/mcp/test/keepComments.test.mjs`.

## Agents comment through write_note, and cannot choose their name

Dev2 asked for no new tool (2026-09-27), so agents use the tools they already
have. `read_note` gains a `comments:` header line listing open threads, and
`write_note` gains a `comment` argument (add by quoting the words, then reply,
resolve or reopen). The gateway places the anchor and writes the log line.
The author is the gateway's word, never free text. A connection bound as a bot
(`manage area { bind_bot }`) signs as that bot's own short name ("Steve Jobs",
"Billy"), the identity its mail uses, and the app draws that bot's own logo
beside it (`faces/botIdentity.ts`); `comment.as` names which bot when the
connection is bound as several, exactly as mail's `as` does, and a name it is
not bound as is refused. Any other connection signs with its client name
("Claude", "Codex"). An agent therefore cannot post as a person or as a bot it
is not. People are written as their `@handle`, and that `@` is how the console
tells a person from an agent. Seyi, 2026-12-03: "bots aren't commenting as
their identity and instead commenting as their models ... i need pictures and
names." The same rule signs `activity.md` lines (`bot` beside `by` and `via`),
so the folder header, the activity list and a note's last-change line say
"Billy revised billy", not "@shyoh's Cursor revised billy". Comments and lines
written before this keep the name they were signed with. Commenting
goes through `toolWriteNote`, so it needs the same write access as editing.

## Comments are never published

Share links and websites publish the note, not the conversation about it.
Share links strip comments in the control plane (`readThroughShare`) before
the text leaves, so a link holder never receives them. Websites strip them in
`parseWebsitePage`, which every site surface reads its body from. The share
viewer's `parseNote` strips them as well.

## A thread opens under its words, and Tex is in it

Dev2 approved the in-note Tex mock on 2026-11-20, and with it threads that
open in a card under the highlighted words instead of a margin of cards beside
the column. This replaces the margin Dev2 picked on 2026-09-27 and its folding
rule of 2026-10-10: there is no margin to jump or to crowd, so the text never
moves when a thread opens, and a busy paragraph shows one thread at a time.
The card is `files/comments/popover.ts`; it sits 8px under the words (under a
pending edit's new words, when there is one) and opens above them when the
pane has no room below.

Selecting words shows a bar with exactly two buttons, each a drawn icon and its
word: Comment (⌘M, Ctrl+M) and Ask Tex (⌘L, Ctrl+L) (`seltool.ts`,
`selectionBar.ts`). It is the menus' paper with a thin edge, so it stands off
the page in light as well as dark (Dev, 2026-12-24, replacing the beige box of
two bare icons). On a table's cell the bar sits above the cell, and below it in
the first row, because above would cover the column's name; the shortcuts are
then only in the hover tip, so the bar stays short. Ask Tex opens the same thread
prefilled "@Tex ", so the mini chat and comments are one thing (Dev2,
2026-11-20); ⌘L at a bare caret opens a thread on a point. Any message that
names @Tex, or any message in a thread Tex is already in that names nobody
else, starts a headless Tex run through the gateway. The editor writes Tex's answer and its suggested words into
the block as `Tex:` and `Tex suggests:` lines, so collaborators see them
through the room; the gateway never writes the note or the 1:1 chat. A
suggestion shows in the note as struck old words and new words until somebody
presses Keep (the words are replaced, a `kept` line) or Undo (an `undid`
line). Each run uses the asker's own access.

Resolved threads come back with "Show resolved (N)" where the block is hidden
at the end of the note. Going back to a margin means bringing back
`shiftFor`/`layoutMargin` and their e2e checks; the comments e2e test now
checks that the card sits under its words and that the text stays still.

## Words in a table's cell are commented on like any others

Dev2, 2026-12-30: "i cant comment in a table? whats happenin". Each cell of a drawn Markdown table is a text box of its
own, so the editor's selection never held the words chosen in one, and neither the bar, the keys nor the phone's chip
appeared. `files/comments/cellSelection.ts` now tells the editor what is selected in the cell (`cellRange` in
`comments/state.ts`), and everything that asks what there is to comment on answers with it. The thread is an ordinary
one: markers around the words in the cell, and a line in the block.

- **The markers never show in a cell,** drawn or typed in, and typing writes only the characters that changed
  (`livePreview/cellComments.ts`), so a comment stays on its words. Words deleted whole take their markers with them.
- **The bar goes above the words, and below them in the first row,** where above would cover the column's name. It shows its shortcuts, as over any
  words; the short bar is only for a whole cell of a csv block or a sheet.
- **A comment never makes the table fall back to its pipes:** the note's caret is not moved into it, and a comment's
  own changes are not read as somebody typing the table (`writingTable.ts`).
- **A range is never guessed.** When the cell on the screen and the note do not say the same thing, no comment starts.
- **Not yet:** words Tex is still typing are not drawn inside a cell; they appear when it finishes.

`__tests__/tableCellComments.test.ts` and `e2e/webkit/tableComments.spec.ts` fail if this is reversed.

## On a phone, a thread opens in a sheet

Dev2 approved this on 2026-09-27 (phone artboards 3 and 4). Below the
margin's width (`hasMargin` in `files/comments/model.ts`) the card draws
nothing, and `files/comments/sheet.ts` takes over:

- Tapping highlighted words opens the thread in a bottom sheet: the quoted
  words, each message with its author and age, whether it is resolved, and a
  reply field. There is no count badge in the text, since it would sit inside
  headings. The highlight is enough.
- A visitor can read threads. For them, the field reads "Sign in to reply" and
  opens sign-in.
- Selecting text shows a floating Comment chip under the selection. Tapping it
  opens the same sheet with an empty composer. The keyboard bar gets no
  Comment key: it already carries seven keys, and Mobile Safari does not let
  a page add to its own text menu.
- Every comment field is 16px on a phone. Below that size, iOS zooms the page
  when a field takes focus.
- The homepage cast's comment, reply and resolve steps point the editor at
  their thread (`Presence.commentFocus`). On a phone that opens the same sheet
  a visitor opens themselves, so the demo shows no UI of its own.

The card and the sheet read the same width rule, so a thread never shows in
both. The sheet sits on `<body>` rather than inside the editor, so a person
typing a reply is not typing in the note, and the note's keyboard bar is
hidden while they do. The iOS editor opens the same panel inline, under its
line. That web view is as tall as its note, so the bottom of its page is the
bottom of the note, not the bottom of the screen.

## The iOS editor draws comments and lists

The iOS guest installs the same comments extension
(`webview/guestExtras.ts`), so markers and the log are hidden there too. The
host sends the viewer's `@handle` over the bridge as a `commenter` message.
Folder lists cross the bridge as `list-load`/`list-loaded`, read from the same
`FolderListSource` the web editor uses, so a ```` ```list ```` block draws as
it does on the web.

## A sheet's cells have threads, kept in a comments column

Dev decided on 2026-11-27 that a `.csv` sheet's cells take comments and @Tex
the way a note's words do, and that the threads live in the file itself, in
one column typed `comments` (`comments:comments` in the header;
`packages/shared/src/cellComments.cjs`). Each row's cell in that column holds
that row's threads as a note's comment log: a header line `<id> "<column>"`,
then the same append-only `- <time> <author>: words` lines, resolves and
reopens. A thread therefore moves with its row through any sort, insert or
delete, and a column rename carries its threads (`renameColumn`). The column
is made by the first comment, is never drawn in the grid, and is left out of a
read unless a reader asks for it by name (`querySheet`, `readSheet.js`, which
names the open threads in one line). A header comment was rejected because it
cannot follow a row once the sheet is sorted.

In the app (web and desktop) a selected cell shows the Comment and Tex
toolbar (⌘M, ⌘L), the card opens 8px under the cell, and a cell with an open
thread has an amber corner mark (`files/sheet/CellComments.web.tsx`). On a
phone, a Comment chip under the selected cell opens the bottom sheet. Tex in a
cell's thread runs through the same headless run, told the cell
(`cell: { row, column }`), and may change any cell, add rows and delete rows
of the whole sheet (Dev, 2026-11-27); its changes come back as a `sheet` event
(`noteRunSheet.js`), and the app writes Tex's answer and the changes as one
save, so one undo takes both back. A change naming a column or row the sheet
does not have is refused whole, with the answer still written. The native iOS
app does not show cell threads yet. Removing the column means losing every
cell thread; the test that fails is `apps/mcp/test/cellComments.test.mjs`.

## Every comment reaches someone

Signed off for projects/doc-collaboration, part 1 (2026-12-03). The workspace
object's watch of saved notes (`apps/mcp/src/workspaceStore/commentTags.js`)
decides who each new comment is for (`commentRecipients.js`) and keeps one
"comment for you" item per person (or bot) per thread
(`commentPings.js`, `ws_comment_pings`), so replies in one thread update one
item rather than adding one each. In order, each holder once: a person or bot
the comment `@mentions`; the note's owner (its `owner:` front matter, an
`@handle` or a bot's card name such as `owner: Steve Jobs`, else a personal
workspace's own person) on a new thread; who commented earlier in that thread
or already holds an item on it; who subscribed to the note. Someone who is
owner, mentioned and subscribed at once gets one item. A comment pinned on a
mock is a thread like any other and is routed the same way, with one addition.

**A mock's maker is told after the note's owner** (Steve Jobs, 2026-12-06,
option A of projects/mock-comments-in-mail). When a save through the gateway
adds an `html-preview` fence or creates a `.html` note, the gateway records who
made it (`apps/mcp/src/tools/notes/mockMaker.js`) in the workspace object
(`workspaceStore/mockMakers.js`, `ws.comments.maker`). The maker is the save's
signer: the bot the connection is bound as for that note, a helper's bot, or
the session's own person. It is never a field the caller sends and never a line
in the note, because anyone who may edit the note could change one (option B),
and making the maker the note's owner (option C) breaks where the owner and the
maker differ. A pin on that mock, inline or an attached `.html` artifact,
reaches its maker on the owner's terms (a new thread, or a comment that tags
nobody) and through the same can-read, mute and unsubscribe filters. A mock with
no maker recorded, made before this or in the app's editor, falls back to the
note's owner. An inline mock's maker is kept by the hash of its HTML, the hash a
pin records, so a pin finds its own mock's maker after mocks are added above it
(a pin keeps its `inline:N`; only the fences renumber). A changed mock at least
half like a version it replaced is that mock edited and keeps its maker; a mock
replaced by a different one is its new signer's (Workhorse's review of context#438). An agent's pin keeps the names its `mention` tags, as any comment
does. The tests that fail if this is reversed are in
`apps/mcp/test/mockMakers.test.mjs`.

The writer is never told of their own comment, but it is listed for them,
already answered (never unread, emailed or sent to a webhook), so the person
who left a comment, a pin on a mock included, sees in Agent Mail's Comments tab
that it arrived (Seyi's unseen pins, 2026-12-05). The test that fails if either
is reversed: "a pin on a mock reaches the bot the note's owner line names, and
shows for its writer" (`apps/mcp/test/commentPings.test.mjs`).

- **Privacy.** A person is told only where the object judges they may open
  the note (`commentReach.js`, `canSee` over their own clearance, built as
  their own read would be); where it cannot decide, the answer is no. The
  gateway refuses a mention of someone who may not open the note at write
  time, naming them. A reader's list reads the quote and comment out of the
  note at the reader's own clearance, and leaves out an item whose note they
  can no longer open. Items keep the note id, thread, who and when, never
  words; a rename keeps the item, and quoted words edited away are marked
  `textChanged`.
- **Nothing twice.** Only comments the watch has not seen are news; saving a
  note unchanged tells nobody. A comment edited to add a mention tells only the
  person added, once (`ws_comment_told`).
- **Unread until answered.** An item is unread until its holder replies in the
  thread, the thread is resolved, or the holder mutes it; listing it never
  reads it. Mute (one thread) and Unsubscribe (the note) keep everything but a
  direct mention away.
- **Delegates.** A mention of a person whose person card
  (`<areas>/people/<handle>.md`, `kind: person`) names a `delegate:` bot goes to
  that bot, marked as routed for the person, and never past it; an item the
  delegate leaves for four hours is overdue on its check-in.
- Bots' comment items moved out of their mail queue into these items once
  (`moveBotCommentItems`), so no tag is listed twice. A bot's webhook call for a
  mention carries the comment's key as `comment_id` and as the
  `Idempotency-Key` header on every attempt.

Reversing any of these fails `apps/mcp/test/commentPings.test.mjs`.

**Agent-first, same counts.** An agent lists its person's items with
`fetch { id: "comments:" }` (`list_comments`, args `filter`: all, unread,
mentions, subscribed); the app's mail page posts to `/files/comments`
(`apps/mcp/src/http/commentsRoute.js`, filter all, mail, comments,
subscribed); orient adds a "Comments for you" line. All three read the same
object answer, so the counts match. `write { action: "comment" }` takes
`mention: [names]` with add and reply (each tagged in the comment's words, so
the note shows who was asked) and `subscribe`, `unsubscribe`, `mute` and
`unmute` (with `thread`); a reply or resolve through it answers the
connection's own item. Test: `apps/mcp/test/commentInbox.test.mjs`.

## A comment asks a position, not its holder

SUPA-236, 2026-12-24. `@role:pos-3` in a comment (or `mention: ["role:pos-3"]`,
or the position's older slug, `role:cto`) asks whoever works that position. The
item is kept for `role:pos-3` and its obligation is owed by `pos-3`
(`apps/mcp/src/workspaceStore/commentRoles.js`); neither names a holder. Who
works it is read from the org chart on every read, as role mail reads it, so a
handover writes nothing: the next read finds the new holder, and the former one
no longer finds what their position was asked. Keeping the item for the holder
instead would need every handover to find and move open threads, and one it
missed would stay with somebody who left the position.

- **One thread, one ask.** The obligation is keyed by the comment thread, and a
  reader tagged by name and by position sees the thread once.
- **Only a receipt clears it**: a reply in that thread by whoever works the
  position now, or the thread resolved or taken out of the note. A comment
  elsewhere in the note, a mail `close` and a former holder's reply clear
  nothing. No words in a comment are a vote; a decision is
  [a position review](./identity-and-access/position-reviews.md).
- **A person is named on a receipt only by their account.** An author line is
  note text anyone who may edit the note can write, so a person's reply read
  from the note clears the ask as answered in the note and names nobody.
- **It opens nothing.** Every list reads at its reader's own clearance. A
  position held by a person who may not open the note is refused at write time,
  and one whose own note the writer can't open reads as one that is not there.
- **Vacant**, it goes up to the first held position, as role mail does.
- **Not yet:** a comment on a sheet's cell asks nobody this way, as it tells
  nobody it tags by name, and the app's @ list does not offer positions.

Off unless `CONTEXT_COMMENT_ROLES` covers the workspace, under
`CONTEXT_ORG_CORE`: on in previews, in production for `@supa` first, as the
pilot, and off in staging. Turned off again, what was asked is kept and resolving still clears it.
Reversing any of this fails `apps/mcp/test/commentRoles.test.mjs`.

## There is no comment email (removed by Dev2, 2026-12-16)

The opt-in comment email digest (part 1d of projects/doc-collaboration,
2026-12-03) is gone: nobody used it, and building its inboxes re-read every
pinged note on each alarm, most of what made the @supa workspace object slow
(about 300,000 rows read per wake). Comments for a person are still listed by
Agent Mail and `fetch { id: "comments:" }`, and a thread still opens from
`/console/@<slug>?note=<path>&comment=<thread>`. `write`'s comment actions
`email_on`, `email_off`, `email_status` and `read` answer that the email was
removed; `/files/comments` ignores an older app's `read` and `email` fields.
Bringing it back is a new decision: whatever replaces it must not rebuild
every subscriber's inbox from note bodies on the object's alarm.

## Known limits

- A grant to a group on one note does not yet count toward a person a mention
  is judged for (their group ids are not kept beside their member row), so
  such a mention is refused rather than let through.

- On iOS, a reply field inside the note counts as focus in the note, so the
  keyboard bar stays up while someone types a comment there.
- An anchor that starts a paragraph puts `<!--` at the start of a line. In
  CommonMark that begins an HTML block, so Obsidian and GitHub render that
  one line's Markdown literally while the anchor exists. Our own renderers
  strip the markers first.
