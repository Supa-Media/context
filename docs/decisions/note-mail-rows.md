# Agent Mail's rows: one per message and thread, written from the note (2026-12-22)

Decided by the owner, 2026-12-22 (SUPA-292), on storing mail: "shouldnt it just be a row per message, and then have a
thread id, attached note id, and other things that help with quick sorting". Approved to build the same day.

## What was wrong

Mail is a block at the end of a note, and that stays. But every list of it was worked out again on each read: the
mail page read up to 500 mail notes' summaries, threads were derived from a whole note each time, a bot could not open
one thread without the whole note, and the page asked again every two minutes. A busy workspace held about 840 mail
notes and gained about 240 threads a day; the largest chat was over 500 KB.

## The decision

- **The note is the record.** Mail is written only through `write action mail`, as before. Nothing writes a row
  directly, and the rows can always be rebuilt from the notes.
- **Rows beside the notes**, in the workspace's own object (`apps/mcp/src/workspaceStore/mailRows/schema.js`): one per
  message, one per thread, one per note and side for listing chats, the words for search, and what each person last
  saw. They are written in the same step as the note's bytes (`texObjects` `onPut`), so they commit with it.
- **Every read is a page.** At most 50 items and a `next`. A note the reader may not see is dropped before anything is
  counted or a cursor is made, so no count can hint that it exists.
- **A live update never carries words.** It says which thread changed; the page asks for it through a read, where
  access is checked.
- **People and bots use the same reads and the same actions.**

## The parts, and the only places they meet

`workspaceStore/mailRows/`: `writer.js` (rows from the note, the fill and the repair), `reads.js` (the five reads, the chat a note is in, and
the ask counts), `live.js` and `seen.js` (the socket and what a person last saw), joined in `index.js`. They call each
other only through `seams.js` (`changed`, `visibleNotes`) and `reads.js` `askCounts`. `seed.js` fills the rows with
made-up mail at ten times today's size, which every part tests and times against. This repository is public: no real
mail is ever a fixture.

## How the rows are written (`writer.js`)

- **In the save's own step.** `texObjects` `onPut` calls the writer with no `await` between the note's bytes and its
  rows, so both land or neither does. A send is nearly always lines added at the end of the mail block: a hash of the
  block as it was says so, and only the new lines are written. Any other change compares the note's rows with its text.
- **A failed row never fails a save.** The note is kept in `ws_mail_fill` and read again on the object's alarm, waiting
  four times longer after each of six tries; until then its `etag` in `ws_mail_notes` is empty, so a reader knows.
- **Mail already in the notes is filled in small shares** on the alarm: at most 512 KB or 25 notes a run, one note held
  at a time, a second apart. The archive ran out of memory on 2026-12-05 by holding many notes at once
  ([note-mail](./note-mail.md)). A note over 8 MB keeps no rows, and the check names it.
- **Archived mail stays in its chat.** Lines in `archive/mail-<yyyy>-<mm>/<path>` keep the live note's id, with
  `archived` the copy's id, and their threads are closed. A line in several places is one row: the live note's if it is
  there, else the newest copy's. A live thread keeps its short id when an archived one has the same, and the archived one
  takes its opener's time after a `~`.
