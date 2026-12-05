# An agent's work shows its bot, never its app

Seyi, 2026-12-03, and again on 2026-12-04 after #227: everywhere the product
says an agent did something (the "N agents active" list and its stack, a
note's live caret and presence pile, the live map's feed and replay, the
activity list and `activity.md`), it shows the **bot's own name and picture**.
It never shows the app the bot runs in ("Claude", "Cursor", "Codex",
"ChatGPT"), a generic robot, or a colour square. This replaces "@jon's Claude"
(the owner, 2026-09-27) and the agent-is-a-robot rule (Dev2, 2026-09-28).

## Which bot a call is

The gateway decides, in one place (`apps/mcp/src/live/activityBot.js`):

1. A login bound as bots here (`manage area { bind_bot }`) is the bot its
   mailbox joined as, else the bot whose folder the note is in, else its only
   bot, else the one whose card's `works_in` holds the note.
2. A login bound as **no** bot is still its person's, so it may be one of
   *their* bots (a card whose owner is the connection's person, never anyone
   else's), and only where the call says so: the mailbox it joined under that
   bot's mail name, or a note inside that bot's own folder. It asks the tree
   for cards only then, so a plain save waits on nothing.
3. Otherwise it is **the person**: "@seyi", drawn with their own face.

The activity answer carries the bot's mail name (`bot`) beside its name and
colour. The console draws its picture from the bot directory
(`faces/botIdentity.ts`), which reads each card's logo through the card, so a
viewer who cannot read a card is never told its path. A bot the directory has
not read is its initial on a tile. An older gateway's "@jon's Claude" is drawn
as @jon.

`activity.md` keeps the app in each line's machine copy (`via`), so lines
still merge by hand and the audit still knows the client; the sentence a person
reads names the bot, else the person. Tex is its own bot and keeps its name.

## What a simplification would cost

Showing the client name again for an unbound login is the bug the owner
reported twice. Guessing a bot for an unbound login from `works_in` would show
a person's own Cursor session as their Finance bot; binding the login is how a
bot that shares a connector is named everywhere (bind it as each bot; `as` or
its mailbox says which).

Tests: `apps/mcp/test/agentActivityBots.test.mjs`,
`apps/mcp/test/presence/roomKeysAndFrames.test.mjs`,
`apps/mobile/__tests__/agentListBotIdentity.test.ts`.
