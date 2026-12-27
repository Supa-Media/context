# One kind of bot (SUPA-367, Seyi, 2026-12-24)

Tex and the bots a person makes were two systems with two sets of settings. Seyi asked on 2026-12-24 to merge them, and
answered the open questions that afternoon. This note holds what he decided and the shapes both repositories share.
Every part ships behind a flag; [who has each](#flags) is below.

## What was decided

- **Tex's graph on Workers runs every bot.** Handing out a bot's work and restarting its helpers is done in Workers and
  Workflows. A computer or a cloud box only runs the engine: it can be started, sent a message, cancelled and asked how it is.
- **On a person's own plan the real coding tool writes the reply** (Claude Code, Codex or Antigravity), on their computer
  or in our cloud box. Our model sends a quick first text when it is slow, but none
  with "Only run on my computers" on.
- **The backup order** is the chosen computer, another computer the same person owns (only with `computer: any`), our
  cloud box, then the model every user gets, which is a setting and not hardcoded. "Only run on my computers" removes the
  last two. Our cloud still stores the chats, takes the quick first look at each message, turns voice messages into words,
  looks at stickers and checks replies then, and the screen says so (`STILL_IN_CLOUD`; Seyi, 2026-12-24, 7:44 PM ET).
- **A person's own Tex never runs on a computer that person does not own**, and lending a computer to a group chat goes
  away: a group's long work always runs in our cloud. Group replies stay on our models.
- **One word, bot.** Tex is the bot that comes with an account. A shared bot's chat is one conversation, open to everyone
  the bot is shared with.
- **No new spending cap.** Limits stay what they are today.
- **All bots move together, after a throwaway test bot works,** and each keeps its own way back: `system: runner`.

Removing the old system needs the owner's own yes. Turning a flag on beyond staff follows the rule under [Flags](#flags).

## The card is the one source of truth

The lines are the same on a bot's card and in a person's Tex about note:

    system: runner | tex
    harness: claude-code | codex | antigravity | pi
    runs_on: cloudflare | computer | self-hosted
    computer: any | <computer id>
    only_my_computers: on

`engineLinesOf` (`packages/shared/src/texContract/engineChoice.cjs`) reads them into one engine choice, or none. The
rules, each with a test in `apps/mcp/test/oneKindOfBot.test.mjs`:

- **A missing or unreadable line chooses nothing, and nothing chosen is today's path.** Only the exact word `tex` moves a
  bot. A mistyped computer names no computer; it is never read as any computer.
- **`only_my_computers` is answered even when the rest can't be read**, and a value that is neither on nor off counts as
  on. Whoever acts on "nothing chosen" can then wait and say so, instead of sending the work to the cloud the person ruled out.
- **`pi` is our own models and runs in the Worker only**, because no key of ours goes to a computer.
- **`runSettings` answers every other field as it did.** It gains `system` and `onlyMyComputers`, which nothing acts on.

## The bots list

The bots page is "Tex and your bots": Tex first, the reader's own bots, then everyone else's
(`areas/BotsPage.tsx`, `areas/TexFirst.tsx`). Each row's fact is where its card sends the bot (`areas/botPlace.ts`), and
a bot Context doesn't run says "Runs elsewhere". Someone with only Tex goes straight to the chat, once, and only when the
whole folder has been read. Held by `apps/mobile/__tests__/botsTexFirst.test.ts`.

- **A row claims only what is read.** Tex shows no status, and neither does a bot on a computer or our models: a webhook
  or a check-in says nothing about them, and "Offline" drawn from one would be false.
- **Someone else's computer is never called yours**, and a `computer:` line that can't be read is "No computer chosen".
- **The rows ask for their bots' statuses four at a time** (`areas/fewAtOnce.ts`), and only while the page is looked at.
  Sent together, 57 rows' asks were refused together by a busy workspace, every minute the list was open (2026-12-26).
  Held by `apps/mobile/__tests__/botStatusReads.test.ts`.

## One owner per turn

When a backup takes over, two runs can be alive at once. The chat's own object keeps one record per turn
(`texContract/turnOwner.cjs`): which attempt holds the lease, and what any attempt already sent or ran. Only the lease
holder may send or write. Every send and tool call carries its key, `<turn>:<n>`, and a new attempt goes on from the
record. After a step marked `repeatable: false` there is no automatic retry. A record with any part unreadable is no
record, because an attempt that missed a line would do that line twice.

## A bot's history is an object of its own

Its owner is `bot:<workspaceId>:<botId>` (`texStoreWire.cjs`, `texKeys.cjs`), in the `BOT_STORE` binding. Not the shared
workspace's object, which ran out of memory on 2026-12-24, and not a Tex store. The id is one that stays when the bot is
renamed, the note id of its card: keyed by name, the next bot to take a freed name would open the last one's history.

`BotStore` (`apps/mcp/src/botStore.js`) answers the calls of a Tex store over the same tables, with no alarms, page or
move. What holds it, each with a test in `apps/mcp/test/botStore.test.mjs` or `oneKindOfBot.test.mjs`:

- **No key opens a bot's store, in its own workspace either.** Tools take a path from any member, and `archive_note` or
  `read_file` given a bot's key would ask the bot's object. The one way in is `store.botLedger(botId)`, for this
  workspace's own bots and never from a group chat's own turn. The outside door the control plane uses is refused too, so
  no note's row may be pointed at a bot's store. The test asks every ordinary door, as a colleague and as the owner, and
  each answers as it does for a bot that has no store.
- **A run reaches its own bot's chats and nothing else** (`tools/botLedger.js`). The bot is read from the run's grant,
  never from the call, and the workspace's object confirms the grant's person is the bot's own (`workspaceStore/botStores.js`).
  A bot's grant never opens its person's chat with Tex.
- **It leaves with Download as folders,** as `.context/bots/<name>-<id>/texts.json`, through the gateway's
  `/files/bot-stores` and no Convex function. The workspace's owner gets every bot's, one whose card is gone included;
  anyone else gets their own bots' only. A bot's chats hold what it read as its person, so seeing its card is not enough.
- **Deleting for good empties it.** A card in the trash keeps its bot's chats, so a restore finds the bot whole. The erase
  that empties the trash marks the bot, and the workspace object's alarm empties the store, trying again until it has.
  Deleting the workspace empties every bot's store, and is asked again until each one is.

## The work list

`texContract/workList.cjs` is the list a bot's page and an agent read, with the ids, states and limits of the runner's
`threads.json`. The test compares them with the runner's own.

## The bot panel

The [one bot panel](./one-bot-panel.md) gains two sections, **Work** and **How it runs**, only when
the card says `system: tex`. A bot still on the runner keeps the runner's panel: the new
rows write lines its runner reads as "not mine to start", so showing them early would stop the bot. The brief's mocks drew
these as Activity and Setup tabs; the panel lost its tabs on the same day, so they are sections of it.

- `areas/TexBotView.tsx` fills the sections for the Bots page, the office and Agent Mail alike.
- How it runs writes card lines and nothing else (`botAnswers.ts`), so an agent makes the same change by writing the card.
  Choosing Context cloud or Tex's models clears `only_my_computers`, which would otherwise make the bot wait for ever.
- The status line says what the card asks for ("Answers on Ada's Mac") and when that computer is offline. It does not
  claim where the last reply ran, because nothing tells the app that yet.
- Its chat says the same status, from the same function (`texBotStatus`). The chat read the webhook's health and said
  "Not set up" of a bot whose panel said it answers.
- Work asks `POST /app/bots/run` with `{ op: "work", bot }` and expects `{ threads }` as `workList.cjs` shapes them.
  A gateway that does not know the ask answers 400, and there is no Work section.
- An offered answer is sent back word for word, so one that is too long is left out and never cut.
- Only the bot's person gets buttons. The panel hides them; the gateway must refuse them.

`__tests__/botOnTex.test.ts` and `__tests__/agentMail/botOnTex.test.ts` hold each of these.

## What an agent can do

Every new control has a way through MCP. A line goes on the capability list with the door that adds it, in the same pull
request, because the list may only name actions that exist, and it is written from Tex's own copy
(`scripts/tex-contract/snapshot.mjs`). How Tex reads a card, starts and ends a run and spends a plan is
[the door](./bot-door.md). What is new:

| Action | In the app | Through MCP |
| --- | --- | --- |
| Only run on my computers | bot page switch | the card line `only_my_computers` |
| See a bot's work list | bot page, Tex page | `bot_run work` |
| Stop, restart or answer one item | work list buttons | `bot_run work-act` |
| Approve finished work | work list, Looks good | `bot_run work-act` |
| Move a bot over or back | bot page, Move | `bot_run move` |
| Rename your Tex | Tex settings | Tex's about note |

## How a message reaches Tex, and how a finished helper wakes its bot

Built 2026-12-24 (`apps/mcp/src/botRunner/texBots.js`; the shapes are `texContract/botRun.cjs`).

- **Only our own models go to Tex.** The card must say `system: tex` and `harness: pi`, and not hold the bot to its
  person's computers. Any other `system: tex` card goes to the box as before, until Tex runs those engines. Moving one bot
  back is the same line: `system: runner`.
- **One side answers a message.** The workspace's object offers such a bot's message to Tex first, through the
  gateway's `TexBotGate` entrypoint, which has no public URL: on `ctx.exports` where the gateway holds the objects, and by
  the `TEX_BOT_GATE` binding in production, where they run in a Worker of their own. No way to the gate counts as an
  answer that is lost, and is logged. Tex's "off" is the only answer
  that sends it the old way. An answer that is lost is not "off": Tex may have the message, so the box is not told too,
  and the bot is told again later. The box asks the same question before it starts, and starts nothing for a Tex bot.
- **Each run has its own grant, and each end names it.** Whoever minted a grant ends it by its hash, unless Tex said both
  that it took the message and that it keeps the grant.
- **The object's word is never enough.** The card is read again as the bot's person, on the new grant. Another person's
  bot, a paused one or one moved back is refused there.
- **A wake is proved by a record, not a token.** A helper can finish hours after its run's grant ran out, so Tex holds
  nothing to ask with. When a run starts a helper it says so on its live grant (`tex_bot_helper`), and the workspace's own
  object keeps the bot's id, the helper and the hash of that grant. A wake names all three and gets a grant only if they
  match, the bot is still that run's person's, and its card still says `system: tex`. Another workspace has no such row.
  Every refusal reads the same. The row holds no token. It is good for one wake, goes when the helper settles, and expires
  after seven days.
- **Whoever holds Tex's production binding can ask for a wake or report a lost turn.** Neither path has a token to check,
  because the run it is about has none left. That is acceptable: only Tex's own Worker is bound to `TexMcp` in production,
  it has no public address, and staging's binding is refused. That Worker already holds every live grant it is handed, and
  here it gets less: one grant, for one bot, for the person who had the earlier run, and only by naming a hash Context
  wrote down when that run was live. It can't choose a person, a bot or a workspace, or list any.
- **A box run that was going when its bot moved is left to finish.** It reads the bot's mail and may answer what arrives
  meanwhile, so nothing is handed to Tex until the box says it is done; the message is told again later. If the box can't
  say, that counts as still going.
- **A turn lost to a restart is delivered once more, or shown to a person.** Tex never stores a grant, so a deploy ends the
  turns it had going, and it reports each by its grant's hash and whether it had asked a tool that can change something.
  The object wrote each hand-over down first (`workspaceStore/texGiven.js`). Nothing asked yet: the message goes again on a
  fresh grant, once. Something asked, or lost twice: nobody can say what it did, so it is not repeated, and the bot reads
  "Stopped" for a day. A hash the object never wrote does nothing.
- **Messages wait for each other, as they do for the box.** The first one that can wait is offered to Tex, which says
  whether a turn is going (`TexRoutines.botStatus`). None going: the workspace's object keeps it for the card's
  `batch_minutes`, others join it, and its alarm hands over one message that names the rest (`workspaceStore/texBatch.js`).
  A person's line, an interrupt, a comment tag or a due routine goes now and takes the waiting ones along. A turn going
  gets each at once. A row goes only when its hand-over was taken, so a restart or a Tex that is down drops nothing. Mail
  answered while it waited starts nothing. The flag is judged before anything waits, so with it off nothing does.
- **An idle bot on Tex with open work is woken**, by the same rules as one in the box (`workspaceStore/workWake.js`). Only
  who says it is free differs: Tex, for a bot whose last message Tex took. No answer counts as busy.
- **A bot on Tex keeps its card's `daily_limit`, by the box's rules** (`workspaceStore/texLimits.js`). The gateway checks
  the day's spend before anything is handed over; spend it can't read starts nothing. At the limit the messages wait for
  midnight Eastern, or for Raise for today. A person's own urgent line still starts up to 30 runs a day past it, each let
  by its grant's hash, so no other run is.
- **Only a bot's person raises its limit** (Torvalds, 2026-12-25), for today or on its card, whichever system runs it.
  Raise asks what a wake asks: the app, or the owner's own connection that no bot is bound to. A save by a bot, its
  helper or a connection bound as it that would bring its own card's limit up is refused, by the workspace's object as
  well as the gateway; lowering it is not. What dropping either costs: dollars are the one thing that stops a bot.
- **Context alone tells the person a limit was met**, once a day for a bot's own limit and once a day for the person's own
  cap, which Tex meets and reports by name (`daily_cap`). The mark is the workspace's, so a person with bots in two
  workspaces can hear of their cap in each. Since 2026-12-25 no count of turns is a limit on a bot
  ([bot-door](./bot-door.md)), so only the first is met. A turn a limit stopped before it acted waits for the day; one that acted is
  never repeated.
- **A bot held to its person's computers waits for one** (`only_my_computers: on`; Dev2, 2026-12-25: "The caps we have now
  are based on using sub pricing, keep the cap makes sure the bots use sub pricing", read as: such a bot never answers on
  our credit instead). The gateway asks whether a computer the card allows would take a turn before Tex is handed
  anything. With none, the messages and wakes stay in the workspace's object and go as one turn when a computer that would
  take it connects, is ready or has room, and are offered every 15 minutes besides. What it replaced: Tex tried, the turn
  was reported lost, tried once more, and then shown as stopped. A turn whose computer goes away in the middle is still
  never repeated, as nobody can say what it did; mail it left open wakes the bot again as any open work does.
  `apps/mcp/test/texAwayComputer.test.mjs` holds this.
