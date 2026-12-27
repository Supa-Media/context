# A bot with a problem shows one dot, and only then

Decided by the owner (Seyi, 2026-12-23 and 24, from mocks): "for the paused, stopped etc states, im thinking this should
be clear on the left, for a quick visual indicator to see what bots may have issues", and of a first drawing with words
on every row, "looks mad cluttered I hate it, something more compact" (SUPA-292).

## What shows

- A bot that is well has no sign. One with a problem has one plain dot on its face in Agent Mail: amber while it is
  paused or out of budget, red once it has stopped or is offline. No words in the list.
- The chat's header adds one word (Paused, Stopped, Offline) and the model's short name. The reason is in the details,
  and is said with the name on hover and to a screen reader.
- This is the one exception to the UI guide's rule against coloured dots. The word beside it, and on hover, carries the
  meaning for anyone who can't tell amber from red.

## Where it comes from

The bot's runner tells its workspace when something changes (`infra/bot-runner/src/botState.js`, `POST /runner/state`):
at work or not, what is wrong, the model, today's spend, and the threads it is on. The workspace object keeps one row a
bot (`workspaceStore/botStates.js`). Agent Mail gets it with the names it already reads and hears a change on its socket,
so opening the page asks for nothing more.

- **Sent on a change, and it ends by itself.** A run is renewed every 5 minutes and stands for 12; a problem every 6
  hours and stands for 13. A runner that dies leaves no dot. A heartbeat was refused: most of it would say nothing new.
- **Not a note, and not Convex.** It is gone in hours and nobody owns it as content, so it stays out of exports too.
- **Checked against the card.** A state is taken only for a bot with a card in that workspace that says Context runs it
  and belongs to the owner named. Without that, one runner's mistake could mark another person's bot.
- **The model is the one that answers.** A coordinator's turns can run on another model than its card names, so its box
  says which, and only a model we list is taken. After Dev saw "Opus 5.6" over a reply from Haiku (2026-12-24).
- **Codes, never words.** No error text, sign-in name or line of mail is sent. The one exception is the bot's own few
  words on a thread it is working on, given only to someone who may read that thread's note.
- **The word and why are for every member who may see the bot**; a guest gets the word alone. Why was its own person's
  until 2026-12-27 ([bots-are-open](./bots-are-open.md)).
- **A bot on a computer says it too** (Dev2, 2026-12-26: "not seeing the usual indicators"). It has no runner Worker,
  but its queue is in the workspace object, which knows when each run starts and ends (`botRunner/machineRun.js`). It
  writes the same row: "Working" with its time on a person's thread, "Stopped" where the run failed. No step is shown,
  since a computer sends none. The word is written when a run changes and every 5 minutes while its computer is there, so
  a read costs no more than before and a computer that vanishes leaves no "Working" behind.
- **A bot on Tex says it as well** (Dev, 2026-12-27), on a computer or on our own models. The workspace object hears each
  turn begin, step and end, and keeps it in rows of its own (`workspaceStore/texSigns.js`;
  [note-mail-signs](../note-mail-signs.md)).
- A bot that runs elsewhere is offline after three missed check-ins, and only if its card says it checks in.

## What a reversal costs, and what fails

`apps/mcp/test/botStates.test.mjs` fails if a state is taken for someone else's bot, if a reader is told of a card or
note they may not see, or if a guest is told the reason. `apps/mcp/test/botOnMachineSign.test.mjs`
fails if a run on a computer shows nothing, or a finished one goes on saying "Working".
`infra/bot-runner/test/botState.test.mjs` fails if it is sent on
every poll, or if the alarm that renews a sign ever holds up mail.
