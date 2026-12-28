# A bot can be a coordinator of its own threads (SUPA-325, Seyi, 2026-12-23)

Seyi: "I wanted each bot to effectively be a coordinator of many threads, not a coordinator on top of all these bots."
A bot whose card says `coordinator: on` answers people and hands out work, and its threads do all of it. On Dec 23 a
person wrote while a bot's helpers were still working, but its main session had already ended, and the message waited
21 minutes. A coordinator is there for as long as a thread is.

- **The main process is a loop, not one long session** (`infra/bot-runner/src/coordinator.mjs`). It waits on the inbox,
  the runner's signals ([coordinator-signals](./coordinator-signals.md)) and the threads' result files, and wakes a
  model only when one of them changes. Waiting costs nothing. A person's message wakes it at once; other events that
  arrive together are one wake.
- **A turn does no task work, and cannot.** It gets Context and nine thread tools (`coordinatorTools.mjs`): start,
  nudge, stop, finish and restart a thread, settle a row, read the work, a report or a pull request. No shell and no
  file tools are offered, and anything else is denied by the command line, not by the prompt. Each turn is stopped at
  90 seconds and the next one is told. If a person was still waiting (a slow provider can use up a turn before a reply
  is sent), the next turn only answers them and has 4 minutes; the rest of the work is in the turn after.
- **It runs on the card's small model** (`model_small`). Each thread's model follows the size the coordinator gives it,
  after the card's `helper_models:` line. From 2026-12-24 until 2026-12-25 those turns, the reply slot, and unnamed
  helper sizes ran on the card's own model (context#1557). Seyi, 2026-12-25: helpers and routine turns may use a smaller
  model than the orchestrator again, and a card may pin helpers to small, medium or large, or to a ceiling or floor.
  A session started on another model is not gone on with. When a sign-in hits its limit the run ends and the next one
  starts on the next sign-in, on the same model.
- **It knows how its people want to be written to.** It starts without reading its long notes, so "Eastern time only" was
  in Context and in none of its replies. One short note beside a person's bots, `people.md` in the folder that holds
  them, is read as a run starts and given to every turn and every thread (`peopleNote.mjs`). It decides wording only and
  allows nothing. The coordinator adds a line when a person tells it something new. No note, or one that can't be read,
  changes nothing.
- **Each wake starts from a snapshot built in code**: who still waits for an answer, every thread with its checklist
  ("3 of 5 done, now: ..."), and the work not started. The model never has to remember what is open.
- **Its session goes on across runs**, kept in the bot's home. Past 60,000 tokens it is replaced by a new one that
  starts from the last 20 turns' one-line records.
- **No second answerer.** The parallel reply slot is not started beside a coordinator, because the main inbox is
  always read. Every other bot keeps the slot.
- **A task it made itself outlives the run.** Work with no row in Context is saved when the run ends and is in the next
  run's first snapshot.
- **Claude Code and Codex have it** (`coordinatorModels.mjs`), the same loop with each one's own command. Seyi,
  2026-12-23, asked for it on all bots. Codex gets a configuration of its own: its shell, helpers and web search off, a
  read-only sandbox, and Context and thread calls approved in advance, because with nobody to ask Codex refuses them and
  the person gets no answer. A bot on its backup harness while its own rests is a coordinator there too. Antigravity bots
  run as before whatever the card says.

**Codex's code mode stays on.** The GPT-6 models call every tool from a script that Codex runs in its code mode, so
turning that off with the shell took away Context and the threads as well. The first real Codex coordinator run
(2026-12-24, 12:22 AM ET) said it could not reach its tools, did nothing and still ended clean. Code mode gives no shell:
its scripts can call only the tools the run has. `test/coordinator.test.mjs` fails if it is turned off again.

**A person who writes mid-turn is told to that turn (SUPA-430, 2026-12-25).** The loop reads the inbox between turns, so
a message sent during one waited for the whole of it: of 12 replies slower than a minute that could be placed, 9 had a
bot that was up and in a turn. Claude Code now runs `midTurnPeople.mjs` after each tool call. It says who wrote and
where, never the words, and the turn answers before it goes on. The message still gets a next turn, at once, unless this
one sent its thread an answer and the work list, read again since, no longer has it. So an ack without a thread is not
lost, nor is a message the list shows late. The turn is not stopped instead: a stop in the middle of a call leaves nobody sure what was done. A second answerer beside it was ruled out
above. Codex has no hooks here and works as before. Off switch: `MID_TURN_PEOPLE` on the runner Worker.
`test/midTurnPeople.test.mjs` fails if this is reversed.