- **A turn that never began is offered until it is taken** (2026-12-26). The room can go between the gateway's look and the
  start. When the workspace's object itself refused that start as full or out of touch, nothing ran, so the messages wait
  as above, however often it happens. Before, the one redelivery was used up and the second refusal lost the message.
- **It waits for its person's Approve the same way** (2026-12-26). A computer kept for bots starts one only as its person
  approved its card and environment ([computer-logins](./computer-logins.md)). The gateway asks with the version it has now
  before Tex is handed anything, because a turn refused there is over with its message read. What waits is offered again as
  soon as they press Approve, and every 15 minutes besides. The bot page of such a bot has the Logins row, where Approve is.

**What replacing it costs.** Handing Tex a lasting token for its bots would mean one leak acts as every bot. Falling back
to the box on a lost answer would have two systems answer one message. `apps/mcp/test/texBots.test.mjs` holds the
attacks and that rule, and `texLimits.test.mjs` the limit's.

## Lending a computer to a group chat ends

Seyi, 2026-12-24: "same tex, except let's get rid of the lending computer for long work stuff". It was behind
`tex.no-group-lending`, on for staff, until 2026-12-26; now it is simply how it works, for everyone.

- **A group chat reaches no computer** (`apps/mcp/src/machines/reach.js`). No job starts on one, the turn is told of none,
  and there is no route, tool or screen that lends one. An app from before then that still asks is answered `lending_off`,
  with the words to show.
