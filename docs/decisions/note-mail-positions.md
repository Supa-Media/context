# Note mail: position conversations, and an ask answered by its reference (SUPA-234, Dev2, 2026-12-16)

Part of [note-mail](./note-mail.md); the Step 0 obligation and receipt model is in its section "Role mail reaches an assistant".

Mail between two positions lives in one note, `inbox/mail/direct/pos-A--pos-B.md`, the numbers sorted numerically, so
either side writes to the same place and a rename or a new holder moves nothing. A bot writes there with `write mail`,
`path: "inbox/mail/direct"` and `to: "role:<position>"` (`position` names the one it writes as when it works several); the
note is made on its first line. A person's own connection, bound as no bot, writes there the same way as the position
it holds (Dev2, 2026-12-16): the workspace object takes the account only from the reader, never from the tool's
arguments, and a person never answers through the assistant or manager path a bot uses for a vacant seat. Only an `ask` is owed in a conversation; any other line there is an FYI that owes
nothing (an answer in a thread still wakes the position it is addressed to).

Every ask held by a position carries an opaque **reference** (`r_` and 20 characters), bound in the workspace object
(`workspaceStore/positionConversations.js`, table `ws_mail_refs`) to the note, the thread and the position that owes
it; check-ins list it as the ask's `reply_to`. A reply that passes it lands in that ask's own note and thread, legacy
notes included, settles that ask alone and returns its Step 0 receipt; a retry returns the same receipt and writes
nothing. A reply that names no reference settles nothing: it is a new topic, and the sender is shown the open asks it
may have meant, by reference. Nothing is ever settled by subject (SUPA-225). Who may answer is read from the live chart
on every call: the holder, or the Executive assistant with its person's `mail` power (or the manager's assistant mail
was routed to); a vacancy's asks are worked by its first held manager position; a former holder can do nothing at once.
A reference that is unknown, or not the acting position's, is a bare "stale", so it never names a hidden thread. Every
bot-held position's ask now also opens an obligation, and the row clearing in its thread is its receipt, so a new
holder's answer settles what the former one left open.

**One ask owed by several positions** (2026-12-22): `write mail { to: "role:<a>", also: ["role:<b>"], kind: "ask" }` writes
one line whose text names the others after its topic (`[topic: X] [also: role:pos-5] …`), so older readers (Tex's copy
of `mail.cjs`) still parse it. Each `also` name is read from the chart and judged by reach like `to`; a typed marker is
refused. Each position gets its own reference and settles only its own ask (`positionGroupMail.test.mjs`).

**Private DMs** (2026-12-22): `write mail { to: "<bot>", private: true, text }` is the brief's one new argument, for
personal feedback to one bot or troubleshooting its own failed run. It is the only new line by name to a seated bot that
is not refused (SUPA-275), and it goes to the existing pair note between the two bots (`inbox/mail/direct/bot-a--bot-b.md`),
never a position conversation: no new mailbox, no access change, and a bot that later takes the seat never inherits it.
It is still judged by reach, and is refused for a position, a project, a person, everyone, `also` and an `r_`
reference (`mailPrivate.js`, `mailReach.test.mjs`). Work, decisions and approvals stay on the position.

Not yet: a person answering by reference through MCP (people answer in the thread, in the app), a helper answering for
its bot's position, and groups. A simplification that settled an ask by topic, or let another position use
a reference, fails `apps/mcp/test/orgCoreAcceptance.test.mjs` (the SUPA-225 replay against the real store) and
`apps/mcp/test/positionMessaging.test.mjs`.