- **The check** (`check.js`, `ws.mailrows.check`, an owner's) works every row out again from the notes with
  `threadsOf`, the function bots read threads by, and names each difference by id and field, never by a word of mail.
  Any difference stops the launch. It reads and never repairs.
- **Turned off, the rows are dropped** (what people have seen is kept). Nothing would reach them while off, so a note
  erased then would leave its words behind, and turning them on again would trust rows that had missed saves.

Timed in the Workers runtime on 840 made-up notes with 28,600 messages: the fill took 35 runs, a send wrote its rows and
its note in about 3 ms (23 ms in a note of 1,200 messages), and the check found no difference.

## What a read answers, and what it costs

Five reads (`mailRows/reads.js`): chats, a chat's threads, one thread, asks and search. The app sends them to
`POST /files/mail` as `{ask, …}`; bots reach the same ones through `fetch <note> { mail: "threads" | "<thread id>" |
"new" }`, `search { mail: true }` and `project_authority owed` (`mail/rowsRead.js` is the one way in for both).

- **A list is walked off an index already in its order, and stops when the page is full** (`mailRows/walk.js`). A note
  the reader may not see is stepped over and the walk goes on, so a short page always means the end. Measured at ten
  times today's mail: a page of threads, messages or hits reads about its fifty rows, a page of chats about nine small
  rows a chat, and none reads more because the workspace is bigger.
- **A quiet thread is closed at read time.** Rows are stored as if no time passes, so open threads are looked for in the
  last day only, and `closed_count` is the note's total less those and less any in an archive copy the reader can't see.
- **A page of chats looks each note up once.** A workspace object does one thing at a time, so what a list costs is what
  every other reader waits. On mail shaped like a real workspace's (1,200 notes, 33,000 messages) one Inbox read ran 2,411
  statements, mostly the same few hundred notes found again; it runs 1,021. What was found is kept for that one answer
  and never for the next: an answer kept longer could outlive a change to who may see a note.
- **An ask goes with its line.** A mail ask whose thread is no longer in its note is left out of Asks and its counts,
  and is back if the line is. Its ledger row stays open: the read decides, so an undo loses nothing. Only where the
  note's rows are whole (`writer.js` `whole`): while they are filled or behind, a missing thread proves nothing.
- **Several chats' threads can be read at once**, `threads { chats: [up to ten] }`, for what the page fetches ahead: each
  entry is that chat's first page as its own ask answers it, and costs the same rows. What it saves is the trips to a
  busy object. A hidden chat and a missing one are both `found: false`.
- **Asks is everything that waits, and agrees with the threads** (Seyi, 2026-12-22: "its like we arent showing the full
  list of asks"; `mailRows/asks.js`, `waits.js`). It is every open row of the obligations ledger, with every rule `owed`
  has, and every mail thread that says it waits on the reader, a direct or the team and has no row there: the ledger never
  opened one for mail sent by handle, to a position with no assistant to route it, or from before it was kept. Each ask is
  listed once, and a wait that ended by itself is out. The page, the rail's number and the live count are one set. The
  counts walk one narrow index of open asks and one of open waits, never what was answered.
- **Rows an older reading left waiting are read again once** (SUPA-459, 2026-12-25). A save rewrites a thread's row only
  when it changes it, so when settled notes stopped making a thread wait, each live note with a waiting thread is read
  once more, in the fill's shares (`rule:settled` in `ws_mail_fill`), and nobody is told. Without it those asks stay
  listed until someone writes in the thread. Tested by `mailRowsWriter.test.mjs`.
- **A chat is with its parties, not with everyone who ever signed a line** (`mailRows/chats.js`). A pair is its two named
  sides. In any other note an app or a one-off helper (no card, no position) is marked `kind: "app"` and counted as
  nobody, and whoever left the note's mail (`gone` on the note's row) is dropped. A bot is called by the name on its card.
- **One conversation is one chat, whichever note it was written in** (`mailRows/sameChat.js`). Two sides may have mail in
  each other's bot folder, in the note for two bot names and in the note for two positions. Where both hold a position it
  is the positions' chat (`pos-1--pos-2`), listed once at its newest, its threads and counts from every one of those notes
  the reader may see. The key comes from the note's place, the org chart and the bot cards, never from which other notes
  exist, so it hints at none. Rows keep the key they were written with, because the chart changes; every read and live
  frame answers the shown key, and a key from before still opens the chat. A bot that holds several positions keeps mail
  that names none with the one that reports to the other side, else its lowest numbered: taking a second position once
  split a bot's older mail off as a chat of its own. Mail to its other position is its own chat, and says which it is.
- **Every answer that names a chat says who it is with and what it is called** (`mailRows/chatSides.js` `headOf`): a row of
  the list, a search hit, an ask and an open thread all carry `title` and `with`, so nothing is named from a chat's key.
  A chat of two sides has no `title`: a pair, or the note a person or a bot keeps in one bot's own folder. A chat that
  has one is called by it.
- **An ask from a page is called by the page's title**, and names who wrote it when it was a comment: the ask keeps only a
  hash of that comment, made again from the page to find it. An ask made from a line of the page, and a project assigned
  to a person (`key: "assignee"`), have no writer kept, so `from` is null rather than a guess.
- **Search names only who can be written to**: positions, people and bots with a card. An app, a one-off helper and a bot
  that is gone are left out, and `bot-<name>` in an older note is that bot. A reader who can't
  open a bot's position is offered the bot by its own name.
- **Inbox is one-to-one mail.** A note with more than two parties is Team's, except while a thread still open in it waits
  on the reader or was sent to them by name. A chat is under "Your people" only when its one other party is one of them.
- **"Your people" are bosses, peers and directs, read from the org chart** (Dev, 2026-12-23: "instead of directs, we should
  show peoples peers, and bosses as well"; `mailRows/yourPeople.js`). A boss is the nearest held position above one of
  the reader's; a peer reports straight to the same position; somebody who is two of these is a direct first, then a
  boss. A vacant position and one Tex holds are nobody's boss or peer. All of them are on the Inbox's first page, with
  mail or without, and one whose position the reader can't open is not said. An older app reads the two new sections as
  "others".
- **Pinned chats are kept per person in the workspace's object** (Dev, 2026-12-23; `mailRows/pins.js`, `ws_mail_pins`),
  not on the device and not in Convex, so they are the same everywhere that person signs in. Any chat they can see can
  be pinned, in the order they pinned. A pin is only a chat's key: it grants nothing, each read judges the
  chat again, and one hidden from them is left out but kept. Keys the org chart has since renamed are read as today's.
  The page pins with the act `pin`, an assistant with `manage mail_pins`; a change is told only to that person's own
  devices. Turning the rows off keeps them, as it does the read marks.
- **A section is a pin with a name** (Dev, 2026-12-24, the drawing "Sections"): the same row with `section` set, so a chat
  is pinned, or in one section, or neither, and a section is there only while a chat is in it. Nothing has to be made,
  emptied or deleted. A name is one line of 40 letters at most, and the same name in other letters is the same section.
  Pins and sections together hold 100 chats. The list answers them all under `pinned`, a section's with its name as
  `filed`, so an app that doesn't know sections shows those chats as pinned.
- **Two judges, and the second refuses instead of trimming.** The object judges each note before it counts. The
  gateway judges every note the answer drew on again; if they disagree, which only a rule changing that moment can
  cause, the whole answer is refused as busy. Dropping rows there would leave counts and a cursor that hint at them.
- **A bot's read by a note's path is answered only from rows made from the note as it is now.** Otherwise the note
  itself is read, so new mail is never missed because the rows were behind.

## The page updates itself

`GET /presence/mail` (`live/mailSocketRoute.js`) is a hibernating socket on the workspace's object, opened with a one-use
ticket. Its frames are `{t:"mail", chat, thread, at, what}` and `{t:"asks", counts}` (`packages/shared/src/mailFrames.cjs`),
built field by field so a caller cannot slip words in.

- **The reader is judged again before every frame**, from the live rules and membership, never once at the open. Access
  taken away while someone is connected stops their frames at once, and someone removed has the socket closed.
- **A busy workspace is read at a pace, not at every change** (2026-12-24). A page in front read its lists again for each
  frame, so one to three pages sent 3,704 requests in 137 minutes, and counting each open page's asks once a second took
  7 to 8% of the workspace's computing in two profiles. The first change after a quiet spell is still read at once. After
  that a list is read again at most every 10 seconds (`LIVE_REST_MS`), and asks are counted at most every 10
  (`ASKS_REST_MS`). A new line in the thread on screen, and what the reader does, never wait.
- **Read and unread follow the person** (`mailRows/seen.js`): one mark per person and thread, plus one for "all". A mark
  only moves forward, never past now, and is told only to that person's own devices. Guests keep none.
- **Mark as unread is a row of its own, never a mark moved back** (Dev, 2026-12-24): `unread:<thread>` in the same table.
  Moving the mark back would call unread only what somebody else wrote last, and the mark for "all" would hide it. The
  thread is unread whoever wrote last, until its reader reads it or marks everything read, and one person keeps 200 at
  most. The page sends `{ seen: thread, unread: true }`; an assistant uses `manage mail_pins` with `mark_unread`.
- **Mute hides news and never a question** (Dev, 2026-12-24, boards 11 and 13; `mailRows/mute.js`). A muted topic or chat
  never shows as unread for the person who muted it and is in no unread number, whoever writes. It stays in its list, and
  an ask that waits on them shows there and in Needs you as before, so nobody goes unanswered because of it. Nobody else
  is told. It is a row beside the read marks (`mute:<thread>`, `mute-chat:<chat>`), which marking everything read leaves.
  The page sends `{ mute: { thread | chat, on } }`; an assistant uses `manage mail_pins` with `mute` and `unmute`.
  Of Mute and Mark as unread the later one counts: muting ends the marks they made before it.
  Reversing it fails `apps/mcp/test/mailMute.test.mjs`.
- **Remind me later is kept per person, and settles nothing** (Dev, 2026-12-24: "remind me later is good";
  `mailRows/later.js`, `ws_mail_later`). An ask put off leaves the reader's "Waiting on you" and its count until its time,
  then is back by itself: nothing runs, the row has only passed. One asked again since is back at once. Only an ask that
  waits on them now can be put off, a year at most, and nobody else is told. An agent's list still has it, so no bot
  reads a put-off ask as settled. The page sends `{ later: { asks, until } }`; an assistant uses `manage asks` op `later`.
- **Any open topic can be put aside, whoever it waits on, for the reader alone** (Dev2, 2026-12-30, choosing "Yes, on every
  open row": the keys came and went with whose turn it was, which read as a fault). Two ways, in the same table under
  `thread-<thread>`: until a time, or archived until somebody writes in it. Archived, it is listed with the reader's done
  ones and says what still stands ("Archived. Waiting on Mr Beast"); it is open for everybody else, nobody is told, and an
  ask in it that waits on the reader stays in Needs you, so archiving never loses one. Put off, it stays in Open and says
  when it is back, and is unread from then until it is read. Any message since ends either; time alone does
  not, so a long reminder outlives its topic's move to the archive. The page sends `{ later: { threads, until, shown } }`,
  with `until` a time, `"reply"` or null, and `shown` when the last message on screen was sent: one that landed since is
  not put aside unseen. Only the page's own reads show any of it (`page` in `mail/rowsRead.js`); an assistant uses `manage mail_pins` with
  `later`, `archive` and `bring_back`, and its own lists don't change. Reversing it fails `apps/mcp/test/mailAside.test.mjs`
  and `apps/mobile/__tests__/agentMail/aside.test.ts`.
- **A chat's done topics can be searched** (the approved drawing, 2026-12-24): `threads { chat, closed, q }` keeps to the
  threads whose topic or messages hold the words, as search finds them (`threadsWith`). A message moved to a copy the reader may not
  see finds nothing. Reversing it fails `apps/mcp/test/mailRowsReads.test.mjs`.
- **A chat says how many of its open threads are not read** (Dev, 2026-12-23): `unread_count` beside `unread`, up to 100, shown
  as a plain number at the end of its row. Closed threads count for nothing, in the number, the bold name or the "closed"
  line (Dev, the same day, on a chat whose 11 were all closed: "the 11 number is wild"): a closed thread needs nothing
  from the reader. Threads the reader may not see are never counted.
- **In the chat list bold means unread, and nothing else** (Seyi, 2026-12-25: a read chat turned bold when pressed, which
  "makes it feel like its unread"). The open chat has the highlighter alone, and a late one its clock alone. Reversing it
  fails `apps/mobile/__tests__/agentMail/boldMeansUnread.test.ts`.

## What a person may do from the page

`POST /files/mail` takes one act a body: `start`, `reply`, `close`, `hand`, `rename`, `seen`, `pin`, `mute`, `later`, `closeAsks` or `answerAsk`
(`live/mailActRoute.js`). Each
write goes through `write action mail`, the path a bot uses, so the note stays the record. Who is acting comes from the
session and never from the body.

- **A person renames a thread they are part of**, by its id. Every other thread, such as one between two bots, is refused.
  Closing one is open to anybody who may edit its note (below).
- **Handing a topic over is a new topic and a close, not a move** (Dev, 2026-12-24, board 13; `live/mailHand.js`). Whoever
  takes it gets a topic of the same name with a link to the whole of the old one, and the old one closes saying who has
  it and where, so whoever asked there is told. Mail between two sides stays between two sides, and no line moves from
  one note to another. The new topic goes first, so a refusal changes nothing. A topic the team can't read is not handed
  over, since a link opens nothing, and a new one in a private bot's mail is handed over but never named in the old
  topic, which the team reads. An assistant does the same with `write action mail`: a new topic, then a close with
  `reason` and `where`. Reversing it fails `apps/mcp/test/mailHand.test.mjs`.
- **A new thread needs a subject and a message, from people and bots alike.** This replaces the older rule that named a
  thread after its first words. A reply needs no subject, and Tex's own chat is exempt.
- **A reply to a thread that has moved to the archive opens a new one** with the old subject, instead of being refused
  (`tools/notes/mailArchived.js`). The archive is read as the sender, so a thread they may not see answers as a missing one.

All of it, the subject rule included, waits on `CONTEXT_MAIL_ROWS`.

## Whoever may edit the note may close its asks (Seyi, 2026-12-22)

Since 2026-12-27 only whoever asked closes an open ask ([four messages](./note-mail-four-messages.md)). What follows is the
rule before it, which still holds for a thread that asks nobody.

Decided by the owner, 2026-12-22, 10:56 PM ET: "I don't think we should have like access rules, hard rules in the MCP
stopping asks from being closed. Like, it should be like as easy to edit like a regular note, like everyone can see it,
right? And you can just mark something as done." This replaces the rule of 2026-12-16, for closes, that only whoever
owes or handles an obligation clears it, and the one above that a person closed only threads they were in.

- **The right to close is the right to edit.** Whoever may write the note an ask lives in may close it, whoever owes it:
  a bot its own ask, a superior one put to somebody by their direct, an executive assistant any across the org. No power
  is asked for. Someone who may only read the note is refused, as they are for any edit: that is the workspace's
  privacy, and it stays. An ask in a note the caller may not see answers as one that is not there.
- **The record keeps it honest.** Every close writes one receipt with who closed it, for whom where that is somebody
  else, why, and the power or rule it says it acted under. A close with no reason is refused.
- **The asker is told at once.** A mail ask gets a close line with the reason, and the bot that asked is woken once to
  read it. An ask in a page's comment gets the reason as a reply there, and the comment is not resolved.
- **Many at once cost what one does.** Each note is read and saved once with every line it gets, the receipts are one call,
  and an asking bot is woken once a note. One save a line took ten seconds for fifty asks in one note.
- **A close can be fought.** The asker, or anyone else who may edit the note, can open it again.
- **What a close is not.** A review still needs a decision, and a project's pinned step still clears only as its sheet
  moves on, so neither is closed here. Where somebody else still owes an answer in the same thread, the line written is a
  quiet one, and theirs stays open.
- **A closed ask stays out of Asks.** That thread still says it waits, so the list matches each wait against the settled
  asks of the same person or position in it; asked again, or opened again, it is back (`mailRows/asks.js` `settledIn`).
- **A close is offered only where one would be taken.** `may_close` on a thread follows the right to edit its note, by the
  check the act itself uses (`asks/mayEdit.js`), and is false once the thread is closed.
- **On the page** each row has Answer and Close (`packages/mail/screens/app/parts/AskRow.tsx`): a close asks for its reason under the row
  and says who reads it. A review and a pinned step have neither.
- **One act** (`asks/closeAsks.js`) serves the page, a bot's tool and standing rules, for one ask or fifty. It writes the
  line first, through the tools a bot uses, and the receipt second, so a note that can't be written closes nothing.
- **A workspace may narrow this with a policy of its own**, read and judged in one place (`asks/askPolicy.js`). With no
  policy, or one that is not enforced, everything above holds.

`apps/mcp/test/closeAsks.test.mjs` fails if any of this is reversed.

## The asks policy is a note, and approvals are its own kind of ask (Seyi, 2026-12-22)

Seyi: "we should make ask policies a first party thing as well with enforcable fields". The right to close stays the
right to edit; what narrows it is the workspace's own note, `organization/policies/company/asks.md` (front matter
`policy: asks`), read on every act as the mail policy is. Nothing about who may close is written in code.

- **No note, no limits.** With no such note, or one whose `enforced` is anything but `true`, nothing is refused; an
  unenforced one logs `ask_policy_would_refuse`. The write check on the ask's note holds under any setting.
- **The settings.** `who_can_close`, `who_can_reopen` and `approvals_closed_by` each list `editors`, `asker`,
  `person_asked`, `managers` or `assistants`. `reason_required` and `left_for_you_needs_reason` are true or false. A
  misspelled `approvals_closed_by` falls back to the person asked and the asker, never to everyone.
- **An approval** is an ask that wants a yes before something goes ahead. The sender marks it (`mail.approval: true`),
  kept as `[approval]` at the start of its text, after the topic; a formal review is one with no marking. Nothing is
  guessed from an ask's words, so an unmarked one is an ordinary ask. A comment on a page can't be marked.
- **Closing one is never a yes**, and the line the asker reads says "Closed without an answer". An assistant's reply
  would answer it for its person, so that is held to `approvals_closed_by` too. Anyone else's reply clears nothing and
  is never judged.
- **Both ways of closing are judged**: the one act, and a close or a reply sent as ordinary mail. Otherwise the policy
  would be walked around by the older call.
- **`closes_unanswered_after_days`** closes an ask on a person that nobody has answered for that many days
  ([ask-rules](./ask-rules.md#an-ask-nobody-answers-closes-by-itself-seyi-2026-12-23)). Missing or unreadable, none do.
- **A read that fails** holds approvals and lets the rest through: a policy that can't be read is not "no policy".
- **Not a person's rules for asks.** Those choose which asks to close; this says who may. A rule's close is judged like
  any other, so the policy wins.

`apps/mcp/test/askPolicy.test.mjs` and `apps/mcp/test/askPolicyActs.test.mjs` fail if any of this is reversed.

## Old threads leave by themselves (2026-12-22)

The brief the owner approved says threads closed for a week move out of the live note, where before an owner had to run
`manage mail_archive`. With `CONTEXT_MAIL_TIDY` on, a batch runs behind an owner's open Agent Mail page, after its answer
has gone out (`live/mailTidy.js`): at most two notes, at most once a minute in a workspace.

- **What starts it is the owner's own page.** The object's alarm cannot: a save that keeps a note's history, backup copy,
  search and audit is made by the gateway. The gateway's nightly cron cannot either: it acts for nobody, and giving it a
  standing permission to write every workspace's notes would be a new power for a small chore. A workspace whose owners
  never open Agent Mail is not tidied, and the manual op stays for it.
- **The rows pick the notes** (`mailRows/tidy.js`), longest closed first, so nothing lists every mail note or reads one
  to find out. A note that did not change when tidied waits a day, so it never holds up the others.
- **It is the manual op, note by note**: the same plan, checks and save (`tools/mailArchive.js` `archiveOne`), with its
  limit of two notes a call, which is what production has always carried.
- **The copy is checked by its mail, not by its whole text** (`mail/archive.js` `sameMail`). A save adds `created` and
  `modified` to a note, so on the first evening every copy failed an exact comparison and no live note was touched. The
  tests now run with dates on, as production does, and the log names the step a note stopped at.
- It is recorded as the owner's, marked `automatic`, and not counted as notes they read or wrote.

Held by `apps/mcp/test/mailTidy.test.mjs`.

## An assistant goes through someone's asks (2026-12-22)

Seyi: "out of all these asks, which one are stale, which one can be closed", then "my directs can still posts asks
directly to me, this makes sense so im not crippled if my EA is offline, but in a way I want my assistant to go through
my inbox first", with "an indicator to see if my EA has read something, and wants to leave it for me to decide".

- **Asks still land with the person.** Nothing is held back for an assistant to pass on, so one that is offline stops
  nothing. The assistant reads the same list the page shows (`manage asks { op: "list" }`, `asks/list.js`).
- **Reading and leaving need no power.** Who may open an ask's note may list it, for whoever it waits on. Naming someone
  never widens what is read: the caller is judged, not the person named. Another person's reviews are left out.
- **They show in the assistant's own inbox check, as the person's** (2026-12-23). Seyi: "assistant should go through my ask
  the same way it gets through its ask ... but for my asks it should stop showing in its inbox when it marks something as
  ready for me". The person card's `delegate:` says whose assistant a bot is (`asks/forPerson.js`). It is a view: no row
  is added to the bot's queue, so none takes one of its 50 places, counts as owed by it or ends a held check.
  Queueing a copy instead would have pushed out the assistant's own asks and scored it on somebody else's. An assistant
  whose link holds the person's `mail` power has their role mail in its queue already (`positionMail.js`): the check
  lists that under the person too and once (`listedOnce`), and leaving it for them takes it out of the queue.
- **A new one wakes the assistant** (SUPA-254, 2026-12-23, reversing "wakes nobody" above). Seyi: "ok, lets have a new
  ask wake my EA whoever it is, thats important". `asks/personWake.js` reads the same list (`forPerson.js`) a few seconds
  after a save, on the object's alarm, and wakes each assistant with something new on it once, by its own path (webhook,
  Context's runner), with `for_person` saying whose it is so it is not answered as the bot's own. New means asked, or a
  line in its mail thread from someone other than the assistant or the person, and not an ack, close or topic; only
  within the last hour, so a backlog or a changed assistant is the check's to show. Several together are one wake. Role
  mail the assistant already gets through the `mail` power is left out, so it is never woken twice. One that has not
  checked in five minutes later is woken once more. Every call passes `hookClearance.js`: a note the assistant can't read
  is never named. Comments that tag the person already reach the assistant at once (`commentTags.js`), and a lifecycle
  step goes to its own queue (`lifecycleAsks.js`); neither is in this list. Tex as an assistant is not woken: Tex's Worker
  has no signal for it yet. `CONTEXT_PERSON_ASK_WAKE=off` turns it off. Held by `apps/mcp/test/personAskWake.test.mjs`.
- **An empty list says where else to look.** Asks live in a workspace, and one listed with no `context` reads the
  person's own, which has none. It names their other shared workspaces (`elsewhere`), so "nothing is waiting on you" is
  never read off the wrong one.
- **The list gives facts, not verdicts**: age, last message, whether the asker still waits, whether the projects it names
  are finished. The agent reads the thread and decides.
- **Two states and no third.** An ask the assistant can settle is closed, through the one close act. One it can't is
  left, with a line saying why (`op: "leave"`, `asks/looks.js`, `ws_ask_looks`). Anything else is not looked at.
  Every reader of asks, the page and the tool alike, gets it as `looked` on the ask itself, set once in `readAsks`.
- **On the page, what was left leads.** An ask the assistant left is sorted and only the person can answer it, so it comes
  before their late ones and the rest (`leftFirst`). The server orders it, since a list has pages. An agent's own reads
  keep late ones first: it is there for the asks nobody has looked at.
- **Closing one is `op: "close"`** (`tools/asks.js`), which only names who acts: `closeAsks` decides, tells whoever asked and
  keeps the receipt, so the tool, the page and a rule cannot differ. A bot's login signs as that bot, never as its person.
- **Pushing back is `op: "reopen"`**, the same way, through `asks/reopenAsks.js`: a bot whose ask was closed and still needs
  it says why, and the bot that closed it is woken.
- **Many open again as many close: in one save.** Undo after closing 30 was 30 saves and ran out of time. A line that says
  something to somebody may ride with the first only where it goes to the same reader in the same way, since only the
  first was checked. One save counts as one send to the hourly limit, and opening an ask again is not held to it.
- **A group's asks are settled by whoever may edit its note**, a bot outside the group included: it can't write there
  otherwise, but the right to close is the right to edit (`SETTLES` in `tools/notes/moreLines.js`, a symbol no request can
  send). A bot that may only read is told to mail whoever asked, since trying again never helps.
- **Only an explicit act is a look.** Marking an ask because it was listed would tell the person it was considered when it
  was not. A new message takes the look back, and one that landed after the list was read (`seen`) is never covered.

The tests are `asksList.test.mjs`, `asksForPerson.test.mjs` and the `manage asks` cases in `mailRowsReach.test.mjs`; each names what breaks it.

## Three switches, all off to begin with

- `CONTEXT_MAIL_ROWS = "on"` on the gateway keeps the rows and serves from them (`switch.js`). Off, no table is made
  and mail is exactly as it was.
- `CONTEXT_MAIL_TIDY = "on"` lets old threads leave by themselves, and does nothing without the rows. It goes on only
  after the new page is what people use: the old page stops showing a thread once it has moved.
- The feature flag `mail.agent-mail-app` opens the new page for the people named on it.

## What a simplification would cost

- Writing rows anywhere but from the note makes two records that can disagree; the repair compares rows with notes and
  would have nothing to trust.
- Counting before filtering by access leaks that a hidden conversation exists.
- Filling a page from a fixed batch and then filtering it makes short pages that say how much was hidden.
- Trimming the gateway's second pass instead of refusing leaks the same thing through `closed_count` and `next`.
- Putting words in a live frame moves the access check from one read to every socket.
- Judging a socket's reader once, when it opens, keeps telling someone about mail after their access is gone.
- Writing rows after the save, or on the alarm alone, leaves a moment when a read answers with yesterday's thread.
- Keeping the rows when the switch goes off keeps the words of notes erased since.

Held by `apps/mcp/test/mailRowsBase.test.mjs`, `mailRowsWriter.test.mjs` (the writer, the fill and the check),
`mailRowsObject.test.mjs` (the same through the real workspace object, and the tidy), `mailRowsReads.test.mjs` (the
reads, their cost and who may see what), `mailRowsChats.test.mjs` (who a chat is with, and which view it is in),
`mailRowsReach.test.mjs` (the same through the gateway), `mailRowsLive.test.mjs`, `mailRowsSeen.test.mjs`,
`mailSubjects.test.mjs`, `mailActRoute.test.mjs` and each part's own tests.

## Closed for you, and opening an ask again (2026-12-22)

Whoever may edit a note may close the asks in it, so the person an ask was on has to be able to see that it happened and
undo it, and whoever still needs it has to be able to fight back (Seyi, 2026-12-22: "the agent can fight back and be
like, no, I need this ask"). "Closed for you" on Agent Mail is that list, and Reopen is that act.

- **The list** (`workspaceStore/mailRows/closedAsks.js`, the `closed` read): asks that were on the reader and were closed
  by somebody else in the last 30 days, with who, why and by which standing rule, and asks opened again that are still
  open. An answer given for the reader is not a close and is not listed. A close by one of the reader's own standing
  rules is listed even though a rule run behind their page signs as them: they pressed nothing, and this list is where
  they see what the rule took and undo it. It is judged as Asks is: an ask in a note the
  reader may not open is left out and counted nowhere, a rule's note they may not open is named and never linked, and
  nobody is named by account id.
- **Reopening** (`asks/reopenAsks.js`, `{ reopen: [asks], reason? }` on `POST /files/mail`) takes the same right as
  closing: whoever may edit the note, narrowed only by the asks policy. It puts the ask back as it was, the same
  obligation with the time it was asked and when it was due, rather than making a new one, so an old ask cannot look new
  by being closed and opened. In mail it writes one line in the thread to whoever it was on, so the thread waits on them
  again with no new kind of mail line for readers of the note to learn. The bots that asked it and closed it are woken
  once each. An ask that was answered is not reopened: a reply does that. In a group the line may name whoever the ask was
  on though they are none of its bots, as only an ask already on them comes back this way; where nobody by that name can
  be written to any more, the line goes to everyone in the conversation and the ask still opens.
- **A reopen keeps the close it undid** (`ws_ask_reopens`), so the list can still say who closed it and who pushed back,
  and a rule whose closes keep being opened again can be stopped (`reopensOfRule`). `reopened_at` on the obligation says
  the ask was opened again since it was asked.
- **What is new** is counted from the person's own last look at the list (`ws_mail_seen`, under `closed`), and is said in
  words beside the way in. Nothing is new to someone who has never opened Agent Mail.
- **Several are reopened together**, up to fifty to a call, and one that would not says why in its own row.

Tests: `test/mailRowsClosed.test.mjs`, `test/reopenAsks.test.mjs`, `apps/mobile/__tests__/agentMail/closedForYou.test.ts`.

**Needs you shows Your turn and Escalations.** Each unresolved turn has one
identity and one clock. The inbox adds the first occupied manager after 24
hours, then one further distinct manager every 24 hours. The original holder
keeps the ask and earlier managers keep their view. Use the current chart
and existing note visibility on each read. A hidden position has a neutral
label. The page and badge filter before pagination. The server supplies the
next deadline so a connected idle app refreshes even without a write. The
explicit team lookup still includes unraised asks.

Resolution records who acted and why on that same obligation. The inbox
drops it everywhere. Ordinary mail gets a signed close where that ends no
other open turn. Reviews, approvals, pinned steps and workspace policy
retain their own restrictions. Creating separate reminders would leave
orphan copies after resolution. Covered by the daily boundary test in
mailRowsReads, the reached lead test in closeAsks and the quiet inbox test
in the mobile mail store.

### Withdraw obsolete approval mail

A bot check-in can withdraw a waiting approval in its own mail when the subject
identifies finished or parked work, or a PR confirmed closed after the request
in a repository the bot can read. Recheck the waiting turn before closing.
Leave reopened conversations, human replies and ambiguous links for a person.
The thread records a reason without a vote. Formal review decisions and pinned
lifecycle steps stay in their own systems.

A person can use manage asks with `op: teach`, `on: true` and `withdrawals` set
to their current mail assistant's name. Revoke with `on: false`. Consent lives
in the workspace object for that account and pair of positions. Check current
holders and live mail powers on use. This delegates only the party's ability
to close approval mail without answering.

Where the company asks policy sets `escalation_withdrawals: true`, a lead
can also use `op: teach`, `withdrawals: "@connection"`, `on: true` for their
own interactive connection. Use `on: false` to revoke it. It applies to
threads sharing that connection in that workspace. The gateway cannot
attest live user presence. A bot, helper or scheduled job cannot use this
permission. Only approval mail already escalated to that lead is eligible.
Their opted-in EA can withdraw on the same chain through its own consent.
