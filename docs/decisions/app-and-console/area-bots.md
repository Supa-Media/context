# Bots hold areas: a Grok bot is an owner you can pick, prompt and talk to

*Decided by the owner, 2026-11-25* (boards "Grok bots as area owners",
approved with "build").

**Why.** The owner runs several prompted bots (Grok bots: Finance, Pipeline,
Architect and others) and wants each to own an area the way a person does:
"I want to be able to support agents that can be prompted. In particular,
different grok bots." A bot told only "you are connected to Context" orients
as a general-purpose assistant; one told which area it holds orients there,
keeps its notes there and knows what its modes ask of it.

**What it is.**

- **A bot is an agent with a card that says so.** It is a name in the
  workspace's `agents:` list, and its card in the Areas folder's `people/`
  says `bot: grok`, `belongs_to:` (whose bot it is, a person's handle) and
  `reach:` (`mail`, it checks its mail; or `webhook`). Grok is the first kind;
  another is one word in `BOT_KINDS` (`packages/shared/src/areaBots.cjs`).
  A card never holds a login, a key or a webhook address: those are kept
  sealed on the server (non-negotiable 1).
- **Picking one.** Owner and Delegate each open one searchable list inside
  the area panel, under the row it changes (Sayo's pick, 2026-12-08, replacing
  a menu over the panel: "this dropdown ui to pick bots is terrible"). Bots are
  grouped by whose they are, the area owner's first, each with its face and
  what it holds; plain agents are folded. An owner's list has people before
  bots and "Add a bot", which asks whose bot it is and its name where it is
  drawn, then writes the agents list, the card and the owner line.
  `seatPicker.test.ts` holds the order and the keyboard.
- **Its prompt.** A bot holding an area shows "Prompt for <name>" with Copy
  prompt: who it is and whose, the area it owns, `orient { area }` first, its
  notes and goals in the area, projects in the Projects folder with an
  `area:` line naming this area unless they serve another, its mail, and
  what its modes ask.
- **One delegate per area** (decided by the owner, 2026-11-25: "1 delegate
  per area please", replacing a delegate on the person's card and the area's
  Helper). An area is owned one of two ways: a person owns it and at most one
  bot, Tex or agent acts for them there (`delegate:` in its `about.md`), with
  the person's approval rules; or a bot owns it outright and has no
  delegate. A person is never a delegate ("a human shouldnt be a helper to a
  bot"). The panel's Delegate row offers Nobody, Tex, the bots and the
  agents, never a person; a bot made owner drops the delegate. The old
  `helper:` line is still read as the delegate under a person owner, and
  cleared when the delegate is written; a person card's `delegation:` lines
  are cleared when the card is saved. A delegate bot gets the same setup
  prompt as an owner bot, its areas marked "for" their owner, and
  `orient { for: "<bot>" }` lists the areas it owns and the ones it is the
  delegate of, with whose approval each needs. A bot can work at any size:
  one area, several, or (later) one project. `setArea.test.mjs` fails if a
  person is accepted as delegate or a bot owner keeps one;
  `orientArea.test.mjs` fails if a bot-owned area's old helper reads as a
  delegate.
- **Modes are what the bot reads, never a rule.** The meanings are the
  owner's, after The E-Myth: a Visionary sets course and corrects it and does
  not check up on tasks; a Manager makes sure the work is done at high
  quality (reviews, a loop so nothing is dropped, projects tracked and filed);
  a Doer is the technician doing the work at the highest quality. They are
  said in the prompt and in `orient { area }`, from one place
  (`MODE_MEANINGS`), so the app and the gateway never disagree.
- **`orient` gained `area` and `for`**, not a new tool. An app that froze its
  tool list at connect and drops unknown arguments asks the same with
  `about: "area <path>"` or `about: "for @who"`. Both read at the
  connection's own clearance; an area it cannot see answers exactly as one
  that does not exist.
- **Mail is a folder, one note per sender** (the owner, 2026-11-25: "mail is a
  folder and then per person it's one note, or per, not just per person, per
  AI"): `<area>/mail/<sender>.md`, so a busy area's conversations never pile
  into its `about.md`. The area panel's Mail lists each conversation with
  its newest message, and "Write to <owner>…" starts the reader's own note
  with the first message as note mail; the note's own mail box answers after
  that. A bot joins each note under its name (lowercase, as mail names are)
  and answers in it. The `mail/` folder is never a plain folder or a sub-area
  on the List, the Chart or in `orient`. A bot that holds exactly one area
  writes in another folder's mail under that area's name, not its own
  (`<area>/mail/<seat>.md`, one note per pair of seats; Dev, 2026-11-28:
  "mailing the President, not Barack"): a note it names after itself is kept
  in the seat's note instead, and the answer says where
  (`mail/boundBot.js` `seatNoteOf`). Notes from before stay where they are.
- **A bot sends its own logo's bytes, never a link** (the owner, 2026-11-25,
  option "Bot sends the image itself", after a Socials bot's setup stalled:
  its prompt had it pass a logo URL, an outside fetch the sharing judge runs
  only on the person's own words, and neither the pasted prompt nor a tapped
  button in the bot's app counted). The setup prompt has the bot upload the
  file from its shell (`write` action `upload`, then `images` by `sha256`)
  or send it inline as base64; nothing is fetched, so nothing waits on a
  yes. `manage` area's `bot.avatar.url` and `bot.avatar_dark.url` are judged as the same outside fetch
  (`widening.js`), so the two ways cannot disagree. `egress.test.mjs` and
  `areaBotPrompts.test.ts` fail if either goes back.
- **Every orient says who holds each area, and to mail the area that owns a
  problem, delegate first** (the owner, 2026-11-25: agents should know "when
  there are connected agents with expertise that can help out with their
  area? like for example reporting a slow CI to the Devops Area", and "always
  reach out to delegate first"; option "Yes, build it"). The connected
  workspace's block lists each area whose about.md names an owner, with its
  delegate and its `mail/` folder, read at the connection's clearance, and
  one line: tell the area in its mail, its delegate is alerted first, and its
  owner only when it has no delegate or for what its approvals name. Mail in
  a person-owned area alerts its delegate bot (`botMail.js` `botOfArea`).
  `orientArea.test.mjs` fails if the list or the rule goes.

- **A bot's webhook is sealed like an app connection** (the owner,
  2026-11-25, option A of two: "ok A"). The bot's Reach is Webhook or
  Checks its mail, on its card. For a webhook, an owner or editor types the
  address and an optional `Name: value` header in the panel; the app makes a
  signing key (`ctxbot_…`, `packages/shared/src/botHooks.cjs`) and shows it
  once to copy into the bot. The control plane seals all three to the
  workspace (`botHooks` table, `functions/botHooks.ts`); nobody reads them
  back, and only whoever set it or an owner replaces it. Only a public https
  address saves and is called (`packages/shared/src/publicAddress.cjs`,
  checked against DNS before each call), with no redirects followed.
- **A webhook stays with its own bot when mail names change** (approved by
  Architect, 2026-11-30, after Seyi's Poke kept getting Sayo's Poke's Growth
  mail). A webhook is kept under a mail name, and a mail name can pass to
  another owner's bot: Seyi's Poke took `poke-seyi`, Sayo's kept `poke`, and
  the webhook saved under `poke` went on waking Seyi's Poke. Two rules hold it
  (`apps/convex/functions/lib/botHookCards.ts`). When `setup_bot` changes a
  card's mail name, the webhook moves to the new name, or is dropped where the
  new name already has one, so the old name never keeps it; only a row its
  person set moves, never by an owner's override. And nobody saves a webhook
  under a name whose card is another person's bot: `manage area { webhook }`
  sends the card's `belongs_to`, and the control plane refuses a setter who is
  not that person, the workspace's owner included. A mail name changed by hand
  on a card moves nothing until `setup_bot` runs; the app's own panel and a
  shell ticket send no card, and save as before. Simplifying either away sends
  one owner's bot's mail to another's webhook;
  `apps/convex/__tests__/botHooks.test.ts` "a bot renamed at setup takes its
  webhook along" and "nobody saves a webhook under a name whose card is another
  person's bot" fail.
- **An agent can take a webhook down** (Seyi, 2026-11-30, through Grok Bot:
  a stale row could not be removed from MCP). `manage area { webhook: { bot,
  remove: true } }` removes it for whoever set it, the connection bound as
  that bot, or an owner, and refuses anyone else. `bot` is the row's stored
  name, taken exactly and never resolved through anyone's card or binding:
  #4870 resolved it, and Grok Bot removing the stale `poke` row was sent to
  the caller's own `poke-seyi`. `setArea.test.mjs` "webhook remove names the
  row exactly" fails if it resolves again. `botHooks.test.ts` "the agents'
  door removes a webhook" fails if anyone else may.
- **The workspace notices new mail itself** (the owner, 2026-11-25: "A, plus
  the workspace noticing"). The workspace object that saves a note sees a new
  line in `<area>/mail/` wherever it was written: the app, an AI client's
  `write { action: "mail" }` or by hand (`apps/mcp/src/workspaceStore/botMail.js`).
  It is told once per new line, never for the bot's own reply or an edit
  elsewhere in the note. A brand-new note's bytes land before its row, so the
  object looks again when the row lands: the first line of a new mail note (a
  new sender's, or the app's Refresh) is told like any other, and a note that
  arrives holding only lines older than an hour (a move) tells nobody. Until
  2026-11-25 that first line was missed (the owner: "the refresh didnt work";
  `apps/mcp/test/botMailNewNote.test.mjs`). Then it posts `/gateway/bots/mail` behind the gateway's
  secret alone, as the rows mirror does. That door can only make a bot that
  already has a webhook in that workspace hear "mail arrived" for a path in
  its area's mail, within 120 calls an hour per bot. It reads nothing back.
- **A call says where, never what.** It is a POST signed with
  `x-context-signature: v1=<HMAC-SHA256(key, "<timestamp>.<body>")>` beside
  `x-context-timestamp`. The same signature also rides as bare hex in
  `X-Webhook-Signature-V2` beside `X-Webhook-Timestamp` (Dev, 2026-12-01), the
  header family some receivers read instead, so they accept the call with no shim;
  `apps/convex/__tests__/botHooks.test.ts` checks both. Its body
  is the workspace, the bot, the area, the note's path and who wrote it. The bot reads
  the message and answers through its own Context connection, at its own
  clearance, so the control plane never stores a note's body. Narrowed by
  GB-276 (Seyi, 2026-12-23; "A call carries the fields a relay filters on"
  below): a mail, comment or wake call may also carry the one line's words,
  cut to 4,000 characters, where the bot already reads that note at the team
  floor; the control plane passes them to that one signed call and never
  stores or logs them.
- **One call names one bot, first** (Dev, 2026-11-30, after bots said they were
  woken for mail that was not theirs). Context calls only the bots a new line
  is for: the folder's holder and the note's other senders, each by its own
  saved webhook (`apps/mcp/src/workspaceStore/botMail.js`, `mailRoute.js`).
  Several bots' webhooks can still land in one app's inbound routine, so every
  mail and routine call's `instructions` opens with "This call is only
  for the bot whose Context mail name is "<bot>": if that is not your mail
  name, stop here and wake nobody"
  (`packages/shared/src/botHooks.cjs`, held by `apps/convex/__tests__/botHooks.test.ts`).
- **The webhook only wakes the bot; its main chat answers, as itself** (Dev,
  2026-11-26: "Make the webhook routine a pure relay that wakes the main bot,
  never a responder, and have Context set it up that way for everyone").
  A routine that answered the webhook itself replied in its own app, or as
  "Cursor" without the facts its main chat had. Now
  (`packages/shared/src/botRelay.cjs`), said the same way in the setup
  prompt, the app's Refresh mail and every call's `instructions`:
  1. The bot's webhook routine runs one fixed prompt, `RELAY_PROMPT`: read the
     note, wake the main chat with its exact text, sender, time and path, and
     never write, reply or send from that run.
  2. The main chat binds its login: `manage area { bind_bot }`
     (`apps/mcp/src/tools/notes/botBind.js`), from an owner's or editor's
     connection and, for a card with `belongs_to:`, only by that person or an
     owner. The workspace's own object keeps which bot each connection is, by
     grant (`apps/mcp/src/workspaceStore/mailBots.js`), never the control
     plane: Convex keeps sign-in and little else, and a binding kept on the
     grant was refused there for anyone whose connections live in their
     object (Dev, 2026-11-26). Every mail line that login writes there is
     signed by the bot and its reads say the bot; it joins only as the bot;
     and another connection joining or sending under a bot's name is refused.
     One connection may be several bots, because some apps give all their
     bots one connector (Grok Bot, 2026-11-26: "whichever bot binds last
     takes over the name for all of them"; Dev chose "Bot names itself per
     call"). Binding adds a bot to the connection; each line is signed by the
     bot it names (`as`, or the bot its mailbox joined as), else the bot
     whose `bots/<bot>/` folder the note is in, else its only bot, and a
     connection that is several bots and names none elsewhere is refused
     rather than guessed (`apps/mcp/src/mail/boundBot.js` `botFor`). The
     mail notice on every call reads only a mailbox joined as one of the
     connection's bots, so one bound before as its app ("cursor") no longer
     hears every bot's mail (`apps/mcp/src/mail/footer.js`). Test:
     `apps/mcp/test/botLogins.test.mjs` "two bots on one connection each
     sign as themselves".
  3. Binding mails the bot a check (`<card folder>/mail/context.md`). Its
     page says "not answering" when no line under the bot's name follows the
     check within 5 minutes, read from that note in the app
     (`areaMail.ts` `checkHealth`); only the bound login can write that name.
  4. **All of it is one call** (Dev, 2026-11-27: "could we make a context
     mcp action that makes it easier?", after none of one person's seven bots
     finished the pasted steps). `manage area { setup_bot: "<name>" }`
     (`botBind.js` `toolSetupBot`) binds as `bind_bot` does, mails the check,
     and answers with every step left, filled in for that bot: answer the
     check (the exact write), what to remember (its mail name and `as:`), the
     relay routine when its card says `reach: webhook`, and its picture
     (`pictureStep`). The pasted setup prompt and the app's Refresh name only
     that call (`botRelay.cjs` `setupStep`), so a bot never stops part way
     through a long list it was handed once. Test:
     `apps/mcp/test/botLogins.test.mjs` "setup_bot binds, mails the check and
     answers with every step left".
  5. **A routine is passed on exactly like mail** (Dev, 2026-11-27: "Mail
     also comes through a webhook", after the Capabilities bot's relay, an
     older text that named only mail, read a routine wake and dropped it).
     The relay stays a pure relay: `RELAY_PROMPT` says mail and routines go
     to the main chat the same way, with the payload's job line. Every call
     says that job in so many words and where the answer goes (`answer_in`:
     the mail note, or for a routine `<area>/mail/<bot>.md`;
     `botHooks.cjs`). And for a bot reached by webhook, `setup_bot` sends its
     check as a test routine (`/gateway/bots/hook` `routine: true`, which
     names only that bot's own check note) instead of asking for an answer
     from the setup reply, so the check passes only when a routine wake
     reached the main chat and got done. Tests: `botLogins.test.mjs`
     "setup_bot binds", `apps/convex/__tests__/botHooks.test.ts` "the
     agents' door".
  6. **Every order a bot must follow is in the pasted prompt, never only in
     a tool's reply** (2026-11-27: Muse ran `setup_bot`, and its app refused
     the steps in the reply as possible prompt injection, so it never set up
     its 5-minute check-in). The prompt says: connect; make the 5-minute
     check-in job (a bot that checks in) or the relay routine and the
     webhook, saved with no area named (a bot reached by webhook); run
     `setup_bot` and answer its check; keep the rules below the line. The
     rules (`areaBots.cjs` `botMemory`) are one text for every bot of a
     reach, whatever it holds: no area is named, since which areas a bot
     holds changes (Dev, 2026-11-27: "we shouldnt have area specific
     wording as area assignments can change"), and `orient { for }` lists
     them. A check-in bot's rules keep the check-in, as the one schedule of
     its own it keeps. `setup_bot`'s reply still lists its steps, as a
     reminder a bot may skip. Tests: `apps/mobile/__tests__/areaBotPrompts.test.ts`
     "the setup prompt" and "what a bot keeps in memory",
     `apps/mcp/test/setArea.test.mjs` "a webhook is saved and tested with no
     area".
     A call is
  retried once when the bot can't be reached or answers 5xx, and audited with
  its status. **Send a test** is the same call from an owner or editor.
- **Everything the panel sets, an agent sets too** (the owner, 2026-11-25:
  "someone should be able to make updates to the areas, the area settings,
  assign metrics, update bot configs easily through tex or through the mcp").
  It is `manage` action `area` (`set_area`, `apps/mcp/src/tools/notes/setArea.js`),
  not a new tool: owner, the area's delegate, modes, approvals, the area's
  one metric, a bot's card, and a bot's webhook. It writes the same
  front matter the panel writes, at the connection's own clearance, with the
  version it read. A metric must be one the workspace has in its data
  folder's `metrics/`, matched ignoring case; a wrong name is refused with the
  names there are. A webhook goes to `/gateway/bots/hook`, which takes both
  proofs (the gateway's secret and the person's own token, cleared as an
  editor). Its answer is the host and the header's last four characters. When
  the agent passes no signing key, Context makes one nobody can see, and the
  answer says how to set a known one.
- **A bot sets itself up from one prompt** (the owner, 2026-11-25: "we
  should just give people a prompt for their grokbot to set it up themselves,
  also we cant assume that they have the mcp setup"). The area panel's "Set
  up <bot>" prompt (`setupPrompt`) has the bot connect Context at the MCP
  address and wait while the person signs in, hand Context its webhook, put
  its logo on its card, and keep the rest in memory. A bot that owns several
  areas gets one prompt covering them all, oriented with `orient for: <bot>`.
  Typing a webhook in the panel is behind "Set the webhook up by hand".
- **The secret goes from the bot's shell, never through a chat.** A bot may
  hold its webhook's secret only in an environment variable. `manage area`
  with `webhook.header_from_shell: "Authorization"` mints a ticket for that
  one bot, address and header name (`/gateway/bots/hook`, action `ticket`;
  `apps/convex/functions/botHookTickets.ts`) and answers with a curl command;
  the bot runs it (`PUT /api/bot-hook`, `apps/mcp/src/http/botHookUpload.js`)
  with the value as the body. The ticket is good once, for ten minutes; only
  its hash is kept; spending it clears the person who minted it again with
  the same token, so a revoked grant or a lost role spends nothing. A value
  whose variable the shell never filled in (`$NAME`) is refused.
- **No signing key with a header.** A webhook with a header already proves
  each call is Context's, so its key is made and sealed but never shown; the
  key is shown once only for a webhook with no header.
- **A bot shows its own logo.** Its card's `avatar:` names a picture stored
  in the workspace; the area list, the Owner row and mail draw it where the
  robot was, read through the card (`readNoteImage`: the card is the gate). The
  bot puts its own there from its setup prompt (`write` with `images`, which
  rewrites `avatar:` like a page's `photo:`); `manage area` takes
  `bot.avatar`; an editor can press "Upload logo" in the Owner row.
  A logo that reads on only one background has a second: `avatar-dark:`
  is drawn on a dark screen and `avatar:` everywhere else (Dev, 2026-11-27:
  Grok Bot's white mark vanished on light); `manage area` takes
  `bot.avatar_dark` the same way. With no logo it is a character, which it can pick
  ([agent-identity](./agent-identity.md#a-bot-with-no-picture-is-a-keyboard-character-seyi-2026-12-22)).
  Grok bots of one person share a workspace where each saves its current
  profile picture to one file, so the picture step has each take a lock
  folder, copy the picture to a name of its own, release the lock and upload
  only its copy; and a write that puts a picture on a bot card that another
  bot card already shows is refused (Dev, 2026-11-27: four of one person's bots
  uploaded one orange picture; "they all need file locks";
  `notes/botPictureClash.js`, `setArea.test.mjs`). `setArea.test.mjs`, `mailPage.test.ts`
  and `areasBotsView.test.ts` fail if a theme draws the other's logo.

**What a simplification would cost.** A bot kept in a table of its own would
be invisible to agents reading notes and to Download as folders. A webhook
secret on the card would put a credential in Markdown. One shared mail note
per area would mix every sender's thread into one log.

**Tests.** `apps/mobile/__tests__/areaBotPrompts.test.ts` (the prompts and
mode meanings), `areasPanel.test.ts` (adding a bot, its prompt, the delegate
dropdown, and that no secret-like key is ever written to a card),
`areasSeat.test.ts` (bot cards), `apps/mcp/test/orientArea.test.mjs` (orient
by area and for a holder, and no oracle for an area the caller cannot see),
`apps/convex/__tests__/botHooks.test.ts` (sealed, signed, no private address,
owner-only replace, the mail door's limits), `apps/mcp/test/botMail.test.mjs`
(told once per new line, never its own reply) and
`apps/mobile/__tests__/areaBotHook.test.ts` (the key shown once, the address
never shown again), `apps/mcp/test/setArea.test.mjs` (`manage area`'s front
matter, the metric match and its refusal, no secret in the answer, the logo,
the one-time command) and the agents' door and shell-ticket tests in
`botHooks.test.ts` (once only, a revoked grant spends nothing), and
`apps/mcp/test/botHookUpload.test.mjs` (the PUT never echoes the value, an
unfilled variable is refused).

**Routines and budgets.** An area's recurring jobs and how much of its bot's
week it may spend: [area-routines](./area-routines.md).

**Not built yet.** A bot's answer in the webhook's reply body is not written
back as mail: the bot answers in the note through its own connection.

**One setup guide for every bot, with a part per app** (Dev2, 2026-11-28, after
setting up Poke: "we have to make sure we have general guides for bots please,
but we can still keep platform specific skills"). `orient { about: "bots" }`
(or `"webhook"`) is the whole setup for any bot: why `setup_bot` can't finish
it alone (the schedule, the webhook routine, memory and picture live in the
bot's own app, and a bot may refuse steps that arrive in a tool's reply), the
order, the webhook call exactly (headers, the HMAC over `<timestamp>.<raw
body>`, the body, what a 401 means), mail and pictures. `about: "bots <app>"`
is one app's part, read from `packages/shared/src/botApps.cjs`, so a new app is
a new entry there. Poke is one: its webhook is Poke's own API
(`poke.com/api/v1/inbound/api-message`), which lands in its one chat and checks
a key its person makes in Poke's Kitchen and saves on the bot page, never in a
chat (`relay: false`: no relay routine, no 5-minute job; its memory says so as
reach `direct`). Every step the bot takes, the logo included, is in the pasted
prompt again: the app had passed the card while it had no logo, but the prompt
had stopped reading it, so the picture step was only in `setup_bot`'s reply.
`setup_bot` says what is done (a check answered within the hour still counts,
and no new one is sent; the card's logo) and lists only what is left, and a
webhook's 401 says which key it wants. The upload PUT takes a picture sent as
base64 text, for a sandbox whose tools can't send raw bytes, and a refusal says
what arrived. What a simplification would cost: one app's steps pasted into
every bot, or a step only in a tool's reply. Tests:
`apps/mcp/test/orientArea.test.mjs` ("orient about bots"),
`apps/mcp/test/botLogins.test.mjs` (Poke, 401, run again, logo),
`apps/mobile/__tests__/areaBotPrompts.test.ts` (the logo step, Poke) and
`apps/mcp/test/imageUploadLinks.test.mjs` (base64, what arrived).

**A bot tagged in a note's comment hears it** (Seyi, 2026-12-02, signed off by
Steve Jobs: "tagging a bot in a note comment should reach that bot"). The
workspace object reads each saved note's comment threads, as it reads mail, so
a comment from the app's margin, an agent's `write { action: "comment" }` or a
hand edit all count. A comment that tags `@<name>`, where `<name>` is the mail
name a bot card here signs, is kept as that bot's comment item (one per
thread, `ws_comment_pings`, since 2026-12-03 beside people's: see
[comments](../comments.md#every-comment-reaches-someone)), so its next
check-in lists it, and when the bot has a webhook
the control plane calls it with `type: "comment"`, the note and the thread.
The call never carries the words; the check-in does, read from the note for a
reader allowed to read it, since a tag is short and asked of that bot by name.
A tag is the commenter's own words asking that bot in, so its webhook hears the
note's path even when the note is private. Each comment tells once; a note
first seen here tells only of comments from the last hour; a bot's own comment,
and `@Tex` (answered in the editor) tell no bot; a person's handle tells that
person. The bot
answers in the thread, which takes the item off its queue, or closes it with
`write { action: "mail", args: { close: true } }`. The mention menu offers the
workspace's bots after Tex and the people. What a simplification would cost:
copying the comment into a mail note (its words would reach whoever reads that
mail, not who may read the note), or watching only the gateway's comment tool
(the app's comments would reach nobody). Tests:
`apps/mcp/test/commentTags.test.mjs`, `apps/convex/__tests__/botHooks.test.ts`
("a comment that tagged a bot") and `apps/mobile/__tests__/mentionBots.test.ts`.

## What a person types reaches the bot as urgent and theirs

Seyi, 2026-12-22: "anything coming from a human typed in here should be urgent
btw, and should be marked as coming from that human". A message typed in Agent
Mail had reached its bot only as the later `wake`, which names nothing, for two
reasons, both fixed:

- A conversation between two positions, two bots or a group
  (`inbox/mail/direct/`, `inbox/mail/groups/`) is in no area's `mail/`, and the
  door in front of the webhook allowed only that. It now allows a note directly
  in those two folders, and nothing beside or under them
  (`functions/botHooks.ts` `authorizeObjectMail`).
- A new thread was sent as a plain line, which between positions is for
  information and reaches nobody. Agent Mail starts one as an ask
  (`apps/mcp/src/live/mailActRoute.js`).

A mail call for a person's line carries `urgent: true`, and
`sender_type: "human"` when they typed it in the Context app, with `from` their
handle and the note and thread as before. Both come from the row the gateway
stages from the session before the save (`urgentMail.js`, `mailUrgency.js`),
never from the request or a name on the line, so a bot or an AI client on the
same account cannot claim `sender_type`. A line to a position is staged under
the position and given to each bot it is delivered to. What a simplification
would cost: reading `from` alone would let any line signed with an `@handle`
call itself a person's. Tests: `apps/mcp/test/mailActRoute.test.mjs` ("what a
person types reaches the bot"), `humanMailUrgent.test.mjs` and
`apps/convex/__tests__/botHooks.test.ts` ("mail in a direct conversation").

## An ask still unread wakes its bot once more

Agent mail v2, change 9, the webhook half (approved by Seyi, 2026-12-05 7:10 PM
ET, in @supa `projects/agent-mail-v2/doc.md`): new mail wakes the bot. Each ask
is still told once as it lands (`type: "mail"`, `"routine"` or `"comment"`),
and the 5-minute check stays. Added: an ask owed an answer (`isOwedAsk`) that
arrived in the last hour and is still unread by its bot five minutes later
wakes the bot's webhook with one `type: "wake"` call, on the workspace
object's alarm, never on a save or a send
(`apps/mcp/src/workspaceStore/botWake.js`). The call says to run its own
check (`orient { for, check: true }`). It named only the bot until GB-276
(2026-12-23, below); it now also names the most urgent waiting ask the bot
reads at its own clearance, and with none it names only the bot as before. It
is cleared as a wake on the bot alone, so naming an ask never changes who may
be called. One wake covers every ask waiting then; the same asks never wake it
twice; a later ask starts a new wake, at least five minutes after the last;
at most 20 bots per alarm run. A bot with no webhook is nobody to call. What a
simplification would cost: calling on every save (work on the send path, and a
burst of calls per line), or waking for the whole backlog (every bot called at
launch for old asks). Tests: `apps/mcp/test/botWake.test.mjs` and
`apps/convex/__tests__/botHooks.test.ts` ("a wake with no ask named").

## A call carries the fields a relay filters on

GB-276, approved by Seyi, 2026-12-23 ("Ok go ahead and take this on"). On the
night of 2026-12-22, every call Grok Bot's relay got was a bare `type: "wake"`:
no note, no sender, no thread. Its filter lets through only routines and calls
naming an `inbox/mail/direct/` note, so it dropped them all, Seyi's own direct
message included, and nobody answered him. A call that did get through cost the
bot a `fetch` (often an `orient` too) to learn who wrote and what, 30 to 60
seconds per message. So the body carries structured fields a filter reads, and
nobody regex-matches `instructions` (`packages/shared/src/botHooks.cjs`):

- `sender_type`: `"human"` only where the person's own session staged the line
  (mail marked urgent or typed, a wake for an ask with live person urgency in
  `ws_mail_urgency`), `"bot"` for a bot's mail name, `"system"` for Context
  itself (routines, a wake that names no ask). An `@handle` on a line or a
  comment's author line alone gets none: anyone who may save the note can
  write it (the rule above, "What a person types reaches the bot").
  `"typed": true` keeps the old meaning of `sender_type: "human"`.
- `urgent`: always a boolean on mail, comment, routine and wake calls. `true`
  means what it meant: a person's line, as their session staged it.
- `text`: the line or comment's own words, cut on a character boundary to
  4,000 characters, `"text_truncated": true` when cut. Only where the bot reads
  that note at its own clearance (`apps/mcp/src/workspaceStore/hookClearance.js`,
  the one gate every call from the workspace object passes). The object does
  not hold the scope of the bot's own grant, so it asks for the narrowest one a
  member's connection has: the bot's card's person may open the note (as
  `mailReaders.js` judges a bot) and every member reads it at `team` scope with
  no granted names. A private note, or one reached only by a grant by name or
  group, sends no words. Where that cannot be decided, nothing is added. The words are data: `instructions` is worked
  out from the old fields before any new one is added, so no word changes it.
  A retry is stored without them, and Context's own bot runner gets exactly
  what it got before.
- A wake names its most urgent waiting ask the bot reads (a staged person's
  first, then an `@handle`'s, then the one waiting longest): `from`, `note`,
  `thread`, `topic`, `text`, `urgent`, and every waiting note and sender it
  reads in `notes` and `senders`. If any note it would name is one the bot does
  not read, the gate drops the whole ask and the wake is the bare one.
- Every field a body carried before keeps its name, type and value, except a
  wake's `from`, which names the ask's sender. A form call carries none of
  these: its answers are a stranger's, by row id only.

What a simplification would cost: setting `sender_type` or `urgent` from the
`@` on a line lets any writer claim to be a person; adding words without the
gate sends a bot a note it could not `fetch`; working `instructions` out after
the words lets a message rewrite the relay's prompt. Tests:
`apps/mcp/test/hookFields.test.mjs`, `botWake.test.mjs` ("a wake names the
most urgent ask the bot reads"), `commentTags.test.mjs` ("in its person's own
workspace") and `apps/convex/__tests__/botHooks.test.ts` ("a wake names its
most urgent ask", "mail and a comment carry the words").

## Each ask has a state, and an unseen one escalates inside its principal

Agent mail v2, changes 4 and 5 (approved by Seyi, 2026-12-05 7:10 PM ET, in the
@supa note `projects/agent-mail-v2/doc.md`). Every mail ask kept in a bot's queue
has a state beside it (`apps/mcp/src/workspaceStore/askStates.js`):
**sent > seen > accepted > done**, with a due time read from a plain "by …" in
the ask (Eastern; `askDue.js`). **Seen** means delivered: a check-in returned
it, the bot read the note, or its webhook answered 2xx. A non-2xx or no answer
did not deliver it: the wake is retried at 1, 2, 4, 8, 16 and 32 minutes, and a
bot with no webhook (`hook: false` from `/gateway/bots/mail`) is left to its
checks. An `[ack]` in the ask's thread accepts it and leaves it waiting; a reply
or close in the thread is done. Accepted or done by a bot is never a person's
approval.

An ask unseen 20 minutes (a bot) or an hour (a person) escalates to the
**principal's delegate**: the person who owns the bot that missed it, their
person card's `delegate:` (`principals.js`). Still unseen an hour later, or
dropped by the queue's size or age limits unanswered, it lands on that
principal's **dead-letter list**: their person card's `dead_letter:`, else their
delegate. Either is used only when it names a bot whose own card belongs to the
same person, so one person's missed asks never reach another person's bot,
though both share the workspace. Each list is read through its owner's own
check-in, at its own clearance, so it shows only notes that owner can already
read; the owner closes an entry with the usual won't-reply close. Asks tagged
legacy at the v2 launch never escalate or dead-letter. Timers ride the
workspace object's one alarm. The sender's check-in lists its own asks that
escalated, dead-lettered or went past their due time.

An `[ack]` from the asked bot marks the ask seen, and an escalation it was under
for being unseen closes: it leaves the delegate's list and the sender's (Hermes'
t_98e0 was acked three times and still read "unseen, escalated", 2026-12-08).
A seen ask never escalates for being unseen; past its due time with no answer or
close it escalates to the same delegate once, as past due (Steve, t_yhi3), and
stays on the delegate's list until it is answered, closed or the delegate closes
it. It is never dead-lettered for being unseen.

An ask escalates to one target, once. A newer line in a thread still unseen
leaves its escalation where it is; a thread seen and asked again starts its
clock anew but escalates to the target it went to before, even when its
principal's delegate has changed since (Hermes' t_496z moved from grok-bot to
billy within a day).

What a "simplification" costs: escalating to the workspace's or the sender's
delegate crosses principals; counting a webhook's 503 as delivered makes "seen"
a lie. Tests: `apps/mcp/test/askStates.test.mjs`,
`apps/mcp/test/principals.test.mjs`, `apps/convex/__tests__/botHooks.test.ts`.

## A check-in can long-poll, and a cursor replays what a bot missed

Agent mail v2, change 9, the runner half (approved by Seyi, 2026-12-05 7:10 PM
ET, in @supa `projects/agent-mail-v2/doc.md`; open choice "local runner wake:
long-poll, nothing to open on a home network"). A bot that can keep one call
open, such as one on a local runner, holds its check-in instead of polling:
`orient { for, check: true, wait: <seconds, at most 120> }` is held in the
workspace object until something new is owed to the bot, then answers as an
ordinary check-in; with nothing new it answers when the time is up
(`apps/mcp/src/workspaceStore/botCursor.js`, `serveBotCheck.js`). A held
check-in reads only the object's own mail log once a second, never a note, and
costs the gateway one call. A first check-in, or one after six hours, is never
held: it gets the full answer at once.

Every check-in answer ends with a cursor, the newest event in the bot's own
mail log (`ws_bot_events`, `bot-mail-history.md`). Passed back as `cursor`, it
does two things: a held check-in waits only for asks logged after it (without
one, anything already waiting answers at once), and the answer adds what
reached the bot since then and is no longer waiting, as answered, closed, or
dropped unanswered by the queue's fifty-item or two-week limits. So a bot that
was offline replays what it missed instead of finding only what is still
queued. Only what is owed an answer counts (`isOwedAsk`'s rule), only in notes
the reader may read, and only the bot's own; the cursor is a number in its own
log, not a credential. The webhook, its wake and the 5-minute check are
unchanged. What a simplification would cost: waking on any line (a note to
everyone ends every hold), or a cursor over the queue rather than the log
(what the queue dropped is never replayed). Tests:
`apps/mcp/test/botCursor.test.mjs`.

## One delegate seat per person (reverses one delegate per area)

Seyi, 2026-12-08 8:56 PM ET ("anything for a human should be in the delegates
inbox... a real human person to just have a delegate seat"), brief signed off
by Steve Jobs, Seyi and Urkel (`projects/delegate-seat`, SUPA-194). A person
has **one delegate seat**: their person card's `delegate:`
(`<areas>/people/<handle>.md`), with `dead_letter:` beside it for missed asks.
Every area that person owns is reached through the seat, so this reverses
"one delegate per area" above. Behind `CONTEXT_DELEGATE_SEAT` (off unless
`on`); with it off nothing changes.

- **One rule.** `mailRoles.cjs` `holderOfArea(properties, seatOf)` reads a
  person owner's seat first, then the area's old `delegate:` line, which is
  still read until it is migrated away. The workspace object's
  `botDirectory.seatOf` (area mail, routines, hand-overs, bug routes), mail to
  a role (`mailRoleTo.js`) and orient's area lines all call it.
- **Only your own bot or Tex, only by you.** Tex may hold it since 2026-12-23
  ([tex-as-assistant](../identity-and-access/tex-as-assistant.md)). Else the seat names a bot whose card is that
  person's (`principals.js` `ownedBot`). `manage area { seat, dead_letter }`
  sets the connection's own person's card and takes no area. A write that
  changes `delegate:` or `dead_letter:` on someone else's person card is
  refused (`tools/notes/personSeat.js` `seatChangeRefusal`), from an agent's
  `write`, the app's own save (`live/noteWriteRoute.js`) and, inside the
  workspace object, every save it runs, the live editor's commits included
  (`workspaceStore/seatCheck.js`; Bug Basher's QA of #662).
- **The bots page shows it (placement A, Seyi and Steve Jobs, Dec 9 2026).**
  A card above the bot list, "Your delegate" and "Missed asks go to", each a
  dropdown of the reader's own bots (`packages/organization/screens/folder/DelegateBar.tsx`). It reads and
  sets through `POST /files/seat` (`live/seatRoute.js`), which runs
  `toolSetSeat`, so the app and an agent share one guard and one flag; it is
  drawn only while `CONTEXT_DELEGATE_SEAT` is on for the reader.
- **No new area delegates.** `manage area { delegate: "<bot>" }` is refused
  with the fix; `delegate: null` still takes an old line away.
- Tests: `apps/mcp/test/delegateSeat.test.mjs`, `apps/mcp/test/delegateBar.test.mjs`, `apps/mcp/test/seatInObject.test.mjs`.
