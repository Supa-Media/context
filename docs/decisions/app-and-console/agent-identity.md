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
3. Otherwise it is **unbound**: still an agent on that person's grant, sent
   with `unbound: true` and drawn "@seyi (unbound)", their face faded inside a
   dashed ring. Never the person's plain face or bare handle, which is how a
   person is drawn (Seyi, 2026-12-05: "I'm not an agent").

Mail goes first. A mail send, join, reply, close or leave signed as a bot
(`as`, or the mailbox it joined as) is that bot's work in the agents-active
log, the note's caret, `activity.md` and the audit trail: the mail tool hands
the name it signed with over (`as`, `tools/notes/mail.js`), and
`activityBot` puts it before the path and mailbox rules (Seyi, 2026-12-05:
"@seyi revised …/mail/workhorse.md - sent mail to finance" for a line signed
"workhorse").

An MCP answer on a call that will show unbound tells the agent how to be
itself (`live/identityHint.js`): a connection bound as several bots that named
none, or bound as none by a person who keeps bots here, is asked to pass its
mailbox on every call or have its owner run `manage area { bind_bot }`.

People and agents are counted apart everywhere: the bar ("2 ppl, 3 agents
active"), a note's pile ("1 other, 2 agents here"). Only the console's own
client is a person; an MCP connection is always an agent.

The activity answer carries the bot's mail name (`bot`) beside its name and
colour. The console draws its picture from the bot directory
(`faces/botIdentity.ts`), which reads each card's logo through the card, so a
viewer who cannot read a card is never told its path. A bot the directory has
not read is its character (below). An older gateway's "@jon's Claude" is drawn
as "@jon (unbound)".

`activity.md` keeps the app in each line's machine copy (`via`), so lines
still merge by hand and the audit still knows the client; the sentence a person
reads names the bot, else the person. Tex is its own bot and keeps its name.

## The rest of the product follows it (2026-12-05)

Seyi, 2026-12-05, after #280: every other place that says who wrote or did
something follows the same rule.

- **Comments.** A connection bound as no bot signs its comments as its
  person, "@seyi" (`commentAuthor`), never the client name. The handle is the
  session's own (`personalNameFor`), never the name the client registered, so
  a client calling itself "@dev2" still signs as its own person. A bot's
  helper signs as its bot; Tex keeps its name. Signed as its person, a
  connection may take back that person's own comment: it is their grant. An
  older comment signed "Cursor" or "Claude" reads "An agent" in the app
  (`isAppName`, `authorShown`).
- **Helpers** show as their bot, "Grok Bot", with its picture, never "Claude
  via Grok Bot". Their mail name and the tool answers an agent reads still say
  which helper it is.
- **The live map's canvas** draws a bot's own logo or its character, else the
  person's face; never a robot tinted by which AI it is. The phone's map web
  view is sent the bot directory (`type: "bots"`). The hub's agents come from
  who is at work, not from the list of connected apps.
- **Settings, Activity** names `actorBot` where the control plane has one,
  else the person, else "An agent" (Tex by its name); never a client id or a
  robot. `auditEvents.actorBot` is optional and additive. The gateway's own
  audit record keeps `actor_bot`; forwarding it to the control plane's trail
  is not built yet (the gateway's note writes are not in that trail at all).
- **Agent Mail.** Read receipts say "Read by Finance" or "Read by @seyi",
  never "@seyi's Cursor". Faces ask the bot directory first, and a bot with no
  logo is its character. A line's subtitle names whose connection wrote it,
  never the app.
- **Areas cards and folder faces** draw a bot with no logo by its character.

Lists of apps by name stay as they are: Connections and clients settings,
consent, the vault's "AIs that can use it", and agent-facing tool text.

## What a simplification would cost

Showing the client name again for an unbound login is the bug the owner
reported twice. Guessing a bot for an unbound login from `works_in` would show
a person's own Cursor session as their Finance bot; binding the login is how a
bot that shares a connector is named everywhere (bind it as each bot; `as` or
its mailbox says which).

Drawing an unbound agent as its person again is the bug the owner reported a
third time (2026-12-05).

Tests: `apps/mcp/test/agentActivityBots.test.mjs`,
`apps/mcp/test/peopleVsAgents.test.mjs`,
`apps/mobile/__tests__/peopleVsAgents.test.ts`,
`apps/mcp/test/presence/roomKeysAndFrames.test.mjs`,
`apps/mobile/__tests__/agentListBotIdentity.test.ts`,
`apps/mcp/test/commentBotIdentity.test.mjs`,
`apps/mcp/test/botHelpers.test.mjs`,
`apps/mobile/__tests__/botIdentityEverywhere.test.ts`.

## A bot with no picture is a keyboard character (Seyi, 2026-12-22)

A bot whose card names no picture is drawn as one of 22 keyboard characters
with eyes, in one of 12 inks, wherever a bot has a face: Agent Mail, the Bots
page, Areas, comments, carets, the pile and the live map. This replaces the
initial on a tile and the plain grey face named above. `#` is Tex's and is not
one of them.

- **The same bot is always the same one.** Its name picks the character and the
  ink. Within a workspace a bot whose character is taken gets the next free
  one, the oldest card first, so a new bot never changes an older one's face,
  and none is shared until all 22 are used.
- **Each ink is a pair, light and dark.** A web view is told the hex it draws,
  not which scheme it is in.
- **It is drawn whole, never cut into a circle.** A map tile or a caret flag, which
  has a background of its own, sets it on a pale disc.
- **A picture always wins.** `avatar:` on the card is drawn as before.
- **A picture on its way is a plain circle** (SUPA-290). Drawing the character
  first showed one bot with two faces, a second apart. The character is for a
  card that names no picture, or one that can't be read. The bots and their
  pictures are kept for the tab, by reader's role and theme and cleared at
  sign-out, so a reload has the right face at once.
- **A bot can choose.** `manage area`'s `bot.character` and `bot.color` take
  a name, a mark or `random`, and write one line on the card,
  `character: plus sky`. A random pick avoids what other cards picked. Choosing
  a character clears the card's picture; `bot.avatar` sets a picture.
  `setup_bot`'s picture step says so.

The names are `packages/shared/src/botCharacters.cjs`, the drawings
`faces/botCharacterShapes.ts`. Both lists are in one order, which is
identity: add at the end, never reorder. Held by
`apps/mobile/__tests__/botCharacter.test.ts` and `apps/mcp/test/setAreaCharacter.test.mjs`.
