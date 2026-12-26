# A bot has one panel, wherever it opens

*Asked for by Seyi, 2026-12-24*, over a picture of Agent Mail's details of a bot: "can we use the same bot panel as the
/mail page?"

**What it is.** `agentMail/parts/BotDetails.tsx` draws a bot's panel beside its chat in Agent Mail, from the Bots page,
on the bot's own page and in the office: its face and position, how it is doing (Now), what it runs on, the helpers it
has at work, the agent and memory files of its position and of itself, then Settings, Limits and More settings. Each
place says what it knows as a `BotView` (`agentMail/ports.ts`); none draws a panel of its own.

- **The Bots page's Activity, Mail and Setup tabs are gone.** A bot's mail is in Agent Mail and its chat: a
  Chat button beside Wake now opens the chat in the panel's place on a computer
  ([rail-pages-and-panels](./rail-pages-and-panels.md)); a phone opens the chat first. What was in Setup is under More settings: how a bot outside Context is reached, where it works and its
  caps, its routines, its scorecard, its backup bot and Refresh (`areas/BotMore.tsx`). Agent Mail draws the same rows,
  and reads what they need only once More settings is open (`agentMail/live/LiveBotMore.tsx`).
- **Helpers are listed, one row each**, the ended folded; this replaces the closed "2 helpers working · Helpers" line
  of 2026-12-21. A press opens the helper's thread: the chat on the Bots page, its note beside the panel in Agent Mail.
- **The office adds two sections**, mail to the bot's position and its seats and powers (Dev2, 2026-12-16), which the
  other places do not know.
- **A key's last characters are for the bot's own person.** Nobody else is shown the Keys row, in any place.

**What a "simplification" would cost.** Two panels say different things of one bot: one showed a bot's position and
files, the other its helpers and spend. `__tests__/botPanelShared.test.ts` holds what the Bots page must say, and
`__tests__/agentMail/page.test.ts` and `botMore.test.ts` what Agent Mail must.
