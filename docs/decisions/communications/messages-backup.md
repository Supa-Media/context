### The Mac backs up Messages into the person's bucket, as records, never as notes (owner, 2026-10-26)

_Part of [Communications](../communications.md)._

_The Rust Mac app, not yet released, does not back up: it reads Messages when asked ([messages-live](./messages-live.md)). This file describes the Electron app's backup, which goes on, and what is already kept._

The owner asked for it on 2026-10-26: the desktop app should copy the Messages
history that is already on the Mac into the person's own storage, index it
with our own index, be on by default, and let Tex answer "my sister texted me
about this". It reverses one line of
[live-not-copied](./live-not-copied.md): "iMessage for cloud AIs" was lost on
purpose there, and comes back here.

**Why this is not a contradiction of live-not-copied.** Mail, calendar and
chat have a live source an AI can ask at the moment it needs to. iMessage has
none: Apple offers no API, and the only copy a cloud AI can reach is one the
Mac sends. So the rule stays "read from the source when there is one", and
this is the case where there is not. What live-not-copied argued against still
holds: the backup is **not notes**. It never appears in the tree, in search
results for notes, on the live map or in the Inbox.

**What is kept, and where.** Records live under
`.context/messages/imessage/` in the personal workspace's bucket, the hidden
plumbing every export already includes. Four record kinds, one JSON object
per line: `message`, `reaction`, `chat` and `person`
(`packages/communications/src/backup.js` is the contract). A record is keyed
by its kind and id and a later one wins, so sending the same record twice is
harmless and an edit is just a newer record.

**The gateway keeps batches append-only.** `POST /messages/imessage/batch`
(`apps/mcp/src/communications/messagesBackup.js`) writes one object per group
a batch touches: `log/<yyyy>/<mm>/<batch>.jsonl` for messages and reactions by
the month they were sent, `log/chats/` and `log/people/`. `<batch>` starts with
the arrival time, and a reader folds by record key with the later one winning.
Nothing is read back to write, so two batches cannot race into a lost update.
Only the owner of a personal workspace on a private-tier write grant may post,
decided from the session before a store opens; an `@name` selector is refused,
so a batch can only land in the caller's own bucket. `messages` is a reserved
first segment and name for that reason (`apps/mcp/test/messagesBackup.test.mjs`).