**A coordinator that reaches no tool has failed.** That first Codex run ended clean, so nothing tried again. A run in
which no tool call was ever answered, and which failed or left work it was shown, now ends as `error_no_tools`: a failure
with words of its own, its session dropped so the next one doesn't start by believing it has no tools, and the next runs
are ordinary main sessions for three hours. The bot's model is not rested, because the way it ran was at fault.
A run that was offered both servers' tools and used none is a choice, not a failure: on 2026-12-24 Steve Jobs left nine
rows it had already settled, and answered as an ordinary bot for three hours for it.
`test/coordinator.test.mjs` and `test/signals.test.mjs` fail if this is reversed.

**A box is known by the image it started from.** On 2026-12-23 two bots' first coordinator runs ended at once: their
runs had spanned the deploy, so their old boxes were kept under the new image's name and came back without the loop's
files. The image is now noted when a box starts (`boxImage`), and a box is not kept or reused once a deploy has changed
it. A box that still lacks the loop runs the ordinary main session once, and the next run starts from the current image.
`test/workspace.test.mjs`, `test/warm.test.mjs` and `test/signals.test.mjs` fail if this is reversed.

**A thread already settled never wakes it.** On 2026-12-23 a bot stopped a thread and restarted it in one turn, so the old
thread's result was never shown to a turn, and the model was woken for it every 15 seconds with nothing to do. A result
whose thread is no longer open is now passed over without a turn.

**Work it chose to leave wakes it once, not after every turn.** (What it could have started is now started for it: see
below.) On 2026-12-24 one mail a bot had marked as on it cost two
more model turns after each turn that did something: 26 of 74 turns in one run had nothing to do. A row or an ended
thread it has looked at twice and left no longer starts a turn by itself (`leftOf`). It is still in every wake's
snapshot, and it counts as new work again when its version changes or after a thread has held it. Finishing a thread
also names the rows its own reply left open, so they are settled in the same turn. The standing rules say a bot's line
that asks nothing gets no reply and no thread: two bots had been waking each other with thanks.

**Work it could start is never left while a thread is free** (SUPA-473; Dev, 2026-12-26: "bots arent using their helpers",
"ideally all helpers are running at all hours"). The standing rules always said to fill every slot, and nothing made it:
on the afternoon of 2026-12-25 about 12% of the helpers the bots may run were running. These rules now hold it
(`infra/bot-runner/src/keepBusy.mjs`):

- **What it leaves is started for it.** Before the loop would rest or end, a row it can act on and hasn't started is named
  to it once. If it leaves the row again, the loop starts a thread on it, most urgent first and one thread to a project,
  and says so in the next wake. Never a person's message, a row on hold or waiting on somebody, a row marked as on it, or
  a project another thread is on. The same row is not started twice in 6 hours, unless the first start led to a new pull
  request. A row that must wait is recorded as blocked, so a bot that has nothing to do still rests.
- **Straight on to the project's next change.** A finished thread used to settle its project's row for the whole run, and
  the row looks the same after a change as before it, so the next change waited for another run, hours later. While the
  bot holds the project, its row now comes back when a thread on it ends. Each new pull request earns another return, up
  to 12 in a run. Work that opened none earns one, to be passed on, blocked or finished.
- **What blocked work waits on is picked from a list** (`blockers.mjs`): a person, a bot, a date, a pull request or a
  check, and which one. On 2026-12-26 two bots recorded work as blocked "until a helper is available": their box had
  refused a start while heavy commands ran, and a blocked row is hidden for up to a day. The first fix matched those words
  in the bot's own reason, and Seyi turned that down the same night: "we have to limit the options and make the llm
  choose from a list of valid options". No free helper isn't on the list, so there is no wording to get past. Naming
  itself, a date gone by, or a pull request or run that is over is refused too. A name's form is checked, not that
  somebody has it. The gateway logs each block that reaches it from a runner's bot as `work_block`: which
  choice, the name, until when, and whether it was kept or handed over (`apps/mcp/src/orient/blockLog.js`). One the list
  refuses never leaves the box, so only the run's session note has it.
