# Usage pools (SUPA-240)

Built 2026-12-26 from the approved brief (`projects/model-usage-pools` in @supa). Behind flag `finance.usage-pools`,
off by default.

- **One sheet, one writer.** `organization/areas/finance/usage-pools.csv` holds pools, percentage windows, bot ratings,
  applied assignments and the kill switch. `manage` action `usage_pools` writes it; the runner's gate only reads it. It
  holds no login: an account is its environment slot's name, or `own`. A sheet that does not read back whole, or a
  kill value that is not exactly `off`, changes no run.
- **A plan only re-orders the card's chain.** The assigned harness goes first, on the assigned model, with its account
  preferred. It adds no harness and no login, so failover is the runner's existing one
  (`apps/mcp/src/botRunner/signInSteps.js`) and the card stays the floor. A run already going keeps what it started on.
- **Plan-included only, never a step down.** A card that pays per token is never re-ordered or re-modelled, and `apply`
  never assigns a rank below the bot's best (requirement 5: that needs an A/B first).
- **The sheet is a note.** Whoever can edit the finance area's notes can edit it by hand, as they can a bot's card. What
  that reaches is bounded by the two rules above and the card's own chain.
- **Who may change it.** A workspace owner from their own connection, or a bot bound to it that holds the finance area.
  Never an editor, another bot, a group chat, or a turn that read something untrusted.
- **The probe is not a model call.** `apply` checks that the bot's card ranks the harness and that the account is
  connected and not resting. The run is the real test.
- **Not built yet:** the Subscriptions page in admin, per-bot tokens and dollars for each pool, telling Finance about a
  failover, and automatic apply.
