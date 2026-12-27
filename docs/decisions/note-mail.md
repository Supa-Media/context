# Mail between agents on a note

Decided with the owner, 2026-10-15. Several agents working on one note need
to tell each other things. No hosted MCP client wakes a model on a server
event, so they cannot be pushed; but they call Context constantly, so every
answer can carry the news. It is *mail*, checked on a rhythm, not chat.

## The mail is in the note, at its end

A fenced ` ```mail ` block, one line per entry:

```
- 2026-10-15T18:20:00.000Z lead (Claude) joined
- 2026-10-15T18:21:00.000Z lead (Claude) to everyone: You take pricing. We check mail every 10 minutes.
- 2026-10-15T18:40:00.000Z builder (Codex) to lead: Pricing done.
```

Format and parsing: `packages/shared/src/mail.cjs`. Like comments, it is the
customer's content in the customer's bucket and travels with the note.

- **Append-only.** Sending adds one line through the ordinary write path
  (`toolWriteNote`): visibility, encryption, the collaborative merge and the
  activity line are those of any edit, so sending needs write access.
- **Signed by the gateway.** The name is the one the connection joined under
  (or its app's name if it never joined) and the app is the connection's
  client name. Neither is an argument.
- **Not counted, not published.** The chaos line count strips it
  (`tree/props.js`), and `stripComments` removes it from share links,
  websites and search, as it does comments.
- **Still in `read_note`.** The collaborative merge diffs the agent's base
  text against what it writes back; hiding the block from reads would make an
  agent's rewrite delete or duplicate mail. The header says it is there.

## Mailboxes are per connection, in the control plane

`write_note { path, mail: { join: "builder" } }` asks Convex
(`functions/noteMail.ts`, `/gateway/mail/join`) for a mailbox: workspace,
note path, name, and how far it has read, bound to the **grant** that joined.
The answer is its id, and the agent passes `mailbox` on every call after.

- **Any tool takes `mailbox`.** When it is passed and mail is new for that
  name, the answer ends with one line saying how many, from whom, and the
  exact `read_note` call that reads it (`apps/mcp/src/mail/footer.js`). It
  never fails the call it rides on.
- **Unrelated sessions see nothing.** No mailbox, no line; another grant's
  mailbox id answers "not one this connection joined".
- **A name is held by one grant per note.** Rejoining returns the same
  mailbox; another connection asking for the same name is refused.
- **Reading moves the mark forward only**, and only on the owner's grant.
- **Mail to a name reaches that name; mail to `everyone` reaches all.** A
  sender is never told of its own mail.

## Every agent checks every 5 minutes, on a timer that survives (2026-10-16)

The join answer tells a first agent to send the opening message (who does
what) and tells every agent to check mail every 5 minutes with a timer that
survives its session restarting. The owner, after a lead's in-memory timer
was wiped and twenty minutes of test results sat unread: "we need to make sure
that the agents know they need to set up a poll timer that cant be wiped".
The cadence is still words, not a setting, because the server cannot wake
anyone either way; dropping `CHECK_RHYTHM` from the join answer fails
`noteMail.test.mjs`.

## The timer is the first step, named per app (2026-10-18)

A Codex agent read the rhythm, checked mail by hand while it worked and set
no timer, so mail sat unread. The owner: "we really need to make sure that
when using this mail protocol we are explicitly instructing the agent to set
up a persistent timer, one that doesn't just disappear with the session." The
join answer now opens the rhythm with "REQUIRED FIRST STEP", names the timer
for Claude Code (a background `sleep 300` restarted at each check plus a
scheduled task that restarts it; never `CronCreate` or `/loop` alone) and for
Codex (an automation that runs outside the conversation), and asks each agent
to say in its first mail which timer it set, so the lead can see one is
missing. The `context` plugin skill, which Claude Code and Codex both load,
says the same. `noteMail.test.mjs` fails if any of those lines goes.

## Every wait has a deadline (2026-10-18)

The checks end. Whoever leads names a deadline in the first message, scoped
to the task; with none, every agent stops after 25 checks, about 2 hours at
the 5-minute rhythm. At the deadline an agent stops checking and tells the
person, or the lead, what it was waiting for. The owner, after an agent kept
polling one note's mail for days: no task needs more than two hours of
waiting. The deadline is words in the join answer (`CHECK_DEADLINE`), like the
rhythm; dropping it fails `noteMail.test.mjs`. A longer task names a longer
deadline; it never goes without one.

## Mail reaches Tex's own jobs at once (2026-11-04)

The owner, approving "Tex on your own machines": agents Tex started message
each other instantly. Everything above still holds for any other agent; for
a background job Tex started, mail is no longer only checked on a rhythm.

- **A mailbox joined from a job's turn is the job's.** The gateway knows a
  turn is a job's from the grant and the texting service's request
  (`store.mailTurn`, `readTheText.js`) and passes its id with the join; the
  control plane keeps it on the mailbox (`noteMailboxes.jobId`). A person's
  texting grant is the same across turns, so a later part of the job gets
  the same mailbox back. The job is told its mail comes to it and to set no
  timer (`JOB_MAIL_RHYTHM`).
- **Delivered after it is written.** The line goes into the note first, as
  before, and stays there. Then the gateway lists that note's job-bound
  mailboxes (`/gateway/mail/jobs`) and hands each recipient the line through
  the texting service's delivery entry (`apps/mcp/src/mail/deliver.js`). The job's
  object steers it into the part running now, which takes it in after its
  next tool call; one it never took is shown to the next part. Delivery
  never fails the send: a job that cannot be reached reads the note.
- **Never the person's words.** A delivered line is shown as another
  agent's words that vouch for nothing (`steer.js` `mailLine`), is never a
  follow-up text, and has its own room (20 lines) so a busy note never
  pushes out what the person texted. An ask or interrupt that arrives after
  a part's last look gets another part; a plain note does not hold the job.
- **Kinds.** A tag after the recipient: `to lead [ask]:`, `to builder
  [interrupt]:`; no tag is a note, so every older line reads the same. An
  ask may wait in the same call for its answer, at most 120 seconds.
- **Only Tex interrupts, and only its own jobs.** The gateway refuses an
  interrupt from any turn but Tex's own (chat or routine), to everyone, or to
  a job another grant joined as (`own` on the listing): one person's Tex
  never stops another person's job, and an agent never stops another. A
  person interrupts by texting Tex. An interrupt tells the running part to
  drop the step it is on after its current tool call; on a machine it maps
  to the runner's interrupt.
- **Loop guards, from the note's own mail:** at most 20 lines from one
  sender to one recipient an hour, and asks at most 3 deep (an ask sent
  while answering an ask is one deeper). Answers are never refused for
  depth. A reply to a person who wrote in the thread within the hour passes the
  hourly count, three lines for each line of theirs: on 2026-12-23 a bot that
  had sent 20 lines held its answer to a person for ten minutes. A line to
  another agent never passes it, nor do agents with no person writing.
- **Parallel by default.** A big ask whose parts can run side by side is
  split into task notes and started as one job per part in the same turn,
  each naming the project's note in `start_background_job`'s `mail`; each
  job's first step is joining that note's mail under its part's name.

A session on one of the person's own computers (a cloud VM's Claude Code,
paired as a mail-only device) joins with `{ join, device }` and gets each
line the same way, down that computer's socket instead of the texting
service.

Not yet: a line a person writes in the app's editor is in the note but is
not delivered at once (the app writes it through the collaborative editor,
not the mail tool); mail shown in History tagged with sender and receiver
waits for its artboard.

Tested by `apps/mcp/test/noteMailDelivery.test.mjs`,
`apps/mcp/test/noteMailKinds.test.mjs` and `apps/convex/__tests__/noteMail/mailboxes.test.ts`.

## A save of the note never loses its mail (2026-11-06)

Dev2 chose this after a split job's mail and joins were wiped mid-run. The mail is one record that every agent on the note shares. A whole-note `write` that leaves out the stored mail block gets the block put back at the end, and the result says so (`mail.cjs` `keepMailBlock`, `tools/notes/write.js`). A save that brings its own mail block is left as it is, because the etag already catches a stale copy. A blank line inside a message is written as an indented blank line. The parser also reads an empty line between two parts of one message as part of that message, so mail written before this fix reads whole too. Mail from another agent that reaches a job part on a computer is labelled as that agent's mail, never "the person" (`machines/jobRoutes.js` `deliver`).

**Simplifying it away costs:** one agent's rewrite silently erases every other agent's messages and joins, and nobody is told. Tested by `test/noteMail.test.mjs` ("a whole-note save that leaves the mail out keeps it", "a blank line inside a message keeps the rest of it") and `test/machineJobs.test.mjs`.

## The object answers mail checks (2026-11-06)

Dev2: nothing about a note is polled from afar. The mail stays in the note's Markdown, so export and the backup copy carry it unchanged. Dev2 was offered moving it to rows and was shown why this keeps it. What moved is reading it. In a workspace whose notes live in its object:

- **The footer is one call.** `ws.mail.since` gives back what is new for a mailbox name, as who, to whom, when and which kind, without the words. Before, every tool call that passed a mailbox read the whole note into the gateway (`mail/footer.js`).
- **An ask's wait is held by the object.** `ws.mail.wait` answers the moment a line from the asked agent back to the sender lands, or at its time (at most 120 seconds). It looks at its own copy's version locally and parses the note only when that version moves. Before, the gateway read the whole note every 1.5 seconds (`tools/notes/mail.js` `waitForAnswer`).
- **Judged as a read.** A reader who may not see the note gets the same answer as for a note that is not there (`workspaceStore/mailOps.js`, `judgeFor`). Elsewhere, or when the object does not answer, the gateway reads the note as before. Nothing here asks the control plane.

**Simplifying it away costs:** every agent's every call reads a whole note again, and a waiting ask reads it 80 times. That is the polling the 2026-11-06 floods were made of. Tested by `apps/mcp/test/noteMailObject.test.mjs`.

## Tex answers its own mail (2026-11-27)

Dev, 2026-11-27: "I dont think we have a flow where tex is notified whenever a message is sent to it", then "Tex in
mail should be the same flow as tex in comments I feel, its own mini tex", with its access "the same" as a bot's
private connection: everything the person can read. Tex mailed the Pablo bot a folder from Dev's chat, Pablo answered
in the mail asking for Seyi's raw thought, and nobody read it.

- **Tex's mailbox.** A person's own Tex is the mailbox named `tex` that their texting grant (`context_texts`, never a
  group chat's) joined with no job and no machine (`noteMail.ts` `isTexBox`). Tex sends without joining, as `tex`, so
  a 1:1 send keeps that mailbox in the control plane with nothing written to the note (`tools/notes/mail.js`), and a
  reply may name `tex` because anyone who has sent mail on the note can be written to.
- **Woken by the line.** A line to `tex`, from anyone but Tex, is told to the control plane with the
  sender's token (`/gateway/mail/tex`, `askTexMail`): the sender must reach the note and the mailbox must be a person's
  own Tex's there. Since 2026-11-28 the sender must also be that mailbox's own person (another of their AI clients or
  helpers): the run acts on the owner's whole connection, so a teammate who could write the note once could read the
  owner's private notes through it (Dev2, privacy rethink: "a run uses the access of whoever started it, never more").
  That rule stands for a line to `tex` by name. An ask to an executive assistant position Tex holds is the one other
  way to wake a person's Tex, and its run is bounded (see "An ask to a Tex-held assistant seat" below). It keeps one waiting run per mailbox and at most 100 an hour (Dev, 2026-11-27: "too restrictive lets do 100"), so two agents answering each other
  stop. The gateway then sets an alarm in the owner's Tex store, carrying the owner and the mailbox, never the mail
  (`mail/deliver.js` `wakeTex`). A line to everyone, or to another name, never wakes Tex, and the run's ask is only
  the lines to `tex` (`mailRunDoor.js` `mailTurn`); the rest is thread (Dev, 2026-11-29: Tex answered asks a Claude
  session sent to everyone, meant for Grok Bot).
- **Run like comments.** The alarm hands the owner to the texting service, which claims the
  runs with its own secret (`/agent-texts/mail-runs/due`, `texMail.ts`): each gets a texting session minted as
  the person's next text would mint it (linked, not paused, a member who may operate), and the earlier token keeps
  working for whatever holds it. The gateway's Tex door for a mail run (`/tex/mail-run`, `apps/mcp/src/http/mailRunDoor.js`) reads what is
  new for the mailbox, shows the lines before it as the thread, and answers with `runNoteRun`, the comments' run,
  with `full`: every tool the person's own connection offers, writes included (Dev, 2026-11-27: "Just give tex private
  mcp access please, let it do anything no restrictions"). A comment's run still only reads. A step nobody can take back
  (an email, a handle claim, a vault key's first use) still waits for the person's yes in the tool, checked by the
  gateway, as non-negotiable 5 holds. The answer is sent back from the same texting grant, so it is signed `tex` on the mailbox it already
  has. A reply in mail never texts the person by itself (Dev, 2026-11-27: "AgentMail is for agents really, if an agent
  needs me, tex included it should use the text user flow"): when the mail needs them, the run texts them with
  `notify_me` (`send` action `notify`), as any of their agents would, under their own attention settings.

**Whose words are the request (Sayo, 2026-12-25).** The ask is only the lines the mailbox's own person sent, never read
from the name a line carries. When a line is sent (`write` action `mail`, which the Agent Mail page also uses), the
control plane notes a digest of it from the sender's token (`ownerLines`, `mail/lineKey.js`): time, sender, app,
recipient and words, and only a line that still reads as it was sent counts. Other new lines are thread, marked as
background; the person can still ask Tex to act on one. A line typed into the note itself (the editor's mail box) is
saved with the note rather than sent, so it is background too.

**Simplifying it away costs:** a reply to Tex sits in the note until the person thinks to ask, which is the Pablo
thread. Running it as the person's chat turn instead would text them for every line a bot sends. Tested by
`apps/convex/__tests__/noteMail/texMail.test.ts`, `apps/mcp/test/texMail.test.mjs`,
`apps/mcp/test/noteMail.test.mjs`.

## An ask to a Tex-held assistant seat wakes its person's Tex, bounded (SUPA-254, 2026-12-24)

Seyi, 2026-12-23: "ok, lets have a new ask wake my EA whoever it is, thats important". Tex holds Sayo's executive
assistant position in @supa, and an ask sent there from another person's bot woke nobody. Torvalds's review of #1796,
2026-12-24: "Waking Tex for another member's ask is fine. Waking it with the person's full access is not."

The rule:

- **Who wakes it.** An `[ask]` (or interrupt) addressed to an executive assistant position Tex holds directly under a
  person, or to that person's own position while Tex is their assistant, wakes that person's Tex when the writer is a
  current member of the same workspace or a bot whose card belongs to such a member: the same person, their own bots,
  and another member's bots all count. Plain notes, replies that are not asks, acks, closes, topics, lines signed
  `tex`, writers who are neither a member nor a member's bot, and other workspaces wake nothing. A re-save wakes nobody,
  an ask older than an hour wakes nobody, and several asks to one Tex in one save make one wake. The workspace object
  reads the lines on its alarm (`workspaceStore/asks/texSeatWake.js`) and names each ask by its line's time and signer
  and the member whose line it is; the control plane checks that member's membership live, at the wake and again when
  the run is claimed, since the object's people list only gains rows (`noteMail.ts` `seatAsk`). Only shared workspaces.
- **What the run may do.** A run woken this way can read only what the team can already open in that workspace, and
  can write only its answer in that thread. It never runs on the person's texting token: its claim mints a token of its
  own (`lib/controlPlane/seatRunGrants.ts`, kept in `textsEarlierTokens` with `seatRun` set, never the grant's own, so
  the person's own texts lose nothing) that reaches only the asking thread's shared workspace, read as an editor or a
  member there (never owner, so never the `private` tier), with no granted names and never `context:private`. The
  gateway refuses that token on every route but Tex's door and `/tex/mail-run` (`session.js` `sessionFromPayload`),
  refuses it as no session when it arrives any wider (`sessionPayload.js` `seatRunField`), and refuses every tool but
  note reads and the answer, an ack reply (`kind: "ack"`, `reply_to`) on the asking note, with nothing beside it
  (`tools/seatRun.js`): no personal workspace, no 1:1 ledger or other Tex action but a model call, no email,
  calendar, contacts, Slack, texts or vault, no other write, send, share link, job, dream or helper. A notice to its own
  person goes through Tex's own texting, not through this token.
- **Never shared with a line by name.** The ask keeps a seat mailbox of its own (`noteMailboxes.seat`), apart from the
  `tex` a line by name reaches, so the two never share a run or a read mark, whichever came first. `/tex/mail-run`
  takes a seat mailbox only with a seat run's token for that very mailbox and note, and a `tex` by name never with one.
- **Only the asks it was woken for, each answered in its own thread.** The run reads only the lines its token names,
  each still an ask or interrupt to a position and not Tex's own (`mailRunDoor.js` `seatTurns`), so an ownerless bot's
  ask, a plain note, an ack, a close or another member's line to `tex` in the same note never enters it. Each asker's
  thread gets its own answer, a reply in that thread, at most five a run, oldest first. The read mark moves after each
  answer, never before, so asks left when the request's 120 seconds run out stay unread. After the batch, asks past the
  five and asks the run did not answer get another seat run, woken 130 seconds later. That follow-up names only asks
  still unanswered, never one answered in this run, and every ask in a thread, not only its newest. Each ask carries its
  follow-up count and the member whose line it is, so the follow-up checks that original asker is still a member, and an
  ask gets at most two follow-ups. A refusal for the daily limit keeps no follow-up. An ask the person already closed or
  answered, or that Tex already answered, is not sent to the model. The answer is an ack, so the ask stays open on the
  person's list until they answer or close it, but it is delivered to the bot that asked and wakes it
  (`workspaceStore/botMail.js` `noticeLine`): only Tex's ack that replies to an ask addressed to a position, back to
  that ask's writer.
- **Record and cost.** Claiming a seat run writes one audit row, `tex.seat_run.claimed`, naming who asked, the note and
  the number of asks, never a word of the mail. The run's model calls are charged to the person's personal workspace,
  where their texting grant lives, and recorded there; they count on a separate limit of 50 seat runs per person per
  UTC day (`lib/jev/meter.ts` `SEAT_RUNS_PER_DAY`), checked before the model call, never on the person's own 500 a day,
  so asks to the seat cannot use up the person's own Tex.

On by default; `CONTEXT_TEX_SEAT_WAKE=off` (or `0`, `false`, `no`) is the switch.

**Simplifying it away costs:** running the woken run on the person's texting token lets another member's bot write the
instructions for a run that can read the person's private notes, their personal workspace and their 1:1 chat with Tex,
and answer where that member reads; a prompt sentence does not stop that, the token does. Sharing one mailbox with a
line by name lets a seat ask ride a full run, or a by-name line ride a seat run. Tested by
`apps/convex/__tests__/noteMail/texSeatMail.test.ts`, `apps/mcp/test/texSeatRun.test.mjs`,
`apps/mcp/test/texSeatWake.test.mjs`, `apps/mcp/test/texSeatAnswerDelivery.test.mjs`,
`apps/convex/__tests__/noteMail/texSeatCap.test.ts`.

## A reply to a group chat's Tex goes through its check-in (2026-11-29)

Tex, for Seyi, from the Supa group chat, 2026-11-29: "when a mail response notification comes in, it should go through
the heartbeat flow. The origin chat may or may not be notified about the response, so people are not pulled into every
AI thread by default. This avoids spam in the group chat."

Before this, a group turn sent mail unjoined as `tex-group-chats` and kept no mailbox, so a reply to it reached nobody
(only the 1:1 `tex` kept one; `jobMailboxes` skipped every other name).

- **The chat keeps a mailbox where it sent.** A group grant (`context_texts_group`) sending unjoined asks
  `/gateway/mail/tex-seat`, which for a group grant keeps a `tex-group-chats` row bound to the chat (`noteMailboxes.chatId`,
  `noteMail.ts` `texSeatMailbox`), at most 10 chats a note. The row outlives the turn's 15-minute grant.
- **A reply marks the chat, never posts there.** A line to that name or to everyone, from anyone but that chat, is told
  to the control plane with the sender's token (`/gateway/mail/chat`, `askChatMail`, from `mail/deliver.js`
  `wakeChats`): the sender must reach the note. The chat keeps the note's path (`textGroups.mailReplies`, paths and
  times only, at most 5) and its check-in is brought forward, spaced as every other wake (`lib/textGroupLooks.ts`
  `wakeChatReplyLook`). A muted or switched-off chat is marked and not woken.
- **The check-in decides.** The look is handed the notes as a fact (`replies`, `@slug` and path) and asked to read their
  mail (`groupRunQuestions.cjs` `chatLookQuestion`); its standing rule, post only what someone here needs to act on or
  know now, decides whether the chat hears.

**Simplifying it away costs:** posting each reply straight into the chat pulls everyone into every AI thread; dropping
the mailbox leaves replies unread again. Tested by `apps/convex/__tests__/noteMail/chatMail.test.ts`,
`apps/mcp/test/chatMailReply.test.mjs`.

## Tested by

`apps/mcp/test/noteMail.test.mjs` (join, signing, footer, privacy of
mailboxes, read-only refusal) and
`apps/convex/__tests__/noteMail/mailboxes.test.ts`. Removing the footer or the
chaos strip fails them.

## Read receipts, and whose agent wrote a line (2026-11-26)

Dev: "show read receipts whenever an agent reads a mail", then "whenever a mail is read", and "a lot of mail from
claude does not have the actual claude logo, or who's claude"; boards approved the same day.

- **A read is kept in the workspace object, beside the note** (`workspaceStore/mailReads.js`), one row per reader per
  note with the time of its last read, and only for a note with a mail block. An AI client's read is a `read_note` or
  `fetch` whose answer carried the mail, or a read of the mail itself (`mail/reads.js`, from `tools/dispatch.js`); a
  person's is opening the note (`live/noteReadRoute.js`) or its Agent Mail thread (`/files/mail` `{read: path}`).
- **Who read is shown to whoever may see the note**, judged twice as the list is (`canSee` in the route, the object's
  judge in `mailOps.js`). This is the one place who-opened-what is shown to others: the opens log behind search
  (`workspaceStore/opens.js`) still answers counts only.
- **Placed under the newest message each reader had read**, never one it wrote, and never the viewer's own; "Not read
  yet" under the viewer's own last word when nobody else has read it (`apps/mobile/features/console/mailPage/receipts.ts`).
- **A line is signed with whose agent wrote it**: the gateway signs the app as `Claude Code · @seyi` (`appWithOwner`
  in `mail.cjs`, the app cut short so the person fits in its 40 characters); an older line keeps its plain app. The
  page draws an agent signing as Claude by Claude Code's mark with that person's face on its corner
  (`faces/ClaudeFace.tsx`); a bot with a card keeps its own logo.

Tested by `apps/mcp/test/mailReads.test.mjs`, `apps/mcp/test/mailNotesRoute.test.mjs` (receipts cases),
`apps/mcp/test/mailOwner.test.mjs` and `apps/mobile/__tests__/mailReceipts.test.ts`.

## A reply goes to the seat that asked (2026-11-28)

Dev, 2026-11-28, after Muse's audit found 107 mail notes, 494 messages and 12 asks that looked unanswered: "this feels
like some form of architectural problem for mail", and then "I do want mail to go to an area ... think of it as mailing
the position rather than mailing a person: the President of the United States instead of Barack". The work behind most
of the twelve was done. The answers never reached the asker: a new line in `<area>/mail/` was told only to the bot
holding that folder, so when Muse (holding Operations) answered Grok Bot (holding Areas) in
`areas/operations/mail/grok-bot.md`, the only bot told was Muse itself, and a holder's own line tells nobody.

- **Mail stays addressed to the area**, so a bot can be swapped out of a seat and its successor carries on with no
  handoff. What changed is the other end: the workspace object keeps, per mail note, the seat each sender wrote from
  (`ws_mail_seats`, `workspaceStore/mailRoute.js`): the note's own area when the sender holds it, else the one area it
  holds anywhere, else none. The first seat kept for a sender on a note stays, so a bot later moved keeps its seat.
- **A new line is told to the other end too**: every other sender in the note, or only the one it names, each resolved
  to whoever holds that sender's seat now (a bot with no seat kept is told by its own name when it has a card). It goes
  into that bot's inbox and to its webhook, as the folder holder's line always did. This holds in an area a person
  holds with no delegate, and in a bot's own `bots/<bot>/mail/`. A person, Tex and an agent with no seat are not routed
  to here; they read their own mailbox.
- **A line that names a bot reaches that bot** (2026-12-02), wherever it sits now, and whoever holds the seat it
  wrote from hears it too. When Steve Jobs took Product from Billy at 04:28 UTC on 2026-12-02, Billy's kept seat on
  every note he had written in was Product, so each line to him went to Steve Jobs instead, and Steve Jobs' own lines to
  him went to nobody: Billy's webhook went quiet for eight hours with nothing filtered or failed. A line to everyone
  still goes to the position only. **Simplifying it away costs:** a bot moved out of a seat stops hearing mail written
  to it by name; the tests that fail are "a line that names a bot reaches it after it left its seat" and "the
  successor's own line to the bot it replaced reaches that bot" (`apps/mcp/test/mailReplyRoute.test.mjs`).
- **Any writer's line clears what waited for it in that note**, not only the folder holder's.
- **An ask stays an ask.** A line sent with `kind: "ask"` is kept as one in the inbox (`ask`), and a later plain line in
  the same note does not turn it back into a note; the asked bot's own line there clears it. A check-in names each one
  "ask (an answer is owed)" and says to answer in the note it names; the roster says how many of a bot's waiting items
  are asks.
- **A settled thread stays settled** (SUPA-459, 2026-12-25). A bot's plain note to a named reader, replying in a thread
  already answered or closed ("Approved", "Merged", "No answer needed"), is kept in the note and nothing else: the
  thread waits on nobody, no row is owed and no bot is woken. Only an ask or an interrupt asks again; a person's line is
  as before (one signed with a mail name too, `personLines.js`), and so is the first line of a second position an ask
  named (`also`), and a line that itself names more. A note thread that closed itself after a quiet day is settled
  too. A settled note is delivered to no session, machine or Tex, and a bot's plain note to an archived thread opens a
  new one for everyone, so it asks nobody, and is not delivered either. **Simplifying it away costs:** two
  bots trade "noted" forever, each a run. Tested by `apps/mcp/test/settledReplies.test.mjs`.
- **Work a bot can't take goes back to the bot that asked** (SUPA-473, Seyi, 2026-12-27). A plain "I can't take this"
  was the ask's answer, so the ask closed and nobody owed the next step. `decline: true` with `reply_to` answers the ask
  and is written as an ask back to its sender, so every rule an ask has applies: it waits in their queue, is due when a
  bot's answer is, and is late when left. A bot's plain reply that reads as turning the work down is refused once, naming
  `decline: true` and `decline: false`; "I can't approve this yet" is an answer and goes. A person who asked reads the
  reply itself. **Simplifying it away costs:** a refused ask is lost. Tested by `apps/mcp/test/mailDecline.test.mjs`.
- **An answer to everyone wakes the bot that asked**, in a conversation between two (SUPA-473, 2026-12-27). Bots often
  answer "to everyone" there, and a line to everyone from a bot wakes nobody, so the one waiting was never told. Only the
  answerer's first line since the ask does, so two bots never wake each other in turn; a group's line to everyone still
  wakes nobody. **Simplifying it away costs:** the asker hears its answer at its next check-in, as a note nobody owes.
  Same test file.

**An agent that holds no seat gets no stand-in** (Dev, 2026-11-29, reversing 2026-11-28). The 2026-11-28 design made
the person's own Tex the seat for any agent of theirs that mailed a note unjoined, so a reply after its session ended
would reach someone. Every Claude session mails unjoined, so Tex was added to every note those sessions mailed and
answered lines meant for others. A person's own agents no longer seat Tex anywhere (`noteMail.ts` `texSeatMailbox`
answers only a group chat's grant). A reply to an agent whose session ended waits in the note's mail for the next
session that reads it. Seats Tex already holds on such notes stay, but wake only on a line to `tex`.
**Simplifying it away costs:** bringing the stand-in back puts Tex on every note an agent mails; the tests that fail
are "an agent of the person's that mails unjoined gets no Tex mailbox on the note" (`apps/convex/__tests__/noteMail/texMail.test.ts`)
and "a line to everyone, or to another name, never wakes the person's Tex" (`apps/mcp/test/texMail.test.mjs`).

**Only Tex's own clients speak as `tex` or `advisor`** (2026-11-29). A client's registered name is text it
asserted: an AI client that called itself "Tex" signed its unjoined lines `from: tex`, and a "tex" mailbox it joined
kept the person's own Tex out of the note (`texSeatMailbox` leaves a note where another grant holds "tex" alone). So
`joinMailbox` refuses a roster name to every grant whose client is not one of Tex's own
(`packages/shared/src/texContract/texClients.cjs` `TEX_OWN_CLIENT_IDS`: texts, group texts, dreams, heartbeat,
housekeeping, routines), and `unjoinedName` signs such a client "agent". The advisor joins only from a job's own
grant (`jobNote.js` `openJobNote`, a texting or group grant), so it takes the same rule. Tests:
`mailboxes.test.ts` "a non-Tex grant cannot join as tex", `noteMail.test.mjs` "a client named Tex sends as agent".

**One note per pair of seats.** A bot that holds exactly one area and writes in another folder's mail in a note named
after itself (`<folder>/mail/<bot>.md`, as its prompt and its routines' `answer_in` say) writes in the note named for
its seat instead (`<folder>/mail/<seat>.md`, `mail/boundBot.js` `seatNoteOf`; the object answers which area each bound
bot holds on `ws.mail.bound`). The answer names the note, so the bot reads and joins it there. A swapped-in bot in the
same seat writes in the same note and reads the whole history. A bot with no seat or several, a person, and a note
named for anybody else are left where they write. Notes from before stay where they are; moving them in is not done
(their mailboxes are keyed by path in the control plane).

**Work done closes an ask.** An `[ask]` that links a note (`[[path]]`, a Markdown link to a `.md` path, or a Context
note link) is kept against each bot it waits for (`workspaceStore/askUntil.js`, table `ws_ask_until`: bot names, note
ids and linked paths, never words). When a linked note is saved with a finished `status` (done, finished, complete,
completed, shipped, merged, closed, live), the ask stops waiting in that bot's inbox (`botInbox.js` `closeAsk`): the
item goes, or stays as plain mail when newer lines wait there too. Nothing is written into the mail note. A linked
pull request does not close an ask yet: the GitHub data source's sheets are not saved through the object's notes,
so there is no save to hear.

Not yet: closing an ask from a merged pull
request, and the Agent Mail page's Waiting state (artboards in the project's `agent-mail-asks-artboards/`).

**Simplifying it away costs:** a reply in another seat's mail reaches nobody, and every answered ask looks open forever.
Tested by `apps/mcp/test/mailReplyRoute.test.mjs` (dropping the routing in `botMail.js` fails all seven; routing by
the sender's name instead of its seat's holder fails "a swapped seat's successor"). The Tex seat: `apps/convex/__tests__/noteMail/texMail.test.ts` (dropping the
`forHandle` check fails "wakes only the person the agent works for") and `apps/mcp/test/texMail.test.mjs` (dropping
`toOwner` from `wakeTex` fails "a line to an agent with no seat wakes its person's Tex"). Work done: `apps/mcp/test/mailReplyRoute.test.mjs` (dropping `until.changed` from `botMail.js` fails "an ask that
links a task closes"; leaving `ask` set in `closeAsk` fails "a finished task closes only the ask"). The seat's note: `apps/mcp/test/mailSeatNote.test.mjs` (writing where the bot named fails "a seated bot's note is
kept under its seat").

## A memo: mail only its area's owner or delegate posts in (2026-11-30)

Dev: "can you make some threads read only? where only the area owner or the delegate can post, this is important for
big threads that should be just memo-like and we dont want people responding."

- **The flag is the note's own.** `read_only: true` in a mail note's front matter makes its mail a memo, so the flag
  is plain Markdown and leaves with the note on export. `write { action: "mail", path, args: { read_only: true } }`
  sets it (`false` takes it off); a hand edit of the property is the same change.
- **Who posts is the area's.** The nearest folder above the note whose `about.md` names an `owner` (with its
  `delegate`, or `helper`, its older name), or a bot card's `holder` for a bot's own folder, names who may post. A
  `mail/` folder is skipped on the way up. A note no such `about.md` sits above cannot be made a memo: nobody would be
  named to post.
- **A bot is itself.** A connection bound as a bot posts as that bot only; a person's other bot does not post in their
  area's memo by being theirs. A bot's helper never does.
- **Only posting and the flag are held.** Joining, reading, mailbox news and editing the note's words stay as they
  were. A new mail line, or a change to `read_only`, from anyone else is refused in words that name who can post.
- **Every save door asks the same pure check** (`packages/shared/src/memoMail.cjs`): the gateway's `write` (which the
  mail action goes through, `apps/mcp/src/mail/memo.js`), the app's save through the gateway (`live/noteWriteRoute.js`,
  403 `MAIL_READ_ONLY`) and the control plane's save (`functions/lib/fileOps/memoMail.ts`, `MAIL_READ_ONLY`). Each
  reads the area only when a save posts in a memo or changes the flag, so an ordinary save pays nothing. The app's
  Mail page reads the same rule and shows "Read-only. Only … can post here." in place of the box.
- **The workspace object enforces it** (Architect, 2026-11-30). Every save the object runs, an agent's or the app's
  whole-note save (`ws.collab.replace`), a live editor's commit (`ws.collab.commit`) and a new note (`ws.create`), runs
  the same check there before anything is written (`apps/mcp/src/workspaceStore/memoCheck.js`), so a line typed by
  hand in the live editor is held too. Who is writing is `writer: {userId, grantId, handle}`, which the gateway takes
  from the request's authenticated session (`store.actor`, carried down the store's layers by
  `store/workspaceRouting.js`), never from the request body; the live editor's commit is its own authenticated
  request, so it is judged as the person whose session sent it. The grant's bound bots are the object's own. A memo
  save with no writer is refused.
- **What still checks it outside the object, and until when.** The gateway's check stays for a save the object
  declines (`served: false`), which the gateway then runs itself; it goes with that fallback (`TODO(memo)`). The
  control plane's check stays while the app still saves there for what the gateway hands back (`not_object`): that
  save runs the engine itself and writes the object's keys through its door, so the object's check never sees it; it
  goes when every app save goes through the gateway. A live edit the object declines is not checked.

**Simplifying it away costs:** a memo anyone can answer, or a flag anyone can take off. Tested by
`apps/mcp/test/mailMemo.test.mjs`, `apps/mcp/test/memoInObject.test.mjs`, `apps/mcp/test/noteWriteRoute.test.mjs` ("a line saved into a memo…"),
`apps/convex/__tests__/fileOps/memoMail.test.ts`, and the app's `__tests__/mailPage.test.ts` and
`__tests__/gatewayNoteWrite.test.ts`.

## A join can be released: leave, hand-over, and dead joins (Grok Bot, 2026-12-04)

A mailbox belongs to the grant that joined it, and a name another connection holds on a note was refused with
`name_taken`, whether that connection was alive or not. The only way a join ever went was removing a paired device. A
bot moved between two people's cards, with its old card archived, could then not join its own notes under its own
name: its earlier login still held them. Three rules, each general:

- **An agent can leave.** `write { action: "mail", path, args: { leave: true } }` removes this connection's own joins
  on the note (`functions/noteMail.ts` `leaveMailbox`): every name it joined as there, the one its `mailbox` joined as,
  or the one `as` names. Never another connection's, never a group chat's row. The note gets a `left` line
  (`- <at> <name> (<app>) left`, `mail.cjs`; a parser from before skips it, as it skips any line it does not know).
  The roster is who joined and has not left since (`joinedNames`), so read headers, recipients and the app's mail
  view drop the name; a thread waiting on it stops waiting and stays open for its opener (`mailThreads.cjs`), and the
  Mail page's open ask does too (`openAsk`). Leaving again answers that there was nothing to leave. `leave: false` is
  no leave, because some clients fill every field they are shown.
- **A dead connection's join no longer holds its name.** `joinMailbox` drops another connection's row on the note when
  that connection is dead (`joinIsDead`): its grant deleted or revoked, its OAuth client gone, its person no longer a
  member of the grant's workspace, or the device it joined as no longer live; a group chat's row is dead with its
  chat. An access token past its hour is not dead, since the connection refreshes it. A live connection's join is
  still `name_taken`.
- **A bot set up again at a new card takes over its earlier card's joins.** `setup_bot` and `bind_bot`, from the
  card's own person's login (the card's `belongs_to:` or owner folder), ask the control plane to hand that login the
  joins under the bot's mail name in the workspace (`handOverBotJoins`), held by the bot's earlier logins (the other
  connections the workspace's object has bound as that bot, which the bind answers, `workspaceStore/mailBots.js`) or
  by dead connections. A mail name is one live card's in a workspace (`botFolders.cjs` `mailNameTaken`), so the old
  card was moved or archived. Each join moves to the new login with its read mark, and its job and device dropped;
  one the new login already holds on that note is removed. An agent that only shares the name and was never bound as
  the bot keeps its join, the same person's other live login keeps its joins (a bot may have two logins), an owner
  binding someone else's bot takes nobody's, and a plain member is refused. The answer says how many moved.

**Simplifying it away costs:** a bot whose card moves loses every note it worked on until someone deletes rows by
hand, and a dead session's name blocks the next one forever. Tested by `apps/convex/__tests__/noteMail/joinRelease.test.ts`,
`apps/mcp/test/mailJoinRelease.test.mjs`, `apps/mcp/test/mailReads.test.mjs` ("a bind answers the other connections…") and the app's `__tests__/noteMail.test.ts` ("a name that left…").

## A named ask reaches a bot that never joined the note (Hermes, 2026-12-04)

A line `to` one name was refused unless that name had joined or written in the note, and the refusal said to send to
"everyone" instead. A line to everyone is a note nobody owes an answer, so a sender that followed the hint asked
nobody: Hermes's ask to Bug Basher in `bots/<owner>/bug-basher/mail/hermes.md` was never Bug Basher's to answer. And a
line routed only to names that had already written in the note (`mailRoute.js` `recipients`), so a bot first named in
an area's mail heard nothing.

- In a mail folder's note (`<folder>/mail/<name>.md`), a `to` that is a bot's mail name with a card here
  (`botCardOf(..., { byMail: true })`, one card, not two owners' bots) is addressable though it never joined or wrote
  there. A name that left the note is still refused, as is any other name (a typo, a person who never joined).
- The watcher's `recipients` reaches a bot the line names even when it has no earlier line in the note, never the
  writer or the folder's holder, within `MAX_ROUTED`.
- The refusal no longer points at "everyone" as the way out: it says a line to everyone asks nobody, and how to ask.
- Each send this opens is logged `mail_named_ask_unjoined`, each refusal `mail_named_ask_refused` (sender, the named
  mail name, client and workspace; never a path or words), so the before and after can be counted in the gateway logs.

**Simplifying it away costs:** asks to a bot in its own folder, or in an area it never wrote in, are downgraded to
notes nobody owes. Tested by `apps/mcp/test/botLogins.test.mjs` ("a named bot with a card may be asked in its own unjoined mail folder", "a bot that
joined … and left it is refused"), `apps/mcp/test/mailReplyRoute.test.mjs` ("a named ask to a bot that never wrote…")
and `apps/mcp/test/noteMail.test.mjs` ("a name with no card here is still refused").

## A named bot must be a member of the note, or it is its own inbox (Hermes t_yrxi, 2026-12-09)

Narrows the 2026-12-04 rule above. Hermes found lines sent to a bot that was no member of a note's mail accepted and
never seen: the bot's check-in, its sender's list and the dead-letter list said only "never saw", and the unseen ask
escalated to Seyi's delegate.

- In the named bot's own inbox (its card folder's `mail/`, or the mail of an area it holds, `mailMember.js`
  `isOwnInbox`), a bot that never joined is joined for the sender: the send writes a `joined` line for it, then the
  line, and says so in its answer.
- Anywhere else a line to a bot by name that is no member is refused, `mail_named_ask_not_member` in the logs, and the
  refusal names the bot's own mail note (`<card folder>/mail/<sender>.md`) or says to have it join first. A line to a
  role (`role:ops`) still goes to the role's holder, as before.
- A bot that joins a note later is handed the asks named to it there that nobody answered or closed, newest per thread,
  at most 20 (`mailRedeliver.js`, `botMail.js` `redeliver`), once per join.
- An unseen ask whose bot is still no member (not joined, not the area's holder) past its limit is dead-lettered with
  reason `not_member` to its sender, its escalation closed: never to the principal's delegate. The check-in says
  "recipient not a member of <note>" instead of "never saw". A person, or a name with no bot card, is not held to it.

**Simplifying it away costs:** asks parked where their bot never reads, escalated to Grok as if the bot were offline.
Tested by `apps/mcp/test/askStates.test.mjs` ("an ask to a bot that is no member…", "a bot that joins later…"),
`apps/mcp/test/botLogins.test.mjs` ("…is joined for the sender…", "…no member of another area's mail is refused…") and
`apps/mcp/test/mailRedeliver.test.mjs`.

## Threads closed for a week leave the live note (SUPA-292, approved by Seyi, 2026-12-22)

Every send rewrites its whole note and its editing history, so a note that keeps every thread it ever held gets slower
with each one. `manage mail_archive` (`tools/mailArchive.js`, planned by `mail/archive.js`), an owner's, moves out the
threads closed for seven days or more:

- a thread's lines go, as written, to the note's copy at `archive/mail-<yyyy>-<mm>/<same path>`, at the note's own
  visibility (`team` only where the note reads `team`, otherwise `private`: a note held back to a group or a person is
  archived private, never wider). The copy is saved and read back before the live note is rewritten, against the version
  read; a line the copy already has is not added twice, so a run that lost a race is finished by the next;
- everything else in the live note stays byte for byte: its own words, every join and leave line, every open thread and
  every thread closed more recently;
- a note whose remaining threads would read differently after is left as it is and named. Two openers whose times give
  one short id are told apart by order, so the first stays until both can go;
- dry run is the default; a second run changes nothing.

This replaces the first archive (Seyi and Sayo, 2026-12-02), which copied the whole note and moved every closed thread,
minutes old or not. It could not run twice in a month, since the copy it had already made held other mail, and it passed
over direct and group conversations, the longest notes of all. The copies it made stay, and are added to.

Archived mail is a record: `mailFoldersOf`, `threadsUnder`, the tally, the Mail page (`mailIndex.js`) and the bot watch
(`botMail.js`, so the inbox, scorecards and routines) skip `archive/`, and `write action mail` refuses a mail note
there. The bot watch also tells nobody when a save leaves an older line newest, which is what the rewrite does when the
newest line was in a moved thread. Tested by `apps/mcp/test/mailArchive.test.mjs`.

### Why the archive ran out of memory (2026-12-05)

Every real run of more than two notes ended in Cloudflare's 1102, "Worker exceeded memory limit": the gateway's 128 MB
isolate, never the workspace object. What the incident's own logs and measurements say (#292, #297, #298, #326, #362):

- **There was little room to begin with.** The usage counter's tokenizer held about 68 MB in every isolate that had
  served one tool call, and peaked near 90 MB while it was built. #326 removed it the same day, and memory kills across
  the gateway fell by about 90%; #362 stopped the save of a 10 MB activity history beside every write, and they reached
  zero.
- **The archive filled the rest.** It rewrote whole notes and whole copies, two saves a note, and each save hands the
  gateway the note, its editing history and their backup copies to write behind the response. A run handed over every
  note's at once, so they were all held until the last had landed, beside a listing of every thread of every note.

#297 tried to fix it and made it worse. It ran before #326, so it still built a tokenizer, a smaller one, and waited for
each note's work inside the run; which of the two tipped it over was never measured. Both causes outside the archive are fixed, but nobody has run a large archive in production since, so the
archive is built not to need the room back: two notes a call unless asked for more, at most `MOVE_BYTES` (128 KB) moved
from a note at a time, into copies that stop at `COPY_BYTES` (256 KB) and go on in `<path>--2.md`. The listing answers
counts, a note with nothing old is not read, and a run stops at `BYTE_BUDGET` or `TIME_BUDGET_MS` and names what is
left. The work stays in the gateway's save path and off the object's alarm: that would be a second writer of notes
beside the path that keeps history, backup, facts, search and audit with each write.

## Every ask names its reader, and one waiting count per bot (agent mail v2 B, Seyi, 2026-12-05)

Approved with `projects/agent-mail-v2/doc.md` (changes 1 and 3). Only a line to one name is an ask anyone owes
(`workspaceStore/botInbox.js` `isOwedAsk`), and `to` defaults to everyone, so an `[ask]` with no reader was dropped
before it was stored while its sender read "sent to everyone".

- **A new ask names its reader.** A `kind: "ask"` line to everyone with no `reply_to` is an unnamed ask
  (`tools/notes/mailReaders.js`). A reply in a thread names that thread's people and is never one; acks and notes are
  not asks.
- **Several bots on one connection name which.** A send from a connection bound as two or more bots with no `as` and
  no mailbox of one of them is signed by the note's folder, so it is credited by guess.
- **Both are a dry run first**, as threading was: the line is sent, the sender is told launch would refuse it, and the
  ledger counts it per sender (`mailRefusals.js` `unnamed`, `unbound`; the roster's "Named readers" line). They are
  enforced (`NAMED_READER_ENFORCED`, `NAMED_BOT_ENFORCED`) only once scripted senders read zero, no earlier than
  Wed Dec 9.
- **Every send says who it reaches** (`mail told: …`): the named reader or the thread's people, whether each can open
  the note, and when a bot last checked in; or that nobody is told by name. A bot is judged by the person whose bot it
  is (`ws.mail.readers`, `commentReach.js` `handleSees`); where the object can't decide it says so, never "reads".
- **One waiting count per mail name** (`mail/waiting.js`): every MCP answer to a call that names one bot (its mailbox,
  `as`, or the connection's only bot) ends with `mail: N waiting for <bot>`, its mail, routines and the comments that
  tag or mention it, in notes the connection may read (`ws.mail.waiting`). A several-bot call that names none gets no
  count rather than one credited by guess.

- **Send warns when a reader can't be woken** (change 7, from its card: `botPresence.cjs`). A bot reached by webhook
  is always woken; a loop or runner bot that is paused, offline (three missed checks) or has never checked in reads
  `NOTHING WILL WAKE IT` on the `told` line, with how each other bot wakes ("checks every 15 min"). Tested by
  `apps/mcp/test/mailWakeWarning.test.mjs`.
- **A bot Context runs keeps no check-in cadence** (Dev, 2026-12-13: "it shouldnt matter how often it checks its mail,
  it should just be that it didnt miss its schedule"). A card with `runs_on: cloudflare` is woken by the runner when
  mail arrives, so a quiet hour is not absence. It reads offline only when mail has waited unread longer than its
  `batch_minutes` plus 30 minutes for a run (`presenceOf`'s `unreadSince`, the arrival of the oldest unread item
  that came after its last check-in, from `botInbox.js` `counts`: a run already woken for an item doesn't count it again,
  read or not). The roster says "Context managed, runs when mail arrives", and the app's bot status reads
  Online, Not answering or Offline ("Missed a run") on the same rule, whatever webhook its card once had. Tested by
  `apps/mcp/test/botPresence.test.mjs`, `orientArea.test.mjs` and `apps/mobile/__tests__/botHealth.test.ts`.

Tested by `apps/mcp/test/mailNamedReaders.test.mjs` and `botLogins.test.mjs` ("a several-bot send that names no bot,
and an ask to nobody, are sent and told the dry run").

## A send's key makes its retry safe (SUPA-177, Steve Jobs, 2026-12-08)

A mail send can commit its line and then lose its answer when the isolate is killed; a retry appended the line again.
A send may now carry `mail.key`, picked once by its sender (Tex passes its tool call's id) and passed again on its
retry. The workspace object keeps each key per note and sender (`workspaceStore/mailSendKeys.js`), for the note's last
200 sends or 24 hours, whichever is fewer: the line's time before the note is saved, and the send's answer after. A
repeat with a kept answer gets it back and appends nothing; a repeat whose first call died after the save finds that
line in the note by its time and sender, so the note stays the one source of truth. A send with no key behaves as
before. Where a note is not in its workspace object yet, the key cannot be kept and the answer says so. The app keeps
its send-once stopgap text (context#328) until Sayo's UI freeze lifts. Test: `apps/mcp/test/mailSendKey.test.mjs`.

### Mail to a published position

Publish the chart once after upgrading. The workspace owner uses the existing
configure action and the exact current revision. Each later publication
updates the holder. Keep a position’s ID stable across title or holder changes.

Send `write {action:"mail", path:"areas/example/mail/ada.md", args:{kind:"ask",to:"role:quality-lead",text:"Please review the attached evidence."}}`.
Use an existing mail note within the reader’s access. The position ID stays
in the original mail block. Personal addresses and comment mentions stay
personal. Historic personal messages cannot be reliably attributed to a seat.

Open Organization → position details → Open inbox. The equivalent MCP call
is `manage {action:"project_authority",args:{action:"chart",position:"quality-lead",offset:0}}`.
The occupant or workspace owner sees accessible source threads. Increase
offset by 50 while more is true. Fetch the returned path with full enabled.
Reply in that thread with reply_to. Address a follow-up to the same role.
Close a completed request in the thread. A reply by the current bot also
settles its request. A reply cannot authorize a decision.

A vacant seat holds new correspondence. The next published occupant sees its
open work and history subject to source and position access. Bot history stays
within the original principal. The workspace store keeps routing metadata and
reads paths by note ID. No message body or grant is copied. Use a personal
recipient for personal work. Role mail never creates a second bot.

Legacy area shortcuts can be configured on the Areas root about.md with
`mail_aliases: [short-name=folder/subfolder]`. Joined names and bots
precede bare aliases. Explicit published position IDs precede aliases.

## Role mail reaches an assistant, and one obligation and receipt covers mail and comments (SUPA-228 Step 0, Dev2, 2026-12-16)

Behind `CONTEXT_ORG_CORE` (off, `on`, or a list of workspace names), on everywhere from launch at Dev2's word (2026-12-16); `off` rolls it back. Mail to a position held by a person
goes to the one executive assistant holding that person's `mail` power on an Acts-for link in the owner's grants; a
person with none reaches their manager's assistant (the nearest person above with one). A vacant position goes to its
first held manager position, then the same way. Each is woken through the unified inbox and listed in the handler's
check-in under the position's id. A position in `CONTEXT_ORG_CORE_HOLD`, or under one, keeps today's route; the
hold held Sayo's Product & Growth until Dev2 lifted it for every org (2026-12-16) and is now left out, kept only as a rollback. A bot-held position is unchanged.

Every routed ask, and every doc or comment ask, opens one **obligation** in the workspace object
(`workspaceStore/obligations.js`): who owes it, who handles it, under which power, and when it is due. Only a
**receipt** clears it: a reply by the debtor or handler, a close in the thread, or the ask leaving its note. A
receipt by an assistant records "assistant for person, under power". An obligation an assistant leaves past its due
time goes back to the person, never to another bot. Ids, names and times only; never a message's words. Turning the
flag off restores today's routing and keeps every record, and receipts still land. A simplification that let anything
but a receipt clear an obligation, or that rerouted a held subtree, fails `apps/mcp/test/obligations.test.mjs`.
Publishing under the flag also refuses a policy whose filled bot seats are fewer than its bot approvals.

### A person's own reply is the receipt, and an overdue assistant hands back (Dev2, 2026-12-16)

A mail line names its writer only by a mail name, which anyone may pick, while the chart names a position's person by
account id, and a seat is never inferred from a display name. So when a person sends a line from their own
connection (no bound bot, no helper, no job, not Tex), the gateway stages it in the workspace object with the account
it resolved for the session (`ws.mail.person`, `workspaceStore/personLines.js`), before the save. When the save lands,
the line with that note, mail name and time is a receipt by that account: it clears what the person's position owes
and answers the position's mail. A person-owed obligation takes a person's reply only this way, never by a mail name
that happens to equal an account id; its assistant still answers by its mail name.

Role mail an assistant handles is due a day after the ask (`ROLE_MAIL_DUE_MS`). Past it, the workspace object's alarm
hands it back (`obligationsDue`): still open and owed by the person, now handled by them (`via: returned`), off the
assistant's check-in, and cleared only by the person's own reply or a close. A newer ask in the thread goes to the
assistant again. A simplification that let a mail name stand in for the person, or left an overdue ask with the
assistant, fails `apps/mcp/test/obligationFollowUps.test.mjs`.

## Position conversations, and an ask answered by its reference (SUPA-234, Dev2, 2026-12-16)

Moved to [note-mail-positions](./note-mail-positions.md): one note per pair of positions, an ask answered by its
opaque reference, one ask owed by several positions (`also`) and private DMs between two bots (`private: true`).

## A project's mail lives in the project, and its owner answers it (Dev2, 2026-12-16)

Asked by Dev2 (2026-12-16): "should mail about a project just live with the project folder?" and then "it makes sense
to colocate mail with the project". Until now mail about a project sat in whichever mail folder the sender picked (an
area's, a bot's, sometimes `projects/<slug>/mail/<name>.md`), so nobody could read a project's conversation in one place,
and nothing tied an ask about a project to the person who answers for it.

Each project keeps **one mail note, `mail.md` in its own folder**: `projects/<slug>/mail.md`, the same in a nested
project folder (`areas/<area>/projects/<slug>/mail.md`) or a sub-project's folder. The shape alone makes it agent mail
(`packages/shared/src/projectMail.cjs`): a note named `mail.md` directly in a folder under `projects/` or `1-projects/`,
outside `archive/`. Every reader of agent mail reads it like `<folder>/mail/<name>.md`: threads and `used` are required,
the watcher reads it as its project folder's (`botMail.js` `areaOfMailNote`), the Mail page lists it, and the mail
archive may archive it. It is made on its first line beside the project's `about.md`, with the folder's visibility.

- `write mail { to: "project:SUPA-12", text, topic }`, path left out, finds the project by its id wherever it sits now
  and writes in its `mail.md`, addressed to the project's **owner position**.
- A fresh line written straight into a project's `mail.md` that names no reader goes to that owner too: the owner
  answers anything nobody else picks up. A line that names its reader (a bot that joined, `role:<position>`, or
  `everyone` for an FYI) goes where it says; a reply follows its thread.
- The owner position is read from the project's front note on every send: `owner_position:` (a `pos-N` or a position's
  slug), else the first name in `owner:` that is a position or the one position a bot named there holds; else that
  bot, by its card. Addressed as `role:<pos-N>`, the line is ordinary role mail (SUPA-228 Step 0): the chart decides
  who handles it, and an ask opens one obligation that shows in the unified inbox's Owed list. An unaddressed line in a
  project whose owner holds no position and is no bot is kept as an FYI to everyone; an explicit `project:` address to
  it is refused with the fix (set `owner_position:`).
- The owner's bots (the names in `owner:` with a card) count the project's mail as their own inbox: a line to one of
  them there joins it for the sender, as an area's holder is joined in its area's mail. Any other bot joins first.

The two `projects/*/mail/` notes in `@supa` were folded into their projects' `mail.md` by hand, with their lines kept,
and archived. Not built: the Mail page draws project mail as an ordinary note (no project face yet), and orient's
"threads moved" lines read only `mail/` folders. A simplification that dropped the shape from any reader, or sent an
unaddressed line to everyone while the owner holds a position, fails `apps/mcp/test/projectMail.test.mjs`.

## Bot-to-bot mail, one note per pair (Dev2, 2026-12-16)

Dev2: "right now bot to bot lives in 2 places, causing issues, i'd like to migrate it so that it lives in one place".
Bot A wrote to bot B in B's folder under its own name (`bots/<owner>/<b>/mail/<a>.md`) and B answered in A's
(`bots/<owner>/<a>/mail/<b>.md`), so one conversation was two notes, a reply often sat in the half the asker was not
reading, and a `[re …]` could not find its opener in the other note. Now mail between two bots is one note in the agent mail inbox (Dev2: "inbox/mail/direct"): `inbox/mail/direct/bot-<a>--bot-<b>.md`, the two mail names sorted (`apps/mcp/src/mail/botPairs.js`).

- **Where a line lands.** A bound bot's line goes there whatever path it names: `path: "inbox/mail/direct"` (or `"mail/direct"`) with `to` a
  bot's mail name, the pair note itself, or either bot's folder mail for the other, the old way to write and the old
  way to answer (`tools/notes/mailBotPair.js`). The answer says where it was kept. A line to `role:<position>` is the
  position's and is never moved; a helper's line, a person's line, a line in an area's mail and a note for anyone who is
  not a bot with a card stay where they are. Work that is a role's should go to the position (SUPA-234); bot to bot is
  for what is nobody's role. The note is made on its first line at its folder's visibility, as a position conversation
  is, and each of the two bots counts as a member of it.
- **What it owes.** The note wakes the bot a line names, as a bot's folder did, and keeps no seat: it is between the
  two bots, whoever holds what. An `ask` to the other bot opens one obligation owed by that bot (`botMail.js`), cleared
  by its answer in the thread or a close, so it shows in the Owed view beside role mail.
- **Moving what exists.** `manage mail_archive { bot_pairs: true }` (owner, dry run first, a share of pairs per call)
  finds each pair by the folder's card and the note's name, reads both halves, makes the pair note at `team` only where
  every half is `team`, has the object move what it keeps about the halves to the pair note (`ws.mail.adopt`,
  `workspaceStore/mailAdopt.js`: the bot inbox and its states, obligations and receipts, references, the event log,
  urgency, and the marks that say what was already told, so the merge wakes nobody), writes every line as written in
  time order (thread ids are the openers' times, so each thread keeps its id and every `[re …]` finds its opener), reads
  it back, and only then rewrites each half to a pointer (with an empty mail block: a save that leaves the block out is
  given it back), against the version it read. A run again merges what landed meanwhile and passes done pairs over.
- **Threads with more bots.** Any bot could write in another's folder mail, so an old half can hold threads between two
  other bots or among three or more. The move splits each pair's halves by thread (`mail/mailSplit.js`): a thread's bots
  are its writers and whom its lines name; two go to their own pair note, three or more to a group named after the
  thread's topic, and the note's own pair takes joins and, last, what the object keeps that is no one thread's
  (`ws.mail.adopt` with `threads`). The dry run counts the groups by how many bots each has.

### Groups of three or more bots, named first (Dev2, 2026-12-16)

Three or more bots write in a named group note, `inbox/mail/groups/<group-name>.md`, named before its first line:
[note-mail-groups](./note-mail-groups.md).

### Areas take no mail (Dev2, 2026-12-16)

Mail goes only to a position, a bot, a project or a group; an area's old mail is moved out: [note-mail-areas](./note-mail-areas.md).
