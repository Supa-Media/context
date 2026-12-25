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
  3 minutes (90 seconds while it ran on the small model) and the next one is told. If a person was still waiting (a slow
  provider can use up a turn before a reply is sent), the next turn only answers them and has 4 minutes; the rest of the
  work is in the turn after.
- **It runs on the card's own model** (`model`), on every turn. Until 2026-12-24 it ran on the small one, and Seyi, whose
  CTO bot is set to Opus, got its answers from Haiku: "why does the orchestrator always respond in Haiku, it is the most
  infuriating thing ever". It also decides who does what, so every turn has the model, not only the ones that answer a
  person. A session started on another model is not gone on with. When a sign-in hits its limit the run ends and the
  next one starts on the next sign-in, on the same model. Each thread's model follows the size the coordinator gives it,
  and a size the card names no model for is never smaller than the card's own (`modelClasses.cjs`). The reply slot of
  every other bot answers on the card's model too. `CARD_MODEL_REPLIES=0` on the runner Worker goes back for both.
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

**Work it chose to leave wakes it once, not after every turn.** On 2026-12-24 one mail a bot had marked as on it cost two
more model turns after each turn that did something: 26 of 74 turns in one run had nothing to do. A row or an ended
thread it has looked at twice and left no longer starts a turn by itself (`leftOf`). It is still in every wake's
snapshot, and it counts as new work again when its version changes or after a thread has held it. Finishing a thread
also names the rows its own reply left open, so they are settled in the same turn. The standing rules say a bot's line
that asks nothing gets no reply and no thread: two bots had been waking each other with thanks.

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
