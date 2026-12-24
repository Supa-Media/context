# A bot's check-in is one trip to its workspace object

Built 2026-12-24 (SUPA-322), behind the flag `mcp.orient-one-trip-check`, off by default.

A check-in (`orient { for, check: true }`) asked the workspace object three things in a row: which bots the connection
is bound as, which lifecycle sheets it had not read, and then what waits. The object holds all three, so
`ws.bots.checkin` (`apps/mcp/src/workspaceStore/serveBotCheckIn.js`) answers them in one call.

- **The object only says yes.** It judges the bot by the gateway's own rule (`orient/boundAs.js`), over the cards this
  reader may see. Unbound, a stale name, a mailbox its managed runner holds, a name only a listing of the tree settles,
  facts it cannot answer: it records nothing and names no bot, and the gateway judges as it did before. Refusals are
  therefore worded, and decided, in one place.
- **The binding is never kept.** It is read from its row on every check-in, so a removed binding stops at the next one.
  Keeping it longer in the gateway was the other way to save the trip, and would have let a removed one go on working.
- **Unread lifecycle sheets still go first.** Where there are any the object names them and records nothing. The gateway
  hands them over, then checks in, so their steps are in that answer.
- **A managed runner's decision reviews start beside the check-in**, not after it. They check the connection for
  themselves, and are used only when the check-in names the same bot.
- A check-in that waits (`wait`) keeps its separate trips.

What fails if it is undone: `apps/mcp/test/orientOneTrip.test.mjs`, and the call counts in
`apps/mcp/test/agentCallBudgets.test.mjs`.
