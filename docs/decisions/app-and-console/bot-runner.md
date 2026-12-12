# A bot can run on Cloudflare, and its keys are opened only for one run (2026-12-11)

Project SUPA-208, decided by Seyi on 2026-12-11 (6:52 AM ET, decisions 1 to 5 all option A) with the design of 7:30 AM
ET. A bot whose card says `runs_on: cloudflare` is run by Context instead of on its person's computer. It went on for
staff behind the `bots.runner` flag and launched to everyone the same day (Dev, 10:48 AM ET: "just enable for
everyone"); the flag is gone, and `CONTEXT_BOT_RUNNER` stays the deployment's off switch. Existing bots stay self-hosted until their person switches
"Runs on" in the bot's panel.

- **Where it runs.** `infra/bot-runner`: a Worker with no address, one Durable Object per bot
  (`<workspaceId>:<bot>`, placed `enam`), and a container started for each run and destroyed when it ends. v1 runs
  the Claude Code harness only, billed by the person's Claude subscription, an Anthropic key or a DeepSeek key.
- **How mail reaches it.** A workspace object that would tell the control plane to call a bot's webhook hands the
  item to the runner over the gateway's `BOT_RUNNER` binding instead (`apps/mcp/src/botRunner/deliver.js`). Only the
  item's kind and note path go over, never mail text. Items wait 10 minutes to become one run; a person's line or an
  interrupt starts it now. No webhook and no new secret.
- **One orchestrator per bot, helpers for the work** (decision 5, option A, Seyi 2026-12-11). A run is one instance
  of the bot, the orchestrator: it owns the bot's memory and mail, takes each ask, and hands every ask to a
  short-lived helper (Claude Code's `--agents`), starting them all before it waits on any, so asks run in parallel.
  It does no leg work itself. Mail that arrives mid-run goes to the running orchestrator's inbox, which hands it to
  a new helper in the same run; only what is left when the run ends waits for the next one.
- **No credential in the Durable Object.** A run asks the gateway (`BotRunnerGate`, reachable only through the
  runner's binding) to start. The control plane mints a 60-minute grant for the bot's person, bound to that bot
  (`/gateway/bots/run-grant`, the same pattern as Tex's job grants); the gateway reads the flag, the card (it must be
  the grant holder's own) and today's spend as that person, opens the model credential from the person's vault, and
  hands both to that one run as environment variables of the one process that needs them. The grant ends with the
  run. Only an entry its own person created is ever opened.
- **The Claude login is a button.** The panel's "Connect Claude" runs `claude setup-token` in a short-lived container
  of its own, shows the person Claude's sign-in page, writes back the code they paste, and seals the token it prints
  in their vault. Nobody sees it, and the container is destroyed when the sign-in ends.
- **Money.** The daily limit is in dollars only (default $10), reset at midnight ET; tokens are shown read-only.
  Spend is estimated at list price from each run's token counts, with cache writes at 1.25 times and cache reads at
  a tenth of the input price, also for a subscription, which shows no plan-window percentage in v1. A bot at its
  limit is paused, mails its person once that day, and "Raise for today" adds $5 until midnight ET.
- **An agent does all of it too** (Dev, 2026-12-11: "we really need to be ai native"). The run settings are card
  lines `write` changes; `manage set_area { bot_run }` reads the day's spend, raises the limit, and does the Claude
  sign-in (it answers the sign-in link for the person, and takes back the code they paste), through the same code as
  the panel. A key is never taken through it: `bot_run { op: "key" }` answers a link to the bot's page, where the
  person pastes the key in its Keys row, so it never passes through a model.
- **Every run leaves a transcript** (Seyi, 2026-12-12). When a run ends, the runner reads the harness's own output
  (Claude Code's `stream-json`) inside the container and sends what the bot was asked, what it said, and which tools
  it called with a short result each; its reasoning and its prompt are never read. The runner scrubs keys, tokens and
  phone numbers, and the gateway scrubs again before it writes `bots/<owner>/<bot>/sessions/<UTC timestamp>.md`
  beside the card, as the bot, under a grant minted for that write and checked against the card like a start's. The
  path comes from the card, never from the runner. A harness added to the Cloudflare list needs a transcript reader
  first, or `infra/bot-runner/test/transcript.test.mjs` fails.

What a simplification would cost: a credential kept in the runner's object would sit in storage no request
authorizes; a runner that trusted the ids it was handed would run one person's bot with another's key; mail text
sent to the runner would copy note bodies out of the workspace object. Tests:
`apps/mcp/test/botRunnerGate.test.mjs`, `apps/mcp/test/botRunMcp.test.mjs`, `apps/mcp/test/botRuns.test.mjs`,
`apps/convex/__tests__/botRunGrants.test.ts`, `infra/bot-runner/test/runner.test.mjs`, `infra/bot-runner/test/orchestrator.test.mjs` (two asks in parallel through
helpers, and a mid-run ask reaching a helper in the same run) and
`apps/mobile/__tests__/botRunner.test.ts`; transcripts: `apps/mcp/test/botTranscript.test.mjs` and
`infra/bot-runner/test/transcript.test.mjs`. A transcript that skipped the scrub would put a key or a phone number in a
note every agent can search.
