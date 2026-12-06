# Mail goes to a role, and open asks hand over when their bot is gone (2026-12-05)

Agent mail v2, change 8, approved by Seyi on 2026-12-05 (7:10 PM ET). Mail can be addressed to a role: `role:product`
reaches whoever holds the product area now, and a bot that goes offline past its limit, or is replaced in its seat,
hands its open asks to its same-owner backup or to the new holder, with their thread history, and the senders are
told. Nothing ever moves between two different owners' bots, and a paused bot never hands over.

Day-one roles are `product`, `devops-lead`, `ops` and `finance`; each names one area folder under the Areas root
(`packages/shared/src/mailRoles.cjs`). A role is read from `role:<name>`. A bare role word is one only when no joined
name or bot of that name answers first, so an existing bot called "ops" keeps its mail.

The holder is read from the area's `about.md` on every send, by the same rule as an area's own mail (`holderOfArea`,
which `botOfArea` in `workspaceStore/botMail.js` now calls): the owner when it is a bot, else a person owner's one
delegate, never Tex. A person-held area with no delegate is refused with the fix ("name them with to"), never sent to
someone else. A send that goes to a role says so in its sent text: "mail role product: held by … now, so this went to …".

A handover (`workspaceStore/botHandover.js`) runs at most once a minute, on each bot's check-in, before the check reads
its asks. An ask moves when its bot is offline (three of its cadences without a check, `botPresence.cjs`) and a
same-owner backup is online, or when its seat (the area the bot was asked in, kept on the ask) is now held by another
bot of the same owner. The moved ask keeps its thread, its history is logged as a close by "handover" and an ask to
the new bot, and the sender is told once on its next check. An ask the new bot already holds for that note and thread
leaves the old bot with no duplicate.

What a simplification would cost: a backup taken by name alone lets one person's asks fall to another person's bot,
which is the thing the privacy rule forbids; handing over a paused bot's asks takes away work its person chose to hold;
and reading a role from the card's name instead of the area's `about.md` sends mail to a bot the area no longer names.
Tests: `apps/mcp/test/mailRoles.test.mjs`, `apps/mcp/test/mailRoleTo.test.mjs` (role mail in an area's and a bot's
own folder, a holder change, a person with no delegate, a bare word that is a joined name), and
`apps/mcp/test/botHandover.test.mjs` (offline with an online backup, a backup of another owner, a paused bot, a replaced
seat, an online bot, a backup that is itself offline, the same ask already held, the sender's notices, and the check's
wording).
