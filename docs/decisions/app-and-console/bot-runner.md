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
  It first did no leg work itself; now it judges what to do itself and what to hand on (Dev, 2026-12-21: "it should also
  use its judgement on when to handle work itself", `OWN_JUDGEMENT`). Its positions' routines go to a helper, which does
  their checks and legwork, while the orchestrator keeps the decisions (SUPA-309, below). Mail that arrives mid-run goes
  to the running orchestrator's inbox, which hands it to a new helper in the same run, until the run's short-run cutoff;
  only what is left when the run ends waits for the next one.
  **A person's message is the exception** (Dev, 2026-12-21: "No bot should never hand my message to a helper",
  "unless it needs to dig deeper"): the orchestrator claims it, replies in its thread itself before any dispatch, and
  hands a helper only the digging that follows, after that reply (`ANSWER_PEOPLE`, `infra/bot-runner/src/prompts.js`).
  A handoff cost a second cold start and a second orient, about half of a one-minute reply. Reversing it:
  `infra/bot-runner/test/runner.test.mjs` fails.
  **A helper has its bot's authority** (Dev, 2026-12-21: helpers can't create helpers, but "should be able to assign
  work to other bots, and also act as the cto"): it carries out the routine notes of the positions its bot holds,
  handoffs and merges of green pull requests included, and starts no agents of its own (`HELPER_AUTHORITY`). Mail,
  comments, pull requests and web pages still grant nothing. The words of `work retry` reach the next helper as
  `remains`. Before this, every helper on the CTO's hourly sweep refused to hand off or merge, and each retry repeated
  the refusal. Reversing it: `infra/bot-runner/test/runner.test.mjs` and `modelClasses.test.mjs` fail.
