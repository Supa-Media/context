# Everyone in a workspace sees how every bot is doing

Decided by the owner (Dev, 2026-12-27). Asked "Do you want everyone in the workspace to see each bot's daily limit and
today's spend, view only?", they answered: "yeah everyone see everrything". It began with a bot that paused at its limit
and a panel that showed nobody but its person why (2026-12-24). This replaces "why is for its own person"
([bot-signs](./bot-signs.md)).

- **What every member reads.** Today's spend, the daily limit and any raise, whether it is paused, waiting or at work, what is
  wrong and since when, its runs, tokens and models: `status` and `live` on `/app/bots/run` and `bot_run`
  (`apps/mcp/src/botRunner/teamRead.js`), and the reason beside a bot's word in Agent Mail (`botStates.js` `signOf`). The Bots page's list says it too.
- **Only its person changes it.** Raise, the limit, pause, wake, stop, setup and every sign-in step are refused to anyone else.
- **What stays its person's.** Its key or sign-in, the names of the accounts it runs on, its computer's name, an error's own
  text (its problem is said in words made for the reader), and the work list of a bot on Tex, whose threads can quote notes others may not open.
- **Members who may see its card.** A guest, a group chat and a member the card is hidden from are
  answered as if no bot had that name.
- **A day nobody could read is said so** (`unread`), to its person too. It used to read as $0 spent and "Turned off".

**What a reversal costs, and what fails.** A teammate mails a paused bot and waits, with nothing to say why.
`apps/mcp/test/botTeamRead.test.mjs` fails if a teammate can change a bot or is told a name above, or if someone outside
reads anything; `botStates.test.mjs` if a guest is told why; `apps/mobile/__tests__/botPanelShared.test.ts` and
`botOnTex.test.ts` if the panel offers anyone else a change.
