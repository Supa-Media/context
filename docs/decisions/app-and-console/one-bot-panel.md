# A bot has one panel, wherever it opens

*Asked for by Seyi, 2026-12-24*, over a picture of Agent Mail's details of a bot: "can we use the same bot panel as the
/mail page?"

**What it is.** `packages/mail/screens/app/parts/BotDetails.tsx` draws a bot's panel beside its chat in Agent Mail, from the Bots page,
on the bot's own page and in the office: its face and position, how it is doing (Now), and three views shared across layouts. Each
place says what it knows as a `BotView` (`packages/mail/screens/app/ports.ts`); none draws a panel of its own.

- **Overview** shows available spend, up to three recent items and the files for the bot and its position.
  The computer status route reports placeholder zeros. For dedicated Flash the panel shows the daily cap and directs
  the owner to OpenRouter for spend. It never claims a zero bill or offers the unsupported temporary raise.
- **Settings** keeps the computer, environment, provider, model, limits and private setup together.
  Changing a plan previews its consequences. Reselecting the same tool preserves existing billing.
  The dedicated computer option requires a computer able to run bots and a named environment. Switching to
  OpenRouter sets the Claude Code harness, DeepSeek Flash model and computer-only preference in one edit.
  The gateway still checks the exact card, approval and machine before running anything.
- **Work** puts open items first. Search includes finished work even while its rows are folded.
  Only the bot's own person sees its private work list. A helper still opens its chat on the Bots page or
  its note beside the panel in Agent Mail. Chat and pause actions stay above the views.
- **The office adds two sections**, mail to the bot's position and its seats and powers (Dev2, 2026-12-16), which the
  other places do not know.
- **A key's last characters are for the bot's own person.** Nobody else is shown the Keys row, in any place.

**What a "simplification" would cost.** Two panels say different things of one bot: one showed a bot's position and
files, the other its helpers and spend. `__tests__/botPanelShared.test.ts` holds what the Bots page must say, and
`__tests__/agentMail/page.test.ts` and `botMore.test.ts` what Agent Mail must.
