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

Selecting words shows a toolbar with exactly two icons: Comment (⌘M, Ctrl+M)
and Tex (⌘L, Ctrl+L) (`seltool.ts`). The Tex icon opens the same thread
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

## Comment email is a digest, opt-in and quiet at night

Part 1d of projects/doc-collaboration (2026-12-03). A person can have their
comments for them emailed, per workspace; it is **off until they turn it
on**, through `write { action: "comment", comment: { action: "email_on" |
"email_off" | "email_status", time_zone? } }` or the app's `/files/comments`
(`email: {enabled, timeZone}`). The workspace object keeps the setting and
the clock (`apps/mcp/src/workspaceStore/commentEmail.js`) and wakes on its own
alarm, the one its routines and index builds already share; nothing new is
scheduled anywhere else.

- **At most one email per 4 hours**, a burst settling 10 minutes first, plus
  **one end-of-day roundup** at 8:30 PM local that recalls the day's items
  still unread.
- **Nothing from 9 PM to 8 AM** in the person's zone: what arrives then waits
  for the morning. The zone is the one they gave, else their account's (asked
  of the control plane before the first email), else America/New_York.
- **Only unread, never twice.** An item answered, muted, or read in the app
  (`/files/comments` `read: {path, thread?}`, or `comment` action `read`) is
  left out; an item mailed once is not mailed again except in that day's
  roundup. Reading does not answer the item: the inbox's unread count is still
  "until answered".
- **Quoted only where they can still open it.** The email is the person's
  inbox re-read at send time at their own clearance (`personSees`); a note
  they can no longer open is left out entirely, title and words.
- **Link-only.** Each item links to the note at the comment
  (`/console/@<slug>?note=<path>&comment=<thread>`); replies to the email are
  not read. The footer has two signed one-tap links,
  `<gateway>/comments/email?l=<token>` (`commentEmailLinks.js`): turn the
  email off, and mute that thread. A GET shows one button and changes nothing,
  because mail scanners open links; the POST, or the mail client's one-click
  unsubscribe (RFC 8058, `List-Unsubscribe-Post`), makes the change. The token
  is an HMAC under a key derived from the gateway's secret, and the object
  refuses one signed for another workspace.
- **Subject**: "N comments on <note>" or "N comments on M notes".
- **Sent the way other mail is.** The object composes the email and the
  control plane sends it through Resend (`POST /gateway/comments/email`,
  `apps/convex/functions/commentEmail.ts`), to the account's verified address,
  only while the account is a member of the workspace, at most 8 a day per
  member per workspace, keeping none of the words. `COMMENT_EMAIL_FROM` sets
  the sender. Without `PUBLIC_ORIGIN` and `APP_ORIGIN` the gateway sends none,
  since it has no links to put in one.
- **One email, even when the answer is lost** (2026-12-06, Pass 21 Q3). Each
  email carries a key made from its person, kind and items (`emailKey`),
  passed to Resend as its `Idempotency-Key`. A send that timed out after
  Resend took it is retried 30 minutes later with the same items, so the
  same key, and Resend answers with the first send instead of a second
  email. A person the control plane will not mail (`no_recipient`: not a
  member, or no verified address) has the digest switched off, not retried
  every half hour. A save that tells more than 20 people logs
  `comment_items_capped`.

Reversing any of these fails `apps/mcp/test/commentEmail.test.mjs` or
`apps/convex/__tests__/commentEmail.test.ts`.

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
