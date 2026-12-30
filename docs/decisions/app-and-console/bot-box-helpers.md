# A bot's helpers on Tex run in the bot's own box (SUPA-367, 2026-12-24)

A bot that runs on Tex ([one kind of bot](./one-kind-of-bot.md)) thinks in Tex's Worker and hands long work to helpers.
Tex's own box has no internet, on purpose, so a coding helper there can't push code. Such a helper runs where the bot's
helpers always have: in the bot's environment, with its sign-in, repositories and network. Tex asks for it through one
action of [the door](./bot-door.md), `tex_bot_box`: `assign`, `status`, `deliver` and `cancel`. It is
for our own bots alone, whose person is an owner or editor of `@context-lc` (`helpersBoxOn`): the box is
only for them, and it stays (Seyi, 2026-12-26: a bot may have to run outside the shared server to watch it). It was behind `bots.helpers-box`, for staff, until 2026-12-26. For anyone else the action answers `off`, the runner's
gate opens no box, and Tex is told the box is closed. No other bot's runs change.

## Who may ask

Only a bot's own live run, for itself. The workspace, bot and person come from the call's grant and the card it reads. A
call that names one is refused, so there is nothing to name somebody else's bot with. A helper in the box works on a grant
of the same bot that is [marked as a helper's](./bot-door.md#a-runs-grant-and-its-end), so the action refuses it, and the
action is on Tex's private door only.

`status` and `cancel` ask for no card, nor whose bot it is. A bot paused in the middle of a job, or a person who left our team, must not
leave a helper that nobody can stop.

## The box is a second one, beside the bot's own

The runner keeps an object `tex:<workspaceId>:<bot>` with its own container, workspace and conversations
(`infra/bot-runner/src/texHelpers.js`). The coordinator that runs every other bot stays as it is, and a bot moved back to
the runner finds its own box as it left it. Only the day's spend is shared, on the bot's one ledger, so the daily limit
and Raise mean the same thing on both.

The box also tells the gateway what it spent (`/runner/spend`), for the one count kept of a bot's runs on Tex
([the door](./bot-door.md#what-a-bot-spends-in-a-day)). Each report is an amount with a key of its own. It is sent again
until it is confirmed, for six hours, and counts once. A box opens only while the larger of that count and the runner's
ledger is under the limit, today's Raise included wherever it is kept: the sum would count the box twice, and the ledger alone would miss what Tex spent. A count
that can't be read opens nothing. It is never the person's allowance, because their own plan already paid.

One box serves all the helpers of one bot. A secret is added outside the box by host, so everything in it shares one
sign-in and one grant. A box for each helper would be cleaner and would cost a container start and a clone each time.

- **A call only writes down what was asked.** One alarm does the work, so a call sent twice starts one helper. A start is
  once for a job and part, and a later part first ends the earlier one.
- **"Ended", and a cancel's ok, mean no process of that helper is left.** Whoever takes the work over never works beside
  it. A box that won't let one go for five minutes is destroyed.
- **Every end names its grants.** An end that names none would end every grant of the bot's, the run that asked included.
  The hash is kept before the box starts, so a crash while opening still ends it, and with nothing to name no end is sent.
  An end nobody confirmed is sent again each minute until the grant's hour is over.
- **One person's work never runs on another's grant.** A bot handed to somebody else loses its box and what was in it.
- **Claude Code or Codex.** Antigravity runs as another user, where a message or a stop can't reach it.

**It closes five minutes after its last helper ends** (`IDLE_MS`). A box costs at most $0.07 an hour at the smallest size
and $0.40 at the largest, busy the whole time (`BOXES` in `packages/shared/src/botRunner.cjs`), so one idle stretch costs
at most 1 to 4 cents. The bot's own box closes when its run ends, or up to an hour later where its card sets
`warm_minutes`. A bot on Tex runs no coordinator, so its two boxes are not both busy.

## Its pull request is read by the gateway

`status` carries the helper's pull request: open, merged or closed, and its checks. The box only names it, and the box is
untrusted. So the gateway reads it, only when the bot's environment lists that repository, on a token that can only read.
It is read when Tex asks, at most once a minute, for a week after the helper ends.

## Known limits

- A helper that hides its processes from its own box's list can outlive its cancel until the box closes.
- The shared grant ends with the box, not with each helper.
- A bot renamed mid-job finds a new box. The old one still ends its helpers at their deadline and closes.

**What replacing it costs.** Opening Tex's own box to the internet would give every texted job a way out. Letting the call
name the bot would make one leaked grant every bot's. Reusing the coordinator's box would put the two systems' work, and
their ends, in one place while bots are still moving over.

Tests: `texHelpers` and `texPool` (`infra/bot-runner/test`), and `texBotBox` (`apps/mcp/test`).
