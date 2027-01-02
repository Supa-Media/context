# What a bot is doing about your message

Approved by Seyi on December 24, 2026 from the Agent Mail mock ("when I message a bot, I want to see when its read, and
I also want to see that it is working, similar to how claude does it"; SUPA-290). The words are short on purpose: the
first mock's sentences were turned down as too wordy.

## Read is kept by thread, by the bot, through a message

- One note holds many threads, so a note's receipt can't say a message was read. `ws_mail_bot_reads`
  (`apps/mcp/src/workspaceStore/mailRows/botReads.js`) keeps, for each bot and thread, the newest message handed over and
  when that one was first reached. A list of threads hands over none.
- Only a connection bound as the bot moves its mark. "Not read" is said only of a message sent after the bot's marks
  begin; where nothing is known, nothing is said.
- People's own marks (`seen.js`) stay private to them.
- Reversing it fails "opening one thread leaves the others unread" in `apps/mcp/test/mailBotReads.test.mjs`.

## Every sign is known, and ends by itself

| Word | What is true |
| --- | --- |
| Read 2:15 PM | The bot was handed this message then |
| Writing | Its reply slot is answering |
| Working, or its own step | Its run was started for this thread, or holds it |
| Stopped | The run failed or was stopped, and left this message unanswered |
| Paused | The bot is paused or out of budget |
| Not picked up yet | Not read 5 minutes after sending, or 45 for a bot run outside Context |

- Which threads a run is on is `infra/bot-runner/src/workSignal.js`: the box says it and the runner checks it. Each entry
  says until when it holds. A run that dies without a word stops saying "Working" then, and the page counts that down on
  its own clock (`packages/mail/screens/app/data/signs.ts`).
- A coordinator (SUPA-325) is on every person's message its run was given, claimed or not: it answers a person itself, or
  starts a thread with no claim, so claims alone left the first real run saying nothing (Torvalds, Dec 24). The sign ends
  at the bot's answer; an "on it" (`ack`) is not one. A bot's message still needs a claim. Reversing it fails "a coordinator is on a person's message it
  has, claimed or not" in `infra/bot-runner/test/workSignal.test.mjs`.
- A bot run outside Context never says it is working: nothing there tells us.

## A bot on Tex says it too, from what its workspace hears

Reported by Dev on 2026-12-27: "messages sent to our bots dont show the time lapse, the status messages". The bots had
moved to Tex, which reads a message without the runner or the computer queue that wrote these signs. Nothing new is
asked of Tex: every step of a turn already passes the workspace object, so it writes the signs itself
(`apps/mcp/src/workspaceStore/texSigns.js`).

- **Working** starts when Tex takes the message and ends when Tex ends that run's grant. A message that joins a turn
  already going shows Working with it. A turn with nothing heard of it stops saying so after 25 minutes.
- **Read**: Tex hands the bot the words themselves, so the bot never opens the note. The message a turn starts on is read
  then; one that joined it is read once that turn is over, not before.
- **The step** comes from the turn's run on a computer, by its tool's name, in the same fixed words
  (`packages/shared/src/botDoing.cjs`). A bot on our own models has no such run, so it says "Working".
- **"Waiting on its helpers"** stands after the turn while a helper it started goes on, for an hour with nothing heard.
  The helper's wake takes the same threads up again, and the time goes on from the same start.
- **Stopped** is a turn Tex lost after it may have acted. One delivered again goes on saying Working.
- **While its computer is away** and its card lets Cloudflare answer, the box says how it is, as for a bot in the cloud.
- **The model by the bot's name** is the one that answers. A coordinator answers people on its card's
  `model_people:`, else its `model_small:`, so that is the name shown (`packages/shared/src/turnModel.cjs`, which the start itself uses).

A sign that can't be kept never holds up a message or a run. Reversing any of these fails
`apps/mcp/test/texSigns.test.mjs`.

## An update is not an answer, and the row says so

Asked by Dev on 2026-12-24, of a topic that said "Waiting on" under the bot's own reply: "sometimes a bot updates even
though it isnt actually done". Where whoever a thread waits on has sent an `ack` since the last message to them, the
topic's row, the line under the question and Needs you say "Urkel replied, not done yet". The thread still waits on them
(`mailThreads.cjs` is unchanged), so nothing owed is dropped, and asking again says "Waiting on" again. It never says
"working": an update proves nothing of a run, and the signs above say that. The gateway works it out as it reads
(`mailRows/progress.js`), as `progress`; no row keeps it. A chat's own mark for an ask past its deadline is as it was.
Reversing it fails "a bot's update leaves the thread waiting on it and says so" in `apps/mcp/test/mailRowsChats.test.mjs`.

## A step is shown only to someone who may read the work it is about

A step is the bot's own words. One helper can hold work from several notes, and its step may be about any of them, so
the runner sends a step only where all of that helper's work is in the thread's own note. Whoever may read the thread may
then read the step. Reversing it fails "attack: a step is never sent for a helper that holds work in two notes" in
`infra/bot-runner/test/workSignal.test.mjs`.

A coordinator answers from its main session, which keeps no steps. It says what it is doing by the tool its turn last
called (`coordinator-now.json`, written as the turn goes, since its log is written only once the turn is over), in words from a fixed list (`packages/shared/src/botDoing.cjs`: "Reading notes", "Starting a helper"). Only the tool's name leaves the box,
and one not on the list says nothing. Reversing it fails "attack: a tool nobody listed, or words the box made up, are
never shown".

## The time counts beside the words

Asked for by Dev on 2026-12-24. "3m 5s" counts from the message, or from when work on it began if that was later, so a
run older than the message does not lend it hours. Every report of a run gives the run's own start, a reply slot's too,
so the time never goes back. A screen reader is told the words, not the seconds.

## Only the face moves

The bot's own eyes look left, right and blink every 4 seconds; a bot with a picture fades to two thirds and back. It is a live
indicator, the one kind of loop the UI guide allows, and it is still under reduced motion.
