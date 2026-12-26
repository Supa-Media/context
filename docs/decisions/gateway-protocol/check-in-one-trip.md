# A bot's check-in is one trip to its workspace object

Built 2026-12-24 (SUPA-322), behind the flag `mcp.orient-one-trip-check`, on for staff first (2026-12-24).

A check-in (`orient { for, check: true }`) asked the workspace object three things in a row: which bots the connection
is bound as, which lifecycle sheets it had not read, and then what waits. The object holds all three, so
`ws.bots.checkin` (`apps/mcp/src/workspaceStore/serveBotCheckIn.js`) answers them in one call.

- **The object only says yes.** It judges the bot by the gateway's own rule (`orient/judgeBotCard.js`), over the cards
  it holds. Unbound, a stale name, a mailbox its managed runner holds, a card that does not settle it, facts it cannot
  answer: it records nothing and names no bot, and the gateway judges as it did before. Refusals are
  therefore worded, and decided, in one place.
- **A check-in on this path never uses a kept binding.** It is read from its row every time, so a removed binding stops
  at the next one. That includes the fallback: when the one call fails, the gateway reads the binding afresh, even with
  `mcp.orient-bound-held` on. (Without this flag, that one keeps a binding for up to a minute.)
  Keeping it longer in the gateway was the other way to save the trip, and would have let a removed one go on working.
- **A lost answer is asked for again, not lost.** A check-in moves the bot's last check-in time and tells each handover
  notice once. If the object records it and the answer never arrives, the gateway checks in a second time. Both tries
  carry one id, and the object keeps for ten minutes what the first used up (`workspaceStore/checkTries.js`), so the
  second gives the same previous check-in time and the same notices, judged again for that reader. With
  [`mcp.handover-told-after`](./handover-told-after.md) on, the notices are not used up at all.
- **Unread lifecycle sheets still go first.** Where there are any the object names them and records nothing. The gateway
  hands them over, then checks in, so their steps are in that answer.
- **A managed runner's decision reviews start beside the check-in**, not after it. They check the connection for
  themselves, and are used only when the check-in names the same bot.
- A check-in that waits (`wait`) keeps its separate trips.

## The bot's card settles a check-in

Built 2026-12-24 (SUPA-365), behind the flag `mcp.orient-card-answer`, on for everyone and kept only to turn it off.

Which bot a check-in is for is one ask of the workspace object (`botCard`, `workspaceStore/botCardFacts.js`), because the
object holds every card. Both kinds of check-in, and `orient { for }`, use its answer, and it makes no more calls.

- **Three answers stay apart:** there is no card (the bot checks in), the card could not be read (try again in a minute;
  the gateway has already tried twice), and the card is there but can't be used: this connection can't see it, or it is
  encrypted or has a mistake in it. Only the first checks in; the rest record nothing.
- **The person's own cards decide before anyone else's,** and the answer is the same whichever of its names a bot asks by.
  A folder follows the same order. One that names another owner asks for that owner's bot, and says nothing of a card
  there that is not this connection's.
- A card this connection can't see is said to be there, to a connection already bound to that bot, and nothing in it is.
- A card larger than the facts keep counts as one with a mistake, never as one to try again.
- Refusals are logged as `bot_check_in_refused` with a reason and no names.

What fails if it is undone: `apps/mcp/test/checkInCard.test.mjs`.

What fails if the one trip is undone: `apps/mcp/test/orientOneTrip.test.mjs`, `apps/mcp/test/oneTripLostAnswer.test.mjs`, and the call counts in
`apps/mcp/test/agentCallBudgets.test.mjs`.