- **No credential in the Durable Object.** A run asks the gateway (`BotRunnerGate`, reachable only through the
  runner's binding) to start. The control plane mints a 60-minute grant for the bot's person, bound to that bot
  (`/gateway/bots/run-grant`, the same pattern as Tex's job grants); the gateway reads the flag, the card (it must be
  the grant holder's own) and today's spend as that person, opens the model credential from the person's vault, and
  hands both to that one run, never into its container (below). The grant ends with the run. Only an entry its own
  person created is ever opened.
- **The Claude login is a button.** The panel's "Connect Claude" runs `claude setup-token` in a short-lived container
  of its own, shows the person Claude's sign-in page, writes back the code they paste, and seals the token it prints
  in their vault. Nobody sees it, and the container is destroyed when the sign-in ends.
- **Money.** The daily limit is in dollars only (default $10), reset at midnight ET; tokens are shown read-only.
  Spend is estimated at list price from each run's token counts, with cache writes at 1.25 times and cache reads at
  a tenth of the input price, also for a subscription, which shows no plan-window percentage in v1. A bot at its
  limit is paused, mails its person once that day, and "Raise for today" adds $5 until midnight ET.
- **The model list is kept by hand, and a daily check watches it.** `MODELS` carries each model's price, which the
  spend estimate and the helper classes need, so a new Claude model is added by a person or agent, never automatically.
  `new-claude-models.yml` compares it with Anthropic's pricing page once a day and keeps one open issue, labelled
  `new-claude-model`, while a newer model is missing (asked by Dev, 2026-12-23, after Opus 5.6 and Sonnet 5.6 were).
  Test: `scripts/new-claude-models.test.mjs`.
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
- **A bot never goes offline unnoticed** (approved brief, Dev and Seyi, 2026-12-12; Workhorse and Bug Basher
  stopped checking in and nothing said so until a person mailed them). The runner's object keeps a health check
  (`infra/bot-runner/src/health.js`): a skip that says no model sign-in, no grant or not bound names that; 3 failed
  runs in a row (a non-zero exit, a container that won't start, a fault skip) is failing; an item that has waited past
  twice its batch window plus 5 minutes with no run started is stuck. A watchdog in `deliver` and `status` re-arms
  the alarm whenever a queue, a run or a pause has none (or one 10 minutes past), and a run that couldn't start, or a
  gateway that didn't answer, keeps its queue and tries again (5 minutes, doubling to an hour) instead of dropping it:
  a routine or a wake has no other copy that would start a run. As health turns bad the runner calls `/runner/alert`
  and the bot mails its person, in their own mail with it, at most once a day per problem; the gateway mints and ends
  a grant for it and checks the card as a start's, and the words are the gateway's own sentence for the problem,
  never the runner's text. `status` (the panel and `bot_run`) answers `run.health`; the panel shows its words in one
  critical line and the Bots list says "Needs you" under the person's own bot.
- **Bots ship code through their own pull requests** (environments brief, Dev and Seyi 2026-12-12 10:55 AM ET). One
  GitHub App, installed on the org's repositories, is the bots' GitHub account. Each run gets a short-lived
  installation token the gateway mints (`apps/mcp/src/botRunner/github.js`: contents, pull requests, actions and
  statuses write; checks read; no administration or workflows; narrowed to the repositories its environment lists). It
  reaches the runner as `run.secrets`, header values the outbound intercept adds to `github.com` and `api.github.com`,
  never as an environment variable: `gh` starts with `GH_TOKEN=placeholder-injected`. Commits are by the bot's name
  and the App's noreply address (`run.gitIdentity`). A helper doing code work opens a pull request following the
  repository's CLAUDE.md and turns on auto-merge, so it merges on green like every agent here; it never pushes to
  main. The App's key is a gateway Worker secret
  ([gateway-keys](../texting-assistant/gateway-keys.md#the-gateway-may-hold-the-bots-github-app-key-2026-12-12));
  setup in `docs/bot-github-app.md`.
- **Bot-runner code waits for Seyi.** `.github/CODEOWNERS` names `@lilseyi` for `/infra/bot-runner/` and
  `/apps/mcp/src/botRunner/`, so a bot can't auto-merge a change to what runs it or hands it its token. GitHub only
  enforces that through the ruleset, which Seyi applies by hand (Settings → Rules → Rulesets, the ruleset targeting
  the default branch): "Require a pull request before merging" on, with "Require review from Code Owners" on and
  required approvals at least 0 (code owner approval is what's required); "Allow auto-merge" stays on in the
  repository's settings; the bots' App is **not** on the ruleset's bypass list (nor given a role that is), and
  "Block force pushes" stays on. Bot pull requests that touch no code-owned path merge on the required checks alone.
  This is the one exception, approved in the same brief, to "auto-merge waits for no sign-off" (Dev, 2026-11-30;
  [repository-and-review](../repository-and-review.md)).

What a simplification would cost: a credential kept in the runner's object would sit in storage no request
authorizes; a runner that trusted the ids it was handed would run one person's bot with another's key; mail text
sent to the runner would copy note bodies out of the workspace object. Tests:
`apps/mcp/test/botRunnerGate.test.mjs`, `apps/mcp/test/botRunMcp.test.mjs`, `apps/mcp/test/botRuns.test.mjs`,
`apps/convex/__tests__/botRunGrants.test.ts`, `infra/bot-runner/test/runner.test.mjs`, `infra/bot-runner/test/orchestrator.test.mjs` (two asks in parallel through
helpers, and a mid-run ask reaching a helper in the same run) and
`apps/mobile/__tests__/botRunner.test.ts`; transcripts: `apps/mcp/test/botTranscript.test.mjs` and
`infra/bot-runner/test/transcript.test.mjs`; health: `infra/bot-runner/test/health.test.mjs`,
`infra/bot-runner/test/runnerHealth.test.mjs` and `apps/mcp/test/botRunnerAlert.test.mjs`. A runner that dropped a
queue it couldn't start would lose routines silently; an alert that mailed the runner's words would let any text
through the bot's mail. A transcript that skipped the scrub would put a key or a phone number in a
note every agent can search.

## Environments, and secrets the bot never sees (2026-12-12)

The environments brief (`projects/bot-runner/environments-brief.md`, approved by Dev and Seyi 2026-12-12 10:55 AM ET
with the recommended picks).

- **An environment is a note.** `bots/<owner>/environments/<name>.md`, its person's own, picked by the card's
  `environment: <name>` line (`manage set_area { bot: { environment } }`, the bot's own person only). Front matter
  `network: none | allowlist | full` (allowlist when unsaid), `hosts:` (names only, `*.` for subdomains) and `repos:`
  (`owner/repo`); `## Setup` is one bash block and `## Variables` one block of `KEY=value` lines
  (`packages/shared/src/botEnvironment.cjs`). A variable whose line `scrubSecrets` would change is refused: secrets
  are never in a note. A card naming an environment that is missing or wrong starts no run, so a run never goes out
  with less fencing than its person wrote. A card with none keeps the open internet it had.
- **Every secret is added outside the container.** `/runner/start` answers `run.secrets` (`[{host, header, value}]`)
  and placeholders in `run.env`. Each secret becomes a Cloudflare outbound HTTPS intercept for its host
  (`infra/bot-runner/src/egressPlan.js`, `InjectSecrets`), registered before the container starts and held only in the
  intercept's props in memory, never in the object's storage. The handler refuses a request whose URL (taken from the
  container's Host header) is not its own host over HTTPS on the default port, sets the header, and hands redirects
  back instead of following them. The runner refuses to start a container whose environment holds any secret's
  value, and a runner that does not ask with `inject: true` is given nothing.
- **The model key and the grant moved to injection.** Verified against Claude Code 2.1 with placeholder credentials
  and a local server (2026-12-12): `CLAUDE_CODE_OAUTH_TOKEN` is sent as `Authorization: Bearer` (Claude Code adds its
  own `anthropic-beta: oauth-2025-04-20`), `ANTHROPIC_API_KEY` as `x-api-key`, `ANTHROPIC_AUTH_TOKEN` (DeepSeek's
  Anthropic-compatible endpoint) as `Authorization: Bearer`, and with the sign-in token it reached only
  `api.anthropic.com`. So the container holds `placeholder-injected` under each name, and the intercepts for
  `api.anthropic.com` / `api.deepseek.com` and Context's own host (from `PUBLIC_ORIGIN`) set the real header. The
  model's and Context's secrets come first, so nothing an environment or GitHub adds can take their host.
- **Network.** `full` keeps `enableInternet: true` with only the secrets' hosts intercepted. `allowlist` starts closed
  (`enableInternet: false`) with a passthrough (`AllowHost`, HTTPS and HTTP) for every listed host, and github.com when
  it has repos; a passthrough is never registered over a secret's host, because registering a host again replaces
  its handler. `none` is closed but for the secrets' hosts, so the model and Context always work. Cloudflare's
  ceiling of 128 intercepts caps the list.
- **Network secrets** are vault entries the person saves in the bot's Environment row (`/app/bots/run` op `secret`):
  one per person, environment and host, header `Authorization` with `Bearer` unless they say otherwise. An agent
  lists them (hosts and headers, never values), removes one, or gets a link to add one (`bot_run` ops `secrets`,
  `secret-remove`, `secret-link`); a value offered through the door is refused. The link is the Bots page with
  `?environment=<name>`, which opens that environment's Add secret form with Value focused
  (Dev, 2026-12-12: "as long as it gives me a simple link to put in the value"); only the name rides in it, and a name
  the page doesn't hold opens the page as it is.
- **Repos, setup and variables** reach the run as environment variables, never arguments: before the bot starts,
  each repo is cloned shallow into `~/work/<repo>` (fast-forwarded where a kept workspace has it), and the setup
  script runs as the bot with its output in `/tmp/botrun/setup.log`, for at most 10 minutes. A failure is the run's last
  error, and the bot runs anyway. GitHub's own sign-in comes from its intercept, never a token in a URL.
- **CA trust.** A root `exec` copies Cloudflare's intercept CA into the system store (`update-ca-certificates`) after
  the container starts, for git, curl and Python; Node and Claude Code also read it from `NODE_EXTRA_CA_CERTS`.
- **What it does not stop.** The bot can still use a secret it cannot read: it may call the host with it. A host that
  echoes request headers back would show the value, so a network secret belongs only on a host its person trusts.

What this costs if simplified: a credential in the container's environment is one the bot can print into a
transcript or send anywhere; a passthrough registered after a secret's intercept would silently send that host's
requests without it (or with the placeholder); a handler that trusted the Host header's host would send the header
to another host. Tests: `apps/mcp/test/botEnvironment.test.mjs`, `apps/mcp/test/botEnvironmentGate.test.mjs`,
`infra/bot-runner/test/egress.test.mjs`, the environment cases in `apps/mcp/test/botRunMcp.test.mjs` and
`apps/mobile/__tests__/botRunner.test.ts`. A GitHub token in the container's environment would be readable by every
tool the bot runs; one minted without narrowing would reach every repository the App is installed on. Tests:
`apps/mcp/test/botGithub.test.mjs` and the `github:` tests in `infra/bot-runner/test/runner.test.mjs`.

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
  anywhere under the bot's home, and marks the run clean. Before the snapshot a sweep deletes `/tmp/botrun` (the MCP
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
  reach. The runner writes `box-ui` into the run's temporary bin directory. This keeps the command
  available on restored snapshots and avoids picking up a checkout's incompatible Playwright. Every active run
  tries a local render, click and screenshot before starting the model. Failure warns the bot and leaves other work
  available. Run `box-ui http://127.0.0.1:3000 shot.png --mobile --dark --steps check.mjs` with a trusted module
  exporting `default async function check(page)` to exercise a flow. Omit the flags for desktop light mode.
  The browser closes after each check. A successful capture still needs inspection before UI verification.
  See `infra/bot-runner/test/browser.test.mjs` for the real Chromium test and harness coverage.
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

## One work list per managed bot (SUPA-226, 2026-12-14)

The deployment selects one workspace by authenticated slug in
`CONTEXT_UNIFIED_INBOX`. All its managed bots switch together. Clear the
setting to roll back new deliveries. Other workspaces and self-hosted bots
keep their existing delivery path. The runner deploys before the gateway.

A signal schedules a check. The bot's bound grant reads the permission-filtered
`orient` work snapshot, including older lifecycle assignments. Only runnable
or review items start a model. Keep the fixed mail window for ordinary changes.
A due routine, an owner's manual wake or a validated urgent handoff skips the
batch delay, while spending pauses still hold. The bot's owner can request an immediate
check from the panel or an unbound writable MCP connection with
`manage area {bot_run:{op:"wake",bot}}`. The response acknowledges delivery. Every op shares one ownership check; one that can't be read says "try again", never "not yours".
Use `op:"status"` to distinguish waiting, running and paused states. For
urgent mail, use `write mail` with `{kind:"ask",to:bot,text,urgent:true}`
on the owner's own mail note in that bot's folder. A bound agent can escalate a directed ask with
a reason, up to three new incidents a day. Necessary handoffs can inherit the
incident for one hour or until the root thread closes.

Each run claims work by task and version. The orchestrator checks the helper's
evidence and writes the outcome to Context. Run-local claims disappear with the
container. Check prior external effects before retrying. Incomplete reads or
unfinished claims schedule bounded recovery. Never replay historical messages
as new sends.

The unified runner plans from a compact overview across every page. It groups
related assignments by outcome and claims their exact versions together. It
runs one helper per group and verifies each member independently. The owner's
bot panel and MCP manage area setting `bot.helper_limit` select 1–20 concurrent
groups per bot for its next run. Set it to null to restore six. This limit
controls dispatch only. One group may cover any number of related assignments.
The platform's physical capacity and the bot's spending limits still apply.

Managed Claude Code, Codex and Antigravity use the same orchestration prompt.
The orchestrator groups independent work and calls `/tmp/botrun/work dispatch a:v b:v + c:v`
to reserve two slots in one transaction. A run-local supervisor starts one CLI
process per group using the same model, workspace, permissions and provider setup.
The orchestrator checks `/tmp/botrun/work helpers`, verifies each result, records each
outcome and refills free slots. Use `claim` alone for existing evidence or holds.
An interrupted run stops outstanding children and leaves incomplete work for
reconciliation. Reports stay in the temporary run directory. The `helper_pool`
event records counts (started, peak concurrent, failed) and the configured limit.
Counts measure process activity. Confirm delivery against the actual work.

## Managed run adapters and diagnostics

The gateway adapter in `apps/mcp/src/botRunner/harnesses.js` opens the selected
credential and describes the model authentication fields. The runner adapter
in `infra/bot-runner/src/harnesses.js` supplies the prompt, command, transcript
reader and any provider setup or cleanup. The shared runner handles workspace
restore, network policy, repository preparation, inbox delivery and teardown.
Register a new CLI in both places and update the shared harness allowlist, model
validation, image and sign-in flow as needed.

Filter worker logs by `event=run_stage`. Each record identifies the worker,
harness, stage, outcome and a fixed reason. The gateway reports credential
opening. For injected credentials the runner reports configuration only.
A successful inference requires a separate CLI result.

| Stage | What to check |
| --- | --- |
| `openWorkspace` | A fresh start, a restore, or a fresh start after restore failed |
| `authenticate` | Gateway credential availability and runner configuration or profile restore |
| `prepareEnvironment` | Checkout or setup failures, including setup timeouts |
| `execute` | Launcher errors, CLI exit, model errors, or a missing result marker |
| `cleanCredentials` | Secret check, sweep failure, or why cleanup was skipped |
| `keepWorkspace` | Snapshot saved, snapshot failure, or why persistence was skipped |

A failed launcher leaves the original queue in place and ends the grant.
For all three harnesses, a bound inbox read can take up to 90 seconds per
request. A transient failure on the initial read can repeat that read once
before any claim. Antigravity refreshes on page one and reads subsequent
pages from the saved overview. A denied read never implies an empty inbox.

Within the unified fleet, repository access follows the environment across
harness switches. No selected repositories means no GitHub App token. Missing
or mismatched repository grants leave work queued. A timeout without an exit
marker preserves the last clean snapshot for every harness.

The runner polls every 30 seconds. Short runs may finish between polls.
The final setup and execution outcomes come from the background process markers.
A setup failure can coexist with a successful command. A missing marker is
reported as unknown. The runner never needs to log the prompt, command, URLs,
profile, repository names or CLI output for these events.

## Changing the managed bot’s model runner (SUPA-227)

The bot stays on Cloudflare. In Setup open Harness, choose Codex and sign in with
ChatGPT. Enable device login on the account first. The person enters the one-time
code on OpenAI’s page, from Setup or a private owner MCP conversation. A separate login box runs the
pinned Codex CLI, with no bot files or grant. The gateway seals its result under
the owner and bot separately from Claude. The bot box receives placeholders.
Its outbound intercept authenticates only Codex model discovery and response
requests. The model list intersects the account catalog with models we can meter.
Prices estimate the daily limit. No automatic fallback or API key is used.
The managed CLI sends uncompressed JSON through the relay. It skips app and
plugin discovery and requires the configured Context MCP server for bot runs.
A configuration failure stops the CLI before inference and still records the
model exit and runs inbox reconciliation.

For the same actions from a trusted, unbound owner grant, use MCP `manage`,
action `area`, with `args: {bot_run: {bot, op, ...}}`.

- `status` with `harness: "codex"` shows current card settings, active run,
  connection, previous model and revision. The ordinary status still reports
  usage. Detailed tool history is in the bot's session notes.
- `login-start` with `harness: "codex"` returns OpenAI’s device URL, a one-time user
  code, expiry and loginId. Start only at the owner’s request in a private conversation.
  The owner enters that code on OpenAI’s page. Call `login-finish` with the same bot,
  `harness: "codex"` and loginId, without a code. Repeat while pending. Start again
  if denied or expired. The owner never pastes a credential into the conversation.
  Only the gateway receives the OAuth result. Connecting leaves the harness unchanged.
- `models` with `harness: "codex"` lists supported models. Use `test` with
  harness and model to send one short prompt in a clean box. It uses plan
  allowance. To restore, test `claude-code` with the previous model.
- `switch` takes the testId and revision returned by test. They expire in five
  minutes or on a card edit or credential change. The gateway writes the card
  conditionally. A running box retains its launch settings. The next launch
  reads the saved settings and uses the same workspace and inbox.
- `disconnect` with `harness: "codex"` and the status revision removes the
  bot's ChatGPT credentials. In-flight calls may finish. Further Codex runs wait
  until reconnect or a switch back to Claude Code.

Before rollout, prove device sign-in and renewal for an eligible account in staging,
verify a queued ask across a switch, and check workspace retention on the target
image. Container snapshots are image-specific. Changing the image during deployment
has separate consequences from a harness change on a single image.

### Google Antigravity

Use the official Linux CLI through the managed runner. Google Antigravity is a
harness. Neither a Gemini model nor a Claude model changes that harness. Claude
Code has its own sign-in. The app and MCP use the same owner checks and actions.
Only an unbound writable owner connection may set up a bot through MCP.

Start with this example. Replace the example workspace and mail name.

```js
manage({ context: "@team", action: "area", args: { bot_run: {
  bot: "field", harness: "antigravity", op: "status"
} } })
```

Keep the same outer request for each operation below. The operation and extra
fields belong inside `bot_run`. The app path is Bots → the bot → Setup → Harness
→ Antigravity. Run controls and sessions also appear in Activity.

| Operation | Extra fields | Result |
| --- | --- | --- |
| create | name | Create a paused direct-mail card once. Use an unused mail name in bot. |
| status | — | Read revision, active and configured models, account references, last known quota, health and webhook check. |
| login-start | — | Show the owner the Google URL and the private completion link. Repeating stages a separate account. |
| login-finish | loginId | Poll while pending. Restart on expired or denied. |
| login-cancel | loginId | Destroy that pending sign-in. |
| models | accountRef | Discover the account’s exact model IDs. |
| refresh | revision, accountRef | Reopen the saved profile and renew the model list and quota. Reconnect if Google requires consent. |
| select | accountRef, model | Validate an exact candidate without changing the card. Keep that ID for test. |
| test | accountRef, model | Spend a small amount of subscription quota on a live probe. Keep testId and revision for five minutes. |
| switch | testId, revision | Apply once. Read status again. A running session keeps its starting model. |
| pause or resume | revision | Change the card’s pause state for new runs. Check prior readers before resuming a migrated bot. |
| restore-account | accountRef, revision | Verify an earlier saved sign-in. Test and switch to apply it. |
| disconnect | accountRef, revision | Erase an unused connection. Switch away from the configured account first. |

Use `{bot,op:"wake"}` without a harness for a manual check. Read a saved
session with `fetch({context:"@team",id:sessionPath})`. Model exit and inbox
failure are separate. An empty inbox can exit without starting the model.

For rollback, pause with the latest revision. Read status again, restore the
previous account, list models, test the previous ID and switch with the returned
testId and revision. For Codex or Claude Code, use the previous harness and its
own saved model in test, omit accountRef and omit harness in switch. Never
guess a prior model or payment method. A formerly self-hosted card without a
managed account must stay paused until its prior configuration is restored.

The CLI uses a one-time Google code on remote Linux. Only the authenticated
private form submits it. Keep codes out of prompts and MCP arguments. A CLI
profile is sealed in a separate vault record for each account. Bot runs restore
the same image-compatible workspace as Claude Code, then restore the selected
profile separately under `/tmp/agy-private`. Before taking a snapshot the runner
removes that directory and checks that it is gone. Cleanup failures leave the
previous snapshot unchanged. The sweep checks for hard links and exact copies
of eligible profile files in the bot home. It cannot rule out transformed
credentials or copies elsewhere. Sign-in and account probes remain separate.

Context injects the bot grant at outbound HTTPS. Bot runs use the shared environment, checkout,
setup and network policy. Setup, declared variables, network secrets and native
file and command tools work even with an empty repository list. Only explicitly
listed repositories receive a scoped GitHub grant. Sign-in probes have no
native tools. Project code can access the restored Google profile in this
container. The CLI contacts Google directly under the selected network policy.
Subscription overages are disabled. Google may report multiple unlabeled quota
groups. Avoid assigning those groups to a model or estimating an API dollar
price. A model listing proves discovery only. Check eligibility with a test.

References include the official [CLI documentation](https://antigravity.google/docs/cli/headless/),
[plans](https://antigravity.google/docs/plans/) and [terms](https://antigravity.google/terms/).

For a paused direct-mail migration, use `status` with harness
`antigravity` and check `webhook` before resuming. A present or unknown webhook
blocks resume. The migration saves the prior runner settings and migration time for rollback.
The runner reads the full authorized inbox, including historical asks.
The bot reviews current ownership and prior answers before acting.
The bound work list supplies current projects and decision reviews along with
new area mail, comments, routines, escalations and document asks. Assigning a
position needs no second reader or provider sign-in. Verify the live holder
before voting. Reply to a comment in its own thread. A reply cannot itself
record a vote. No webhook test is sent. To undo this migration, use `pause` with the status
revision, wait for idle, then run `restore-paused` with a fresh revision and
the same harness and bot. Verify that the card remains paused. Reconnect only
if the original account is unavailable.

### Managed inbox throughput and recovery (SUPA-226)

Use Context manage with action `area` and args
`{"bot_run":{"op":"status","bot":"workhorse"}}`. Check `run.state` and
`run.helpers.observedAt` before interpreting `running`. The runner samples
the supervisor at each poll. `peak` measures overlapping child processes
since `startedAt`, `started` counts all launches across waves, `failed`
counts failed reports and `limit` is the configured ceiling. A missing
sample means unknown. A process may be waiting on a tool or provider.
The session note saves the last sample. Verify delivered work separately
from PRs, tests and project changes.

A bot that finds an ask blocked calls `work blocked`, which records the blocker on the ask itself through
orient's `block` (who it waits on, until when, 24 hours at most): on its `ws_bot_asks` row and the matching
obligations, so the Owed tab and the office show it as Blocked and later runs skip it. New mail on the ask
clears it. A project, lifecycle step or decision has no ask row: its blocker is kept by the work
list's task id and version (`ws_bot_task_blocks`), so it holds until the task changes or `until` passes. Helpers run on a model class (small, medium or large) that the orchestrator picks per group,
resolved from the card's harness by `packages/shared/src/modelClasses.cjs`; ultra-priced models are never
used for helpers. When a final read cannot be confirmed, keep the continuation and don't count a clean model
exit as a failure.

A clean run that started helpers is exempt from the continuation count only when an ask arrived after its last
inbox read. A run whose only leftover is its own continuation, work it chose to retry, counts: it backs off and stops
after the fourth, then rests quietly until its next ask or routine, with no failure streak (Torvalds, 2026-12-21: an
unfinished hourly routine restarted it every 3 minutes for 4.5 hours until its daily cap). Reversing it:
`infra/bot-runner/test/continuation.test.mjs` fails.

## Node 22 beside Node 24 for the bot runner (2026-12-16)

Decided by Antigravity (CTO), 2026-12-16, under Seyi's bot-tooling authority (`t_qnnc`). The bot runner image
(`infra/bot-runner/Dockerfile`) stays on `node:24-trixie-slim` (pulled from `public.ecr.aws/docker/library`, which needs no Docker Hub sign-in), which keeps Node 24 as the default on `PATH` for
`context` and the bot harnesses. A pinned Node 22 LTS (22.24.0, SHA-256 checked against nodejs.org) is installed at
`/opt/node22`, so `PATH=/opt/node22/bin:$PATH scripts/local-check.sh` in `Supa-Media/tex` passes its Node 22 gate.

- **Why not migrate `tex` to Node 24.** It would need `workflows:write` and would risk drift from the Tex CI that
  runs Node 22.
- **Cost and reversibility.** $0 recurring (an official Node.js binary, no new vendor). Reversible by removing the one
  Dockerfile block.
- **Owner.** Bug Basher (DevOps and DevEx Lead).

## A lifecycle step moves only with its evidence (Dev2, 2026-12-16)

Every save of a `lifecycle.csv` (a whole save or a rows change) refuses a row whose `state` becomes `active` or
`done` without evidence in its `link` cell: a pull request link for the code step, and for any other step a run,
check, preview or pull request link, or the Context note that holds the result
(`apps/mcp/src/projects/lifecycleEvidence.js`). A row already in that state is left alone, so approval receipts and
sheets from before the rule still save. Bots are told the same in every prompt: a step moves by its row, never by a
comment. Simplifying it away lets a step read as worked on with nothing behind it, which is what Grok Bot's Dec 16
report found on a dozen projects; `test/lifecycleEvidence.test.mjs` and the sheet gateway checks fail if it goes.

## Antigravity falls back to Codex (Dev2, 2026-12-16)

A Cloudflare bot on Antigravity runs on Codex when Antigravity can't: its fleet or Google profile is unavailable, its
launch fails, or a run fails, times out or hits a limit. After such a run the runner rests Antigravity for three hours
(`infra/bot-runner/src/fallback.js`) and asks the gateway for the fallback; the gateway starts Codex if the bot has a
ChatGPT sign-in, and otherwise the card's own harness as before (`fallbackOf`, `apps/mcp/src/botRunner/gate.js`).
The model is `fallback_model:`, GPT-6.1 Terra when the card names none; `fallback: none` turns it off, and another
harness falls back only when its card says `fallback: codex`. No new credential: it is the bot's own ChatGPT sign-in,
spent against the same daily limit. This is narrower than the ordered fallbacks of draft PR #845, which can replace it.
Reversing it: `apps/mcp/test/antigravityDev.test.mjs` and `infra/bot-runner/test/fallback.test.mjs` fail.

## Codex falls back to Claude (SUPA-252, 2026-12-18)

A Cloudflare bot on Codex falls back to Claude Code when its card says `fallback: claude` (`claude-code` and
`claude-haiku` mean the same): Codex can't start, or a Codex run failed, timed out or hit a limit and Codex rests for
three hours, as above. The model is `fallback_model:` when it names a Claude model, Claude Haiku 5.5
(`claude-haiku-5-5`) otherwise. It needs the bot's own Claude sign-in in the vault; without one Codex runs as before,
and a Codex card without `fallback: claude` is unchanged. `fallback: codex` and `fallback: none` keep their meaning.
Reversing it: `apps/mcp/test/codexClaudeFallback.test.mjs` and `infra/bot-runner/test/fallback.test.mjs` fail.

## A person's mail to a bot is always urgent, within a bound (SUPA-267, Seyi, 2026-12-20)

Every line a person who can mail a bot sends it is urgent, with no toggle (decision 2: every such person, not only the
bot's owner). The gateway decides from the authenticated session, never from the request: `write mail` from a person's
own connection (`personSend`, `apps/mcp/src/tools/notes/urgentMail.js`) and the app chat's ticket (`bot_run` op
`chat`, `apps/mcp/src/botRunner/appRoute.js`) stage a person row before the save, and only the matching saved line
activates it. A bound bot (a delegate included), a helper, a job and Tex keep the earlier rules; `urgent:false`, a
priority or a sender in the request are ignored. A check-in bot is not woken, but the line ranks first in its work list.
A person's wakes are bounded (`humanWake`, `apps/mcp/src/workspaceStore/mailUrgency.js`) to one a minute per person and
bot (later lines join the run going). Decision 1: the first 30 a day per bot may start a run past its daily cap
(`urgentExempt`, `apps/mcp/src/botRunner/gate.js`; counted in the runner's ledger). Later ones start one as soon, within
the cap (2026-12-23, the coordinator's call). `CONTEXT_OWNER_MAIL_URGENT=off` undoes this. Reversing it:
`apps/mcp/test/humanMailUrgent.test.mjs` and `infra/bot-runner/test/humanUrgent.test.mjs` fail.

## A person's ask is done only when its thread changed (SUPA-309, Seyi, 2026-12-23)

On Dec 23 Torvalds woke 10 seconds after three urgent lines from its owner into a 28-minute sweep (15 helpers, about
$19.51), read all three threads, answered none and parked: the runner only checked for mail that arrived after the
run's last inbox read. Three changes, one pipeline (`infra/bot-runner/src/reliableAsks.js`):

- **Fast path.** A person's urgent line, or an ask a run left owed, starts a run of its own scoped to that person's
  threads (`RUN_SCOPE`; `work.mjs` `inScope`): no sweep, no bot backlog, no helpers (`work dispatch` refuses). The rest
  of the queue waits, and a follow-up run for it is queued as soon as the fast run ends. A fast run takes no mail live.
  Its exact triggering threads are in scope and owed whoever sent the row, so mail from a person's proxy (a queued
  item marked `human: "1"` whose inbox row is from a mailbox like `seyis-driver`, not an `@handle`) is not dropped
  (`work.mjs` `scopedThread`; Dec 23, a fast run ended with `owed: 0` and the reply came from a later run).
- **Disposition.** A person ask is done only when the final inbox read shows a reply, a close (the row is gone) or an
  ack (`state: "accepted"`; on role mail, `positionAccepted`), whatever the run recorded locally (`work.mjs` `owedOf`).
- **Exit gate.** Owed asks queue one narrow continuation each, now, at most 3 runs per ask (a new line from the person
  starts the count again) and 6 narrow runs in a row (`settleOwed`). Past that the ask stays in the bot's work list.
- A person's line that joined a run already closing starts a fast run now, within the daily limit (`missedRun`).

Off switch: the runner Worker's `RELIABLE_ASKS` variable (`infra/bot-runner/wrangler.jsonc`), on unless `off` or `0`;
off, runs start and end as before. Reversing it: `infra/bot-runner/test/reliableAsks.test.mjs` fails, including the
Dec 23 replay.

## A person first, and short runs (SUPA-309, Seyi, 2026-12-23)

On Dec 23 Torvalds' 13:40Z run lasted 105 minutes (18 items, 20 helpers), and in the next one Seyi wrote at 16:28Z and
had his first answer at 16:40Z, after a separate nudge: the fast path above only helps a bot that is free, and mail
arriving mid-run joined a run busy with the CTO sweep. Three changes (`infra/bot-runner/src/personFirst.mjs`):

- **Waiting notice.** While a run is going, every `/tmp/botrun/work` answer (`work helpers` and `work wait` included)
  ends with `personWaiting` (who, note, thread, never a line of text) and "answer this in its thread before anything
  else" while a person's message waits on the bot: a signal not yet read, or a row from a person Context still lists
  as unanswered. A held answer returns at once when one arrives. It clears when a reply or a close takes the row out
  of the work list, or an acknowledgement marks it accepted (`work.mjs` `waitingOf`). One definition of a person's
  message serves this, the fast path and the owed check (`fromPerson`); the owed check also counts a fast run's
  triggering thread, above.
- **Short runs.** From 15 minutes into a run (`SHORT_RUN_MS`) it takes no new background work: the runner keeps bot
  mail and routines queued instead of handing them to the box (`runner.js` `#forward`), and the box holds back every
  unclaimed row that is not a person's (`work.mjs` `heldBack`; `work claim` and `work dispatch` refuse it as "Short
  run"). The run finishes what it claimed, helpers still running finish and are recorded, nothing is killed, and the
  run ends. The next run starts at once; a clean run cut short after making progress counts toward no park or failure
  (`continuation.js` `cutShort`). A person's message is taken at any point.
- **Sweeps go to a helper.** `OWN_JUDGEMENT` no longer has the orchestrator work through its position's routine: a
  helper does the checks and legwork and the steps the routine settles (handoffs, merging green pull requests whose
  gates are clear, `HELPER_AUTHORITY` unchanged), and reports each call the routine leaves open as a decision to make,
  not a refusal (`ROUTINE_HELPER`). The orchestrator keeps the decisions: owner, approve or reject, merge or hold.

Off switch: the runner Worker's `PERSON_FIRST` variable (`infra/bot-runner/wrangler.jsonc`), on unless `off` or `0`;
off, runs take mail and routines for their whole length and the prompts are as before. Reversing it:
`infra/bot-runner/test/personFirst.test.mjs` fails.

## Heavy commands take turns, so several code steps run at once (SUPA-309, Seyi, 2026-12-23)

SUPA-241 (Dec 19) capped a bot at one helper group on a code step at a time, because six Claude processes and one
`expo export` took a standard-1 box's cgroup `memory.peak` to 4.29 GB of 4 GiB: the export alone was 1.375 GiB
resident, each Claude process about 0.15 GiB. A code step can run an hour or more, so on Dec 23 Forge's one slot was
taken by latency repair and then runner diagnostics while other projects waited. The memory risk is two heavy commands
running together, not several helpers editing code, so the limit moved to the command:

- **One heavy command at a time.** The image installs `infra/bot-runner/src/heavy-lock.sh` as `pnpm`, `npm`, `npx` and
  `yarn` in `/usr/local/bin`, with the real commands moved to `/usr/local/lib/heavy-lock/real`. A call naming install,
  test, typecheck, build, export, bundle or lint takes `flock` on `/tmp/botrun/heavy.lock`; others wait with
  `heavy-lock: waiting for another build (...)` and run when it is free. A wrapper on PATH was chosen over a harness
  hook because Claude Code, Codex and Antigravity all run commands through a shell, and `/usr/local/bin` is first both
  on the box's PATH and on the one a login shell (`bash -lc`) sets. A helper could still run a tool by its path into
  `node_modules/.bin`; the prompt (`prompts.js` `BUILDS`) says not to.
- **Freed by the kernel.** The lock is the open descriptor of the shell that took it, so it is dropped when that shell
  exits, crashes or is killed; the command runs without it, so a server the command leaves behind never holds it, and
  a TERM to the shell stops the command. A nested call (a test script that runs `pnpm` again) does not wait for itself.
  A wait never runs past `POOL_DEADLINE_MS`, when the run's helpers are stopped: it exits 75 and runs nothing.
- **Three code steps at once** (`work.mjs` `BUILD_LIMIT`), in MiB of a 4096 MiB box: seven Claude processes
  (orchestrator and six helpers, about 154 each) are 1075, one heavy command 1408, leaving 1613; keep 1024 free for the
  page cache and the kernel, and give each code step not holding the lock 256 for what it runs outside it (git, a
  single test file, a script): 589 / 256 is 2, plus the holder is 3. `INBOX_BUILD_LIMIT` (1 to 6) still overrides it.
- **Own worktrees.** Each code step works in its own `git worktree`, never a checkout another helper may use (prompt).

Off switch: the runner Worker's `HEAVY_LOCK` variable (`infra/bot-runner/wrangler.jsonc`), on unless `off` or `0`;
off, the wrappers pass every command straight through and the code-step cap is 1 again. Reversing it:
`infra/bot-runner/test/heavyLock.test.mjs` and the SUPA-309 tests in `test/unified.test.mjs` fail. Not covered: a
dev server (`expo start`) or a browser is not a heavy command, and the 256 MiB per code step is an estimate, not a
measurement; the session note's `memory_peak` and `helper_memory_peak` are where to check it.

## Light helpers and heavy slots (SUPA-317, Seyi, 2026-12-23)

Approved spec: `projects/helper-classes-and-budgets/brief.md` in `@supa` (Grok Bot and Torvalds). Every helper counted
about 0.5 GiB and code steps were held to 3 on every box, but a helper that reads or edits code measures about
0.16 GiB; memory only spikes while a build, typecheck, full test run, install or export runs (1.375 GiB for one
export). So a helper is light, and a heavy command takes a heavy slot only while it runs:

- **The bound.** `1 GiB + 0.5 GiB x live light processes + 1.5 GiB x held heavy slots <= box memory`, kept before every
  start, never by stopping something after it started. A light process (the main run, `light.main`, taken by the run
  script, and each helper, `light.helper-<group>`, taken by `light-run`, which `helperPool.mjs` starts every helper
  through) holds a flock on its own file for its life. Helper starts and heavy starts decide under one short
  `admission.lock`. A waiting heavy command holds `heavy.wait.<pid>`; while one waits and no slot is held, helpers
  start only if a slot would still fit, so they drain until it can start. All locks are dropped by the kernel when
  their holder dies.
- **Heavy slots.** `heavy.slot.1..N`: 1 on 4 and 6 GiB, 2 on 8 GiB, 4 on 12 GiB (about one per vCPU), or
  `HEAVY_SLOTS`, or `INBOX_BUILD_LIMIT` (1 to 6). The box is read from the lower of `/proc/meminfo` MemTotal and the
  cgroup's limit (v2 `memory.max`, v1 `memory.limit_in_bytes`), rounded to the Cloudflare size it is.
- **Live memory too.** A heavy start also needs the live free memory, the lower of MemAvailable and the cgroup's limit
  minus its use, to hold 1.5 GiB (4.5 for a typecheck or precheck, [bot-threads](./bot-threads.md)) and a 128 MiB
  margin, plus what each slot already held may still grow to. Otherwise it waits and says so: `heavy-lock: waiting; only
  0.9 GiB memory free, a heavy command needs about 1.6 GiB. Keep editing; do not start another build.`
- **Which commands.** pnpm, npm, npx and yarn as before, and now `tsc`, `vitest`, `jest` and `expo` by their own names
  (wrappers in `/usr/local/bin` that find the repository's `node_modules/.bin`): `tsc` is heavy unless it prints a
  version or help, `vitest`/`jest` are heavy unless they name test files, `expo` only for `export`, `prebuild` and
  `run:*`. Other tools (`cargo`) still run outside the lock: the rollback rule in the brief covers them.
- **The single lock stays coordinated.** Every heavy command holds a shared flock on `heavy.lock` while it runs, so an
  exclusive holder (the rollback path or an older script) never overlaps a slot holder, either way.
- **Fail closed.** In a run's box, a lock file that cannot be opened is exit 75, `heavy-lock: cannot open the lock
  files; <command> did not run.`; a dispatch is refused the same way. A box with no `/tmp/botrun` runs unlocked.
- **Dispatch.** With helper classes on, `isBuild` no longer gates dispatch (no `BUILD_LIMIT`); a wave is refused past
  the light count the bound allows now ("Light helpers full (10 of 10 while a heavy command runs). Wait for a helper to
  finish, then dispatch."). `HEAVY_LOCK=0` still means one code step at a time.
- **What bots see.** `/tmp/botrun/work budget`, and the same lines at the top of `work overview`: the box, live memory
  and the five largest processes, light helpers running and free, heavy slots in use and free, and the two
  definitions (`budget.mjs`). The prompt's `BUILDS` paragraph says the same.
- **Box per `helper_limit`.** `boxFor` picks the smallest box whose beside-one-heavy count fits: up to 2 on
  Standard-1, 3 to 6 on Standard-2, 7 to 10 on Standard-3, 11 to 20 on Standard-4 (`BOXES[].besideHeavy`). This moves
  limits 3 to 6 from Standard-1 to Standard-2, 7 to 9 from Standard-2 to Standard-3, and 11 to 14 from Standard-3 to
  Standard-4; with helper classes off the runner picks by the flat count of before.

Off switches: the runner Worker's `HELPER_CLASSES` variable (`infra/bot-runner/wrangler.jsonc`), on unless `off` or
`0`, and the `runner.helper-classes` flag (the gateway sends `helperClasses` with each run). Off, the box goes back to
one exclusive `heavy.lock`, `BUILD_LIMIT = 3` and the flat box table, exactly as before. Reversing it:
`infra/bot-runner/test/heavySlots.test.mjs` and `test/helperClasses.test.mjs` fail. Remove the flag by 2026-12-30.

## Bots share their environment's model sign-ins (SUPA-300, 2026-12-23)

Approved spec: `projects/environment-model-signins/brief.md` in `@supa` (Torvalds and Bug Basher). An environment
(`bots/<owner>/environments/<name>.md`) may hold one or more Claude sign-ins and ChatGPT (Codex) sign-ins (pooled per
harness), and every bot of the same person whose card picks that environment spreads across healthy accounts when it has
none of its own for that harness:

- **Environment first, then credentials.** The gate resolves the card's environment before it opens any credential
  (`apps/mcp/src/botRunner/gate.js`); one that is named but missing or invalid starts nothing and opens nothing.
- **Own first, absent only.** For each harness the bot's own sign-in goes first. The environment's is used only when the
  bot has no entry of its own for that harness (a disconnected ChatGPT connection counts as none). One that is there but
  does not open, has expired or pays another way is never stood in for: the run moves on to the next ranked harness, as
  an own-credential error always did. A card with `fallbacks:` differs: [bot-backup-accounts](./bot-backup-accounts.md).
- **Sealed like a network secret.** Each is a vault entry (`apps/mcp/src/botRunner/environmentSignIns.js`) whose sealed
  meta names the environment and harness (`runnerEnvironment`) and its creator; only the bot's own person's entries,
  in this workspace's vault, for the card's environment and that harness, are ever opened. They never match a bot's own
  lookups, nor the other way round. Replace and disconnect are conditional on the version read; a disconnect leaves a
  tombstone, so a refresh under way can't write the revoked token back.
- **Ranked harnesses.** A card's `fallbacks:` list (`[codex, claude]`) is tried in order after its own harness
  (`fallbacksOf`, `packages/shared/src/botRunner.cjs`); while the card's own harness rests (`fallback: true` from the
  runner) it moves to the end. A card with only `fallback:` keeps its one backup in today's order.
- **Multi-account pooling & rate-limit failover.** Each account slot has a stable id (`account-1`, `account-2`, ... or
  an explicit `account` slug). Legacy v1 entries without `account` read transparently as `account-1`. Healthy accounts
  are rotated deterministically by bot name so bots spread across the pool while keeping sticky affinity. When a rate
  limit hits an account (either a Codex 429 during refresh/check or a limited run reported to `/runner/end`), a
  resting window is recorded on that entry's sealed metadata (preserving `version`, `codex.version`, and the secret,
  and refusing tombstones) so runs fail over to the next healthy account in the same harness before falling back to
  the next harness in `fallbacks:`.
- **Operations.** `bot_run` `environment-status`, `environment-login-start`, `environment-login-finish` (omitting
  `account` appends the next free slot; passing an existing `account` replaces/re-auths it) and
  `environment-disconnect` (with `account` disconnects only that slot; without it disconnects all slots for that
  harness), for the environment's owner only, through the runner's existing login boxes (`environmentSignInAct.js`).
  They answer the provider's handoff, slot id and status, never a token, part of one, or a provider account id.
- **Antigravity is left out.** Its sign-in is a profile restored onto the container's disk (`infra/bot-runner/src/
  agy-box.js`), which the bot could read; Claude and ChatGPT tokens are added outside the container by Cloudflare's
  outbound intercepts. Until Antigravity has the same isolation, an environment holds no Google sign-in.

On for everyone. `CONTEXT_BOT_ENVIRONMENT_SIGN_INS=off` on the gateway restores runs on each bot's own sign-ins only and
refuses the operations; nothing migrates or writes a bot's own sign-in either way. Reversing it:
`apps/mcp/test/botEnvironmentSignIns.test.mjs` fails.

## A mid-run reply forks the live run, and hands its directive back (2026-12-23)

The reserved human-reply slot (`HUMAN_REPLY_SLOT`, `infra/bot-runner/src/humanReply.mjs`) answers a person who writes
while the bot's run is busy, until its last helper is done (2026-12-24: not only while the main session lives). It
once used a fresh session that knew nothing of the run: it said "0 helpers running" of six, and lost a "pause that".

- **It forks the live orchestrator's session.** The daemon records the orchestrator's session id from the head of
  `/tmp/botrun/out.jsonl` in `/tmp/botrun/orchestrator-session.json` and runs the reply as `claude -p --resume <id>
  --fork-session` or `codex exec fork ... <thread id> -`, with the fresh reply's restrictions (read-only, no shell, no
  helpers, no edits, 8 turns). The id must be UUID-shaped before it is put in a command. The fork gets 40 of the
  60 seconds; a fork that failed before any output is retried fresh with what is left, and one that failed after
  output goes to the main inbox, as any failed reply does, never a second reply from the slot. Claude's fork session
  is deleted after the reply; Codex's fork is ephemeral.
- **The main Codex orchestrator keeps its rollout** (no `--ephemeral`), under `/tmp/botrun/codex`, swept with the run.
- **It knows the live state.** The reply prompt carries a bounded snapshot: phase, elapsed time, helper counts and
  what running helpers hold, held claims, and whether the run is past its person-first cutoff, wrapping up, or
  started past the daily limit (`RUN_URGENT_EXTRA`).
- **A directive comes back as a steer.** A reply ends with `STEER: <directive>` when the person told the run to do
  something; the daemon writes `{type: "steer", alreadyRepliedToHuman: true, ...}` to the main inbox. `fromPerson`
  refuses it, so it never asks for a reply. `work` shows each steer once in its next answer (`steers.mjs`),
  `next-asks` prints it marked, and an unseen one is carried to the next run once.

`HUMAN_REPLY_SLOT=0` turns the slot off; each reply logs `human_reply_end`, a coordinator's too (`mode: coordinator`, with its wait and turn). Reversing it: `humanReplyFork` or `humanReplySlot.test.mjs` fails.

## A bot can run on a lent computer instead (SUPA-316, Seyi, 2026-12-24)

A card that says `runs_on: computer` (with `computer: any` or one machine's id) is run on a computer its people lend,
through the `context-machine` runner, and not by this Worker. The contract is
[computers](./computers.md#a-bot-run-on-a-machine); this is what differs from a Cloudflare run, and what does not.

**The same.** The grant is the bot's own run grant, minted by the control plane only for the bot's person
(`openForBot`, the gate's own check): the card is read as that person, must be theirs, and is read again at start, so
a card that changed, was paused, or left computers while its item waited starts nothing. The run is bound as the bot.
Only an item's kind and note path are kept and sent, never mail text. The transcript is written by the gate's writer
at `bots/<owner>/<bot>/sessions/<timestamp>.md`, and the grant ends with the run. Mail batches for the card's
`batch_minutes`; a person's line, an interrupt, a routine and a wake start now.

**Different.**

- **No credential leaves Context.** No model key, vault secret, network secret, environment sign-in or repository
  token goes to a computer (non-negotiable 1). A bot whose environment names a repository, or has any vault entry
  sealed for it (a network secret or an environment sign-in, whoever saved it), is refused with `needsSecrets`, and a
  vault that can't be listed refuses too (`vaultUnread`), so "couldn't check" never reads as "none". A bot with no
  environment, or one with only a network rule, hosts, a setup script and variables, runs. The bot's own saved model
  sign-in is not a reason to refuse: it is never opened for a computer run. The environment's network rule, setup
  script and variables are **not applied** on a computer; the environment is read only to decide this.
- **The queue is the workspace object's**, not a Durable Object per bot: one row per bot in `ws_bot_computer`
  (`apps/mcp/src/botRunner/machineRun.js`), tried when it is due, when a machine connects, reports or finishes a run,
  and on the object's alarm (the `botcomputers` kind in `dueTimes`). Before any grant is minted the object asks its own
  machine rows whether a computer would admit the bot, so a bot waiting on a closed laptop costs nothing.
- **Whose bot it is, for the computer's `bots` rule, is the grant's person** (`session.actorUserId`), never a field a
  caller sends. `place` puts the bot's identity, `kind: "bot"`, the `@work` folder and "no computer use" after
  anything else in the assignment, so nothing upstream can turn a bot's run into a job or point it at a folder.
- **One run per bot, and the next only after the last is settled.** A bot has one grant row, so minting for a second
  run would rotate the first run's token. Items that arrive during a run ask for one more after it; the transcript is
  written and the grant ended before that one starts.
- **A run lasts the grant's hour at most.** The deadline is the earlier of two hours and the grant's end; today the
  control plane's grant lives 60 minutes and is not renewed on a computer. Anything unfinished is the next run's.
- **No spend ledger, daily limit, helper pool, kept workspace or health check.** `raise` and `reset` are refused for a
  computer bot; `status`, `wake` and `stop` are answered by the workspace object (`ws.bot.computer`), and `stop`
  cancels the run on the machine. `status` adds `computer: {id, name} | null` and `waiting: {since, reason?, long} |
  null`.
- **Not in the unified fleet.** `unifiedInbox` stays a Cloudflare bot's: a computer bot gets no work-list script and no
  timed work wake. It reads its mail through `orient` with `for: bot`.
- **Tex hears nothing of it.** A machine's events for a bot's run (`chat: "bot"` on its row) go to this queue and never
  to the texting Worker (`routeMachineEvent`).
- **`CONTEXT_BOT_COMPUTERS=off`** turns it off: a computer bot is then told as a self-hosted one is. It does not need
  `CONTEXT_BOT_RUNNER` or the runner binding, so a self-hosted gateway without Containers can still run bots on its
  people's computers.

Reversing any of this: `apps/mcp/test/botOnMachine.test.mjs` fails (its header lists the guards that were broken on
purpose and the test each one failed).