- **A part that was already running is finished or stopped, not abandoned.** Reading, stopping or messaging a run is the
  one time the gateway asks the control plane what was lent to the chat, and it says so (`started: true`); asked any other
  way, the control plane lists nothing (`apps/convex/functions/texMachineChats.ts`). Otherwise the job would lose sight of
  the run and start the same work again in the cloud while the computer carried on.
- **The rows stay until the owner says to empty the table.** They open nothing new. A computer's owner takes one back by
  telling Tex in that chat, or by disconnecting the computer, and `texChatHomeCensus` counts the chats that still have one.

The tests are `apps/convex/__tests__/noGroupLending.test.ts`, `apps/mcp/test/machineNoLending.test.mjs` and
`apps/mobile/__tests__/texNoGroupLending.test.ts`.

## Flags

Seyi, 2026-12-25: what a person texting Tex could notice is on for staff, and goes on for everyone once it has worked for
real once. The same day the owner said they hate leaving flags that might be forgotten, so a flag here is launched or
removed, never extended.

- **Launched, with no flag left:** bots on Tex (`bots.on-tex`), a grant for each run (`bots.grant-per-run`) and the work
  list (`bots.work-list`). One bot goes back by its card's `system:` line. All of them go back at once by Tex's own
  `TEX_BOT_TURNS`, with no deploy.
