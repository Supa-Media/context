# A person ranks a bot's backups in its Setup (SUPA-359, 2026-12-24)

Seyi, 2026-12-22: "the top one runs first, and each one below it is the next fallback." Until now the order was a hand
edit of the card's `fallbacks:` line ([bot-backup-accounts](./bot-backup-accounts.md)). A "Run order" row in a bot's
Setup, and `bot_run` `order` and `order-save` for an agent, now read and set it. It shipped off, behind
`bots.run-order`; that switch was removed (SUPA-483), so it is on for everyone.

- **The list is the gateway's own chain.** `apps/mcp/src/botOrder/chain.js` asks `chooseSignIn`, the function every run
  starts with, for its first step, rests that step and asks again until it has named them all. The openers it hands over
  answer from the vault's sealed facts, never a token. The app draws the answer and works nothing out itself.
- **One row for each provider**, not each login: the gateway picks among a provider's logins. A provider with nothing to
  sign in with is not numbered, because it is never tried, and a save says it will take it off the card.
- **The main provider is fixed at the top** here; the Harness row changes it (with `bots.shared-harness` on, also for a bot that only uses shared logins). No backups writes its own name
  (`fallbacks: [claude]`), since an empty list would put the bot's own sign-in first again.
- **Moving a card onto the shared logins is its own button**, with what it costs said beside it, because it changes
  whose plan pays. An agent gets the same words in `next` and is told to say them first.
- **Only the bot's own person saves**, from the app or an owner connection no bot is bound to, with the revision they
  read; a stale one is refused. The revision covers only what the order is read from (`READ_FROM` in `order.js`), so a new
  model or limit never refuses a ranking; the write itself still never lands on an edit it didn't read. Somebody else's bot reads as its card's provider names, without what is signed in.
- **A backup keeps the card's own word** (`claude-haiku` runs a different model from `claude`).
- **Codex is not offered to a bot with `coordinator: on`** until one real run is proven: the first had no tools
  (SUPA-325). A card that already has it keeps it.
- **It sits beside `botRunner/`**, not in it, and reads through its exports: that folder was being rebuilt at the time.

Reversing it: revert the pull request that added it; every card keeps the order it has.
`apps/mcp/test/botRunOrder.test.mjs` fails if the list and the real gate ever disagree, and
`apps/mobile/__tests__/botRunOrder.test.ts` holds the row.