- **A row whose project a thread is on isn't blocked, it is given to that thread** (`settle_work`). On 2026-12-26, 4 of 50
  blocks waited on work the bot's own thread was doing. The block stands for a person's or an urgent row, a check of the
  work, and once the thread has ended.
- **A wake says how many threads the box has room for** (`room`) when that is fewer than the limit leaves free. With none,
  the loop spends no turn asking for starts: it tries again every minute and when a thread ends.

Every limit stands: the loop starts threads with the same `work thread` command, so slots, the box's memory and the end of
a run refuse it as they refuse the bot, and a bot told it is close to its daily limit is started on nothing. It fills no
slot for its own sake: with no work left, threads stay free. In the simulator, bots that start half their work by
themselves went from 8% to 50% of helpers used (`--starts 0.5 --projects 12 --hours 6`, seeds 1 to 3); a real bot's
reports can still be wrong about what is done, which no simulated day shows. Off switch: `KEEP_BUSY` set to `0` on the
runner Worker. `test/keepBusy.test.mjs`, `test/blockers.test.mjs` and `test/sim.test.mjs` fail if one of these rules is reversed.

**One thread keeps a project's asks.** Seyi, 2026-12-26: "if there's a bunch of asks related to a project ... that should
probably just be one helper", and "helpers should run for like a decent amount of time". That night 4 in 5 threads were
started on one ask and half were over in 6 minutes. A thread on Codex reads nothing while it works, so a new ask on its
project had to wait for its end or go to somebody new, who read the project from the start.

- **The rules say to bundle first** (rule 5 in `coordinatorPrompt.js`), before any thread is started: one bundle to a
  project, and small asks about no project five to ten together. Seyi, the same night: "we should have clear instructions
  to the orchestrator". The old rule only said to group rows of one outcome.
- **A running thread can be given more** (`add_to_thread`, `threadMore.mjs`). What is added waits until the thread is
  through with what it is on. The pool then goes on in the same conversation under the same id, and the parts end as one
  result. A nudge to a Codex thread takes the same way. A row it never reached goes back on the list.
- **A start takes the project's other open rows along, and goes to the thread already on the project if there is one.**
  The bot keeps the choice, from a list of reasons and not in its own words (`apart`): an independent review, work on
  other files, or something that can't wait. A person's message, an urgent row and a QA, UX or
  live check are never moved: the first two can't wait, and who did the work can't check it.
- **Something new in a row a thread has is shown at once** (`news`), where it used to stay hidden until the thread ended.
- **Small asks started one by one share a thread.** In the first four hours of the rules above, 3 in 5 helpers still did a
  single ask, and 1 in 4 did one and was over within 2 minutes. A bot that starts a small thread on mail or a comment about no
  project now has it given, with its brief, to a small one that started less than 5 minutes ago, up to 5 asks. The same
  list of reasons keeps one apart.
- **What a bot leaves is batched as well**: a project's rows go to its thread, and mail about no project three to a
  thread. Three, because nobody has read how big each is; at five, bots with free helpers finished later in the simulator.

A thread holds 10 rows at most. The cost is that asks on one project are done one after another, and that a thread that
fails takes its whole batch back to the list. Off switch: `THREAD_MORE` set to `0` on the runner Worker.
`test/threadMore.test.mjs` fails if one of these rules is reversed.

**One run is one connection to Context.** Every turn is a new model process, and each opened its own connection and asked
for the same instructions and tools: one bot opened 118 in 30 minutes on 2026-12-24, a load everyone in its workspace
felt. A turn now connects to the loop (`coordinatorRelay.mjs`), which asks Context those opening questions once and
passes every tool call on as it came. It keeps no answer to a call and holds no key: the bot's grant is still put on
outside the box. If it can't start, turns connect straight to Context. The loop also reads the work list again only
after new mail or a turn that may have changed it (`changes`), and the rules say not to call `orient`: the wake already
has what it would answer. `test/coordinatorRelay.test.mjs` fails if this is reversed.

**A stop is not a crash.** `bot_run stop` on 2026-12-23 rested two bots' own models for three hours, because the run ended
like a box that died. A run someone stopped now changes nothing about the bot's health, its backup or its retries.

A coordinator's own turns are priced at the model they ran on, and each thread's at its own (`runCost`).

Off switches: remove the card line, or set `COORDINATOR` to `0` on the runner Worker for every bot at once. Reversing
it: `infra/bot-runner/test/coordinator.test.mjs` fails.
