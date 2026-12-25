# The door between Context and Tex for a bot (SUPA-367, Seyi, 2026-12-24)

[One kind of bot](./one-kind-of-bot.md) puts Tex's graph in charge of every bot. Tex runs in its own Worker and holds no
card, no list of grants and no sign-in, so what it needs of a bot it asks Context for. This note is the rules of that
door. Every part is behind a flag that is on for staff alone, and with the flags off each path answers as it did before.

## One read of the card, checked every time

`tex_bot { op: "settings" }` answers a bot's engine lines, or with no `bot` a person's own from `tex/about.md`. The place
of a card is kept in the isolate for ten minutes; what it says never is. A kept path is read again on every call and must
still sign with the same name and belong to the same person. So a renamed, moved, handed over or paused bot is seen on
the next call, and the common read is one note, not a listing. The log line `tex_bot_settings` has each read's time and
whether the place was kept (`botRunner/texBotCard.js`).

Another person's bot and a bot that isn't there get one answer. A card that couldn't be read is an error, never "nothing chosen".

## A run's grant, and its end

A bot that runs on Tex gets a grant for each run, as the runner's do, and the token's SHA-256 is its name.

- **Every end names its grants.** An end that names none would end every run of the bot's, a slow one included, so
  `tex_bot { op: "end" }` refuses it.
- **An end asks for no card and no flag.** A bot renamed or paused in the middle of a run, or a flag turned off, must not
  leave a grant live. It ends grants of the caller's own handle only.
- **A grant is minted for the person the call's own token stands for.** One that turns out to be anybody else's is ended
  and refused. Holding the service binding is never enough.
- **A helper's grant is marked as a helper's.** The control plane mints it under a client of its own,
  `context_bot_runner_<bot>.helper`, so the mark is the grant's and no call can add or drop it. A helper reads and writes
  notes as its bot, and is not the bot anywhere a door asks: `botOfClient` (`botRunner/runClient.js`) is null for it, no
  action of this door but opening a turn answers it, and it spends on neither Tex's models nor its person's plan. A mail
  name has no dot, so no bot can be named to look like one. A helper's grant that comes back without the mark, as from a
  control plane older than this, is ended and the box starts nothing. A place that mints for a helper passes
  `helper: true` to `openForBot`.

A bot's run spends the built-in model through `tex_model` with the purpose `bot-run`, and with no other purpose. It is
counted on its person's personal workspace, whichever workspace the bot works in, so a shared workspace never pays for
one member's bot. No new cap: it is the cap their own texts are under.

## A person's plan, spent without Tex holding it

Seyi, 2026-12-24, on whether Context may keep a person's Claude sign-in to run their bot in our cloud: sign-ins are tied
to the bot's environment. So nothing new stores one. Claude Code runs in Tex's box with no sign-in, and each model request
it makes comes to `/tex-mcp/plan-model` (`http/planModelDoor.js`). The gateway opens the environment's saved sign-in, adds
it to that one request and streams the answer back. Tex, its box and the model never hold it.

- **Who can spend it.** The person who saved it, on their own texting grant, or a bot's run that is theirs. The vault
  matches the person who saved each entry, so an environment or a card somebody else wrote opens nothing.
- **Only in a person's own personal workspace, for now.** `mayUseWorkspace` is the one line that says so. A shared
  workspace's environment answers "no environment", as one that isn't there does. Opening it is a decision, not a fix.
- **A request that may have run is never sent twice.** Another of the person's sign-ins is tried only when the provider
  refused the sign-in itself (401, 403 or 429). A plan the provider says is at its limit rests until the time it gives.
- **What comes back.** A refusal is scrubbed of the sign-in, a failed request answers a fixed phrase, and the log has
  ids, a slot name and a status.

## Moving a bot, and its work list

`bot_run move` writes the card's `system:` line and nothing else. To Tex needs `bots.on-tex`. Back to the runner is
always open, flag or no flag, because a bad bot has to be able to return.

The work list is Tex's. Context finds the card, checks the person and asks Tex's Worker over the service binding, by ids
and with no token. Reading is for any connection of the owner's. Moving a bot, or acting on a thread, is for the app or an
owner's connection that no bot is bound to: a bot neither moves itself nor approves its own work. When Tex doesn't answer,
the refusal says the act may have been done.

A person with no bot signs an environment in as `bot: "tex"`, in their own personal workspace, for the environment
sign-in ops and nothing else.

## What a bot spends in a day

A bot's card has a `daily_limit`. The box counts its own runs against it; a run on Tex spends through the gateway, so the
gateway counts it (`workspaceStore/botSpend.js`), in the workspace's own object, by the card's note id and the Eastern
day, with the box's prices and weights. A model with no list price is counted as Opus, never as free.

- **Read before each round, written after it.** A count that can't be read runs nothing. A round whose cost can't be
  written is not handed back. The person's plan counts too, at list price; that answer streams, so a count that fails
  there is said in the log and missed.
- **Two limits, told apart.** `daily_cap` is the person's own allowance, `bot_limit` the card's. Each refusal says when it
  lifts. Anything else that goes wrong carries neither, so it is never read as over the limit.
- **A helper in the bot's box joins the same count** through `countBotSpend` (`botRunner/spend.js`), on the bot and never
  its person. Each report has a key, so one sent twice counts once.
- **Not counted:** a helper on its person's own computer, which their own plan pays for.

## Deleting a bot reaches Tex

A bot's first model start or round here writes it down in the workspace's object, chat or no chat. When its card is
deleted for good, or its workspace is, the object empties the bot's store and calls Tex's `botForget`, and drops the row
only when Tex says it is done. The object's alarm asks again for a card, and the control plane for a workspace
(`texStoreWipe.ts`), which no longer gives up after a day.

A workspace's deletion also has Tex forget its person's own work list (`botForget({ person: { workspaceId } })`), named by
their workspace and never by a phone number. By then the account is gone, so a helper on their own computer can't be told
to stop as them: its grants have ended, so it can write nothing to Context, and Tex goes on trying to stop it for a week.

## Known limits

Both were weighed in review and accepted for the staff stage.

- **A run can get another grant for the same bot before its own ends,** as the runner's can today.
- **Only a refusal is scrubbed of the sign-in.** A successful answer is streamed as it arrives, so nothing reads it first.

**What replacing it costs.** Handing Tex the sign-in would put a person's plan in a second system and a box the model can
read. Ending grants without naming them would cut off the slow run that is still working. Keeping what a card says would
let a paused or handed-over bot act for minutes more.

Tests: `texBotDoor`, `botHelperGrant`, `planModelDoor`, `botMoveWork`, `botRunOnTex` and `botSpend` (`apps/mcp/test`), and
`apps/convex/__tests__/builtinModelBotRun.test.ts`.