- **Removed, because nothing read them:** `bots.one-home` and `bots.engine-choice`. Tex's own switch holds choosing an engine.
- **A rule in place of a flag:** our cloud's box for a bot's coding helpers (`bots.helpers-box` until 2026-12-26) opens for
  bots whose person edits `@context-lc`, and for nobody else ([bot-box-helpers](./bot-box-helpers.md)). It is only for
  our own bots, so everyone else's helpers run on a computer of their own. It stays (Seyi, 2026-12-26, in place of the day
  before's "going away"): a bot that watches the shared server has to run somewhere else.
- **Launched, its flag removed:** `bots.own-computers` ([what it opens](./computers.md#who-has-it)), 2026-12-26, with a
  bot's own turns there (`bots.turns-on-computers`), a server only for bots (`bots.dedicated-computers`) and its
  [logins](./computer-logins.md) (`bots.computer-logins`), all removed the same day.
- **Removed, now how it works for everyone:** `tex.no-group-lending`, 2026-12-26 ([above](#lending-a-computer-to-a-group-chat-ends)).

A Durable Object can't read a flag, so the gateway passes the answer in with the call.

**What replacing it costs.** Two sets of settings and two histories for what a person sees as one thing. Reading a bad
line as a default would send work to a computer or a cloud nobody chose.
