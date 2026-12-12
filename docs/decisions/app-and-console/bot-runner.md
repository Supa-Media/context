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

## A bot keeps its workspace between runs, and has a browser (2026-12-12)

Approved by Dev and Seyi on 2026-12-12 (10:55 AM ET, the environments brief, piece 4, with the recommended picks).

- **Kept workspace.** When a run ends, after its transcript is read and before its container is destroyed, the runner
  takes a Cloudflare container snapshot and keeps its handle in the bot's Durable Object as
  `workspace: {snapshot: {id}, image, at}` (`infra/bot-runner/src/workspace.js`). The next run starts from it, so
  `~/work` and Claude Code's session history (`~/.claude/projects`) carry over. A restore that fails starts a fresh
  container, drops the snapshot, and says "Started fresh: the kept workspace couldn't be restored." in the bot's
  status.
- **The image version is the runtime's.** Snapshots need the `durable_object` scheduling policy, where a container
  starts from a named image, `ctx.container.images.base`, a digest-pinned reference that changes with every build of
  the Dockerfile. A snapshot is restored only on the image it was taken on; one from an older image is dropped. There
  is no constant to bump.
- **No secret is kept.** Right after the harness exits, in the same shell (so the run's secrets are still in its
  environment, and reach `grep` through a pipe, never an argument), the run checks that none of them is written
  anywhere under the bot's home, and marks the run clean. Before the snapshot a sweep deletes `/tmp/run` (the MCP
  config keeps `${CONTEXT_TOKEN}` as a placeholder in any case), every temporary file, `~/.claude/.credentials.json`,
  `~/.claude.json` and its backups (Claude Code keeps a fragment of an API key there), `~/.git-credentials` and
  `~/.config/gh/hosts.yml`, and refuses unless the run was marked clean; then the last clean workspace stays. A check
  that runs over 90 seconds (a very large home) leaves no mark, so that run's workspace is not kept.
- **Reset.** `manage set_area { bot_run: { op: "reset", bot } }` and the app's `/app/bots/run` `reset` (its own person,
  with write scope) call the runner's `/reset`, which drops the handle and stops a run going on now from keeping its
  workspace. A bot moved back to its own computer (the gateway answers a start `self-hosted`) drops it too. Cloudflare
  offers no snapshot delete from a Worker, so a dropped snapshot is left unreachable (only its id restores it) until
  its 30-day expiry; a deleted bot gets no more mail, so its handle stays in its object until then. `bot_run status`
  shows `workspace: {kept, at}`, never the handle or the image.
- **A browser.** The image has headless Chromium with Playwright (pinned, browsers in `/opt/pw-browsers`,
  `PLAYWRIGHT_BROWSERS_PATH`), so a bot can screenshot the app it serves on localhost, which Browser Rendering can't
  reach. The prompt tells it so, and to save screenshots to its own folder in Context.
- **Deploying it.** The scheduling policy can't change on an existing container application, so the runner is a new
  class, `BotRunnerKept` (migration `v2`), on a new application with a named image, `instance` given at `start()`
  (`standard-1`) and no `max_instances` (not supported there; running instances count toward the account's limits).
  `BOT_RUNNER_DO` binds to it. Durable Object storage does not move: each bot's day's spend, queue and sign-in state
  start empty once (mail stays in Context, and the next run reads it). `BotRunner` and its application stay, unbound,
  so a rollback is a config change; delete them (a `deleted_classes` migration and its `containers` entry) once
  nothing needs one. Needs wrangler 4.173 or later.

What a simplification would cost: a snapshot taken without the sweep would keep a model key or a Context grant in
storage no request authorizes, restored into every later run; restoring on another image would run a bot on an image
it was never built for. Tests: `infra/bot-runner/test/workspace.test.mjs` and `apps/mcp/test/botRunMcp.test.mjs`.