**The index lives in the workspace's own tables object, and AIs reach it
through `search` and `fetch`.** `communications/textsIndex.js` folds the log
into `texts_records` and a full-text table there
([below](#the-macs-texts-index-and-the-replays-history-have-an-object-of-their-own-2027-01-01)),
and deleting the tables loses nothing. A row keeps the batch it
came from and is replaced only by a later one, so the write path, a catch-up
and a rebuild land on the same answer in any order. A batch the write path
could not index leaves a marker under `pending/` for the next read. AIs ask
with `search` `{ texts: true, with, since }` and `fetch texts:` /
`texts:<id>`: new arguments on the tools every client holds, with the three
tools behind them unlisted. The route gives them to the personal workspace's
owner on a private-tier connection only, and never to Tex answering a group
chat; every texts read marks the turn untrusted (`apps/mcp/test/texts.test.mjs`).

**Tex reaches them too, on a 1:1 turn** (owner, 2026-11-05: "if I say, look
at the thing this person sent me, it's able to find it"). The three tools are
unlisted, so the list a Tex turn starts from dropped them and Tex could not
read the backup at all. A Tex turn whose store is cleared for texts
(`store.texts`, the same rule as above, so never a group chat) is handed
`search_texts` and `read_texts` by name, shown as `search { texts: true }` and `fetch
texts:<id>`; bare `texts:` stays Tex's own history with the person. Dreams,
check-ins and Try it are not handed them. `apps/mcp/test/agentTexts.test.mjs`
fails if a 1:1 turn cannot find a text by who sent it.

**On by default, and nothing is read until the person grants Full Disk
Access by hand.** A fresh install has `messagesBackup: true`; a settings file
that says false stays false. macOS never lets an app ask for Full Disk Access,
so the first time the Mac app opens, a card ("Your texts, ready for Tex") says
the backup is on, names the masked account and the Mac, shows the two steps,
opens the right pane, and offers Turn off. It stays until the permission lands
or the backup is off; closing it hides it for that visit only. Settings ›
Messages holds the switch, the progress line and who reads the texts. The
console learns all of it through the bridge's `imessage` member, which reports
the backup since the import into notes was retired: a `backup` view of counts,
two times, the masked account and the Mac's name, rebuilt field by field in
the preload (`apps/desktop/test/consoleBridge/preloadContract.test.mjs`). A
Mac app from before the backup sends no view, and the page asks for an update
rather than drawing a switch that would do nothing
(`apps/mobile/__tests__/meetingsDesktop/messagesBackupSettings.test.ts`).

**The owner's picks (2026-10-26, from the boards):**

- An open form: one JSON line per message, readable without Context.
- Pictures and documents up to 25 MB are copied; videos are off.
- All history, newest first, so a text from a minute ago never waits behind
  ten years of backfill.
- A message deleted on the Mac stays in the backup; only an *unsent* message
  is removed (its record keeps no words and no files).
- Only the owner reads it: a private grant on the personal workspace. Never
  members, never a shared workspace, never Tex answering in a group chat.

**`chat.db` is the queue.** The boards described an outbox on disk; the build
has none. The Mac keeps one small cursor file (`messages-backup-cursor.json`
in the app's data folder): the newest ROWID sent, the oldest ROWID of history
sent, and the last edit/unsend time seen, plus digests of the chats and names
last sent. A pass reads past the cursor, uploads, and moves the cursor only
after the gateway answered `ok`. A crash, a sleep or a refusal leaves the
cursor where it was, and the next pass reads the same rows again. Nothing
copied from `chat.db` sits on the Mac waiting.

**Names come from the Mac's Contacts, for people in chats only.** The address
book is read in place with the same read-only `sqlite3` as `chat.db`, at
paths `isAllowedAddressBookPath` accepts, and only the handles that appear in
a conversation get a `person` record. A handle two contacts name differently
is sent unnamed.

**No Mac path leaves the Mac.** A file record carries the transfer name,
type and size, never `~/Library/Messages/Attachments/...`.

**Pictures and documents are copied by name, not by path.** A file record
also carries an `id`, the first 32 hex characters of a SHA-256 of Apple's id
for the file, and its bytes land at
`.context/messages/imessage/files/<folder>/<id>`, where `folder` is the same
digest of the message's id (`POST /messages/imessage/file/<folder>/<id>`,
refused on exactly the batch route's terms). The same file always lands on
the same key, so a retry overwrites itself. Every file is stored as
`application/octet-stream`; its real type stays text in the record. The Mac
reads only inside `~/Library/Messages/Attachments`, after following links,
copies no videos and nothing over 25 MB (the gateway holds the size limit
too), and walks files with a cursor of its own over `attachment` rows, new
ones first, a byte budget a pass, after the texts. A new file not yet on the
Mac is waited for for half an hour; an old one (Messages in iCloud keeps many
only in the cloud) is skipped, and the Mac never asks for it to download.

**"What's copied" is two switches, each its own walk.** Pictures and
documents (on) and videos (off, because they take most of the space) are set
in Settings › Messages and kept in the Mac app's settings. Each kind walks
`attachment` with positions of its own in the cursor, so a switch turned off
for a month picks up where it stopped when turned back on and misses nothing;
the two share one byte budget a pass and one count of bytes sent, which the
page shows as "1.4 GB so far". The page reaches them through the bridge's
optional `imessage.setFiles`, two booleans rebuilt on both sides of the IPC
(`apps/desktop/test/consoleBridge/ipcCensus.test.mjs`); a Mac app without it
is asked to update rather than shown switches that would do nothing.

**An unsend takes back what was already copied.** A batch carrying an unsent
message deletes every file under that message's folder and rewrites the
month's log objects that arrived from an hour before it was sent onwards,
dropping its earlier lines and keeping every other line. Both finish before
the batch is answered `ok`, so a failure is a refusal the Mac sends again.

**A copy is the backup as it is kept, not a rendering of it** (owner,
2026-10-27, replacing the Markdown transcripts of 2026-10-26: "we don't need
to save as markdown, can we just save it as the native format it saves in?").
Both downloads write the log's JSON-lines objects and the files at the paths
they have under `.context/messages/imessage/`: `log/<yyyy>/<mm>/…jsonl`,
`log/chats/…`, `log/people/…` and `files/<folder>/<id>`
(`copyPathOf` in `packages/communications/src/backupLog.js`, which copies
only keys inside the log made of plain segments). What the person takes home
reads the same as what the bucket holds, so the record contract
(`backup.js`) documents both, and a later record with the same key wins in
either. A transcript would be a second format to keep in step and a lossy
one.

**The texts leave with Download as folders.** The owner's whole-workspace
download carries the log under `Messages/log/` (`Messages (backup)/` when
they already have a folder of that name). The log is read a page at a time by
key (`messagesExport.readLogForExport`, owner only, an empty page for anyone
else), and a log that cannot be read to the end puts nothing in and says so.
Pictures are not carried: an archive the browser holds in memory, read
through action answers capped well under their size, cannot take them.

**Download messages, with the pictures, is the Mac app's.** It reads the
backup back through the gateway, on exactly the terms that let it write
(`messagesBackupRefusal`): `GET /messages/imessage/log?after=<key>` answers a
page of the log by the same pager the console uses
(`packages/communications/src/backupLog.js`), and
`GET /messages/imessage/file/<folder>/<id>` one file's bytes, as an
attachment of no type a browser runs, or 404 once an unsend took it back.
Only those two are GETs; every other path under the backup still wants a
POST. Settings › Messages › Your copy asks the Mac app over the bridge's
optional `imessage.download` (`apps/desktop/src/main/messagesDownload.ts`):
it reads the whole log before writing anything, fetches every file a live
message holds (the fold decides, so an unsent message's are not asked for),
and writes into a new folder in Downloads (`Messages backup <date>`, never
one that exists), checking every path stays inside it, then shows it in
Finder. A file the bucket does not hold is counted, not written. The console is told
counts and a closed code only, never where the folder is. Off the Mac app the
row says the texts are in Download as folders.

**Delete the backup is the owner's, asked twice, and goes in full.** A bold
red line on Settings › Messages, pressed twice, records the ask in the audit
trail under the owner's name (`messagesExport.deleteBackup`) and erases every
key under `.context/messages/imessage/` (the log, the files, the index's
markers) a page at a time by key, so a store that keeps a deleted key as a
marker is passed over rather than looped on; a page that fails is tried again
later, never left half done in silence. The texts index goes last,
because it is rebuilt from those keys. On the Mac
app, this Mac's backup is turned off and its cursor started over first
(`imessage.forget`), so turning it on again copies everything again rather
than only what came after; anywhere else, the second ask says a Mac still
backing up goes on copying new texts. Nothing else under `.context/` is
touched.

**Who reads them is a history kept beside the backup, of who and what kind,
never what.** Each search, list or read of the texts by an AI client, and the
first page of each download (the Mac app's, or the owner's Download as
folders, shown as "You"), writes one small record under
`.context/messages/imessage/reads/<yyyy>/<mm>/` (`backupReads.js`): the
client's name as it registered, cleaned to one plain line, a kind from a
closed set (searched, listed, read, downloaded) and when. No query, no
conversation, no person texted. It lives in the person's own bucket rather
than the control plane, for the reason usage counters carry no query: what a
person's AIs read is theirs. It sits under the backup, so Delete the backup
takes it too. A read that cannot be written down is still answered; a
refused read writes nothing. Settings › Messages lists the newest five from
the last two months, for the owner only (`messagesExport.recentReads`).

**What a simplification would cost.** Writing the backup as notes puts years
of texts into note search and the tree, which is what live-not-copied removed.
Moving the cursor before the gateway answers loses messages silently on the
first failed upload. Sending the whole address book sends people who never
texted this Mac. Letting members or group-chat Tex read it hands one
person's texts to everyone in a room.

**The tests that fail if it is reversed.**
`apps/desktop/test/messagesBackup.test.mjs` (cursor only after success,
unsent keeps nothing, no stored path, new texts before history, names only for
chat members) and `messagesBackupSqlite.test.mjs` (real SQLite, old and new
schemas, Full Disk Access first); `packages/communications/test/backup.test.mjs`
(the record contract); `apps/mcp/test/messagesBackupFiles.test.mjs` (who may
post a file, the size limit, an unsend taking back words and files) and the
`files:` checks in `messagesBackup.test.mjs` (no videos, no path outside
Attachments, waiting only for new files, the byte budget);
`apps/mcp/test/messagesBackupRead.test.mjs` (reads refused as writes are,
the whole log, a taken-back file not found);
`apps/convex/__tests__/messagesBackup/messagesExport.test.ts` (owner only, every
page, never outside the log; Delete the backup erases every page and nothing
else, and empties the index), `apps/mobile/__tests__/messagesDownload.test.ts`
(a short log puts nothing in unsaid, only log keys copied), `backupCopy.test.mjs`,
`backupReads.test.mjs` and the read test in `apps/mcp/test/texts.test.mjs`
(who and what kind, never what; one read per download; none for a refusal),
and
`apps/desktop/test/messagesDownload.test.mjs` (nothing written before the
log is read, objects as kept, no unsent files, a new folder, no path outside it).

**A text's words are read by its exact layout, or not at all (2026-12-24).**
macOS 13 and later keep most texts only in `attributedBody`. The first reader
looked for anything shaped like a length after the class name, took the type
tag `+` for a one-letter text, and backed those texts up as "+". Its tests
passed because their made-up blobs had no tag. The reader now follows the
layout the archiver writes and answers nothing when a blob does not match
(`apps/desktop/test/imessageAttributedBody.test.mjs`). `TEXT_READING` in the
backup's cursor makes each Mac send its texts once more, without the files, and
the later record replaces the wrong one. Raise it again only for a mistake that
is already in people's copies.

### The Mac's texts index and the replay's history have an object of their own (2027-01-01)

Both tables were in the per-context search database on D1, which the control plane set up and whose token rode on
every binding. New workspaces stopped getting one on 2026-12-31 (SUPA-93), so they had no texts index and no replay
past a week, and a self-hosted gateway never had either.

They are now in one SQLite Durable Object per workspace, `tables:<workspaceId>` (`apps/mcp/src/workspaceTables.js`):

- **An object of its own, holding nothing else.** It is an instance of `SearchStore`'s class under another name, so no
  deployment needs a new binding. It holds no note text, and the instance that does (`search:<workspaceId>`) refuses
  these operations, so the gateway's own statements can only reach these tables.
- **The texts are read again from the log**, the conversations and names first, a few objects before an answer and more
  behind it, saying so until they are all in.
- **The replay's mirrored lines are carried over once** (`apps/mcp/src/history/fromOldDatabase.js`). A change made in the
  app is written to `activity.md` alone, so once its line falls off the file only the old database says it. Lines come
  over behind the next change or before the next replay, which says it is short until they have. Everything else is
  rebuilt from the bucket. **The old databases must not be deleted for a workspace whose lines have not come over.**
- **It is erased with what it came from.** Deleting a workspace wipes it beside the search copy and closes it, so a late
  write lands nowhere. Deleting the Messages backup empties the texts alone, through a door of its own with the same two
  proofs, tried six times over about half an hour and then logged (`messages_backup_erase_failed`). The old database is
  emptied on every try too, until it is gone. Rolling Convex back past this and leaving the gateway forward would erase only the
  old one: roll both back, or neither.

A workspace kept on a person's computer writes none here. One moved there keeps what was written before the move, as its
old database and its cloud backup already did.
Tests: `apps/mcp/test/workspaceTables.test.mjs`, `texts.test.mjs`, `historyRoute.test.mjs`, `historyFromOldDatabase.test.mjs`,
`apps/convex/__tests__/messagesBackup/messagesExport.test.ts`.
