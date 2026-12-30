# A bot's check-in and its card

## The one trip was removed (2026-12-26)

From 2026-12-24 (SUPA-322) a check-in could ask the workspace object once, for the binding, the unread lifecycle sheets
and what waits, behind `mcp.orient-one-trip-check`. The flag was never on for everyone and its trial did not run;
orient met its target without it, so the flag and its code were removed rather than launched (SUPA-483,
`projects/flags-due-dec-31`). A check-in takes its three trips. Pull requests #1610 and #1622 hold the removed design,
including how a lost answer was asked for again.

## The two binding flags were removed (2026-12-26)

`mcp.orient-bound-held` kept a bot's binding for a minute between check-ins and `mcp.orient-parallel-binding` read its
card beside it. Neither showed a gain in production, so both went with their code (SUPA-322, SUPA-483, from pull request
#1788). A check-in reads its binding afresh each time, so a removed one stops at the next; fetch still keeps its own.

## The bot's card settles a check-in

Built 2026-12-24 (SUPA-365). It shipped behind `mcp.orient-card-answer`; that switch and the lookup it went back to
were removed (SUPA-483), so the way back is a revert. `orient` over MCP is handed no flags (SUPA-468), so until the
switch was removed, MCP connections were still answered by the older lookup.

Which bot a check-in is for is one ask of the workspace object (`botCard`, `workspaceStore/botCardFacts.js`), because the
object holds every card. A check-in and `orient { for }` use its answer, and it makes no more calls.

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
