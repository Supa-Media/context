import botCharacters from "../../../../../packages/shared/src/botCharacters.cjs";

const { BOT_COLOR_NAMES } = botCharacters;

/** An area's settings (owner and delegate among them), metric and bots (`manage area`). See `tools/notes/setArea.js`. */
export function areaToolDefinitions() {
  return [
    {
      name: "set_area",
      title: "Set up an area",
      description:
        "Manage areas, bot settings and bot runs. Set the owner (@handle or bot name), delegate (the one bot or Tex acting for a " +
        "person owner in this area: their executive assistant or another), modes, approval rules and its one metric (a metric note's name in the data folder's metrics/, with a " +
        "target). bot makes or changes a bot's card; webhook saves a bot's webhook sealed (never shown again), or with remove: true removes it; test_webhook sends it a signed test call; " +
        "setup_bot, from a bot's own main chat, is its whole setup in one call: it binds and answers with every step left; bind_bot only binds; unbind_bot takes a binding off this connection, so it is its own person again; " +
        "pulse: true writes the area's routines from templates (improve your metric, then one per mode), pulse: false pauses them; " +
        "attach and detach say which projects serve the area; start_helper, from a bot, starts a helper (Claude Code or any agent) as its visible sub-agent, and end_helper ends one. " +
        "seat and dead_letter set your own executive assistant, on your person card: the one bot of yours that every area you own reaches (or \"Tex\", which goes through your asks as you), and the one that takes your missed asks (no area). " +
        "bot_run is a bot's Run and Spend, its own person's (no area): status, wake (check the inbox now without sending mail), raise (today's limit up one step), reset (its next run starts from a fresh workspace), stop (ends the run going now; its workspace stays), login-start and login-finish (Claude sign-in: hand the person the link, then pass the code they paste back), key (a link where the person pastes the API key; never take a key yourself), and environment-status, environment-login-start, environment-login-finish and environment-disconnect (an environment's own Claude, ChatGPT or Antigravity sign-in, which the person's bots on that environment use when they have none of their own). " +
        "area is needed for everything but a bot's picture, character and color, setup_bot, bind_bot, unbind_bot, bot_logins, run_routine, start_helper, end_helper, seat, dead_letter and bot_run.",
      inputSchema: {
        type: "object",
        properties: {
          area: { type: "string", description: 'The area\'s folder, like "areas/finance". Needed for everything but setup_bot and bind_bot.' },
          owner: { type: ["string", "null"], description: "@handle or bot name; null clears it." },
          delegate: { type: ["string", "null"], description: "The one bot's name (or Tex) that acts for this area's person owner here; never a person, none when a bot owns it; null clears it." },
          seat: { type: ["string", "null"], description: "Your executive assistant: one of your own bots, acting for you in every area you own, or Tex. Takes no area; null clears it." },
          dead_letter: { type: ["string", "null"], description: "The one bot of yours that takes your missed asks. Takes no area; null clears it." },
          modes: { type: "array", items: { type: "string" }, description: "Any of Visionary, Manager, Doer; [] clears them." },
          approvals: { type: "array", items: { type: "string" }, description: "One-line rules that need the owner's approval first; [] clears them." },
          metric: {
            type: ["object", "null"],
            description: "The area's one metric; null clears it.",
            properties: { name: { type: "string" }, target: { type: "string", description: 'What good looks like, like "over $5" or "under 2 days".' } },
            additionalProperties: false,
          },
          bot: {
            type: "object",
            properties: {
              name: { type: "string" },
              kind: { type: "string", description: "The app it runs in: grok (the default), muse or instinct. A card with no reach is reached its app's way: grok by webhook, muse and instinct by checking in." },
              whose: { type: "string", description: "The @handle of the person the bot belongs to." },
              reach: { type: "string", enum: ["webhook", "mail"], description: "webhook: Context calls it; mail: it checks its mail on a timer." },
              avatar: {
                type: "object",
                description: "Its logo, shown for it in the app: data (its base64), or url (https), which Context fetches only when the person's own words ask for it (person_said).",
                properties: { url: { type: "string" }, data: { type: "string" } },
                additionalProperties: false,
              },
              avatar_dark: {
                type: "object",
                description: "Its logo on a dark screen, for a logo that does not read on both; avatar draws everywhere else. Same shape as avatar.",
                properties: { url: { type: "string" }, data: { type: "string" } },
                additionalProperties: false,
              },
              character: {
                type: ["string", "null"],
                description: 'What it is drawn as with no picture of its own, a keyboard character with eyes: "random", or one by name or mark (star or *). Takes its avatar away. null: the one its name gives it.',
              },
              color: { type: ["string", "null"], description: `The character's color, light and dark handled for you: "random", ${BOT_COLOR_NAMES.join(", ")}. null: the one its name gives it.` },
              works_in: {
                type: ["array", "null"],
                description: "Its cap in each area it holds: the whole percent of its weekly usage that area may spend (left out for no cap). Replaces the list; an area not on it, or null, has no cap.",
                items: { type: "object", properties: { area: { type: "string" }, cap: { type: "number" } }, required: ["area"], additionalProperties: false },
              },
              helper_limit: {
                type: ["integer", "null"],
                description: "Maximum concurrent helpers for this Cloudflare bot, 1 to 20. Pass null to restore the default of 6. Only the bot's owner may change it.",
              },
              batch_minutes: {
                type: ["integer", "null"],
                description: "On the Cloudflare runner, how many minutes its mail waits so a burst becomes one run: 1 to 30; null for the default, 15. A person's line skips the wait. Only the bot's own person sets it.",
              },
              warm_minutes: {
                type: ["integer", "null"],
                description: "On the Cloudflare runner, how many minutes its box stays running after a run so the next run starts sooner: 0 to 60; null for the default, 0 (off). Every run step still runs. Only the bot's own person sets it.",
              },
              computer: {
                type: ["string", "null"],
                description: "Which computer runs a runs_on: computer bot: \"any\" or a computer's id; null clears it.",
              },
              environment: {
                type: ["string", "null"],
                description: "On the Cloudflare runner, which environment its runs get: the name of one of yours (bots/<you>/environments/<name>.md), or <owner>/<name> for a colleague's in this workspace, whose saved logins it then uses; null for none. Only the bot's own person sets it.",
              },
            },
            required: ["name"],
            additionalProperties: false,
          },
          webhook: {
            type: "object",
            properties: {
              bot: { type: "string", description: "The bot's name; bot.name when left out." },
              address: { type: "string", description: "A public https address." },
              header: { type: "string", description: "One header to send, as Name: value." },
              signing_key: { type: "string", description: "ctxbot_ and 64 hex characters from a random source; Context makes one nobody sees when left out." },
              header_from_shell: { type: "string", description: "A header's name (Authorization): you get a one-time curl command that sends its value from your shell, so you never see the secret." },
              remove: { type: "boolean", description: "true removes the bot's saved webhook (pass only bot, as the webhook's stored mail name, like poke: that exact row, never resolved through a card). Whoever set it, the bot itself or an owner may." },
            },
            additionalProperties: false,
          },
          test_webhook: { type: "string", description: "A bot's name: send its webhook a signed test call." },
          pulse: {
            type: "boolean",
            description:
              "true turns on pulse checks: writes this area's routines from templates (improve your metric, then one for each of its modes), keeping any already there; false pauses the ones a template wrote.",
          },
          bind_bot: {
            type: "string",
            description:
              "Your own bot name, said from your main chat: this connection is that bot here from now on, so what it writes is signed by the bot, and Context mails you a check to answer within 5 minutes. When your card moved or the old one is archived and your mail name is kept, this takes over the joins your earlier card left under that name, so you can join those notes again. Needs no area.",
          },
          run_routine: {
            type: "string",
            description:
              "A routine note's path: send that area routine to its bot now, out of turn, as the area panel's Run now does (its bot, list and share; never past a cap). Needs write access; no area.",
          },
          unbind_bot: {
            type: ["string", "boolean"],
            description:
              "This connection stops being a bot it bound itself as: one bot's mail name, or true for every bot. It is then its own person again, signing with their name, and owner-only steps (publishing the org chart, switching a bot's harness) work from it. Refused for a managed bot run, a helper or Tex. Needs no area; pass nothing else with it.",
          },
          bot_logins: {
            type: "boolean",
            description: "true says how many bot logins this workspace holds, of how many it can: counts only, never a name. Owner only; needs no area; pass nothing else with it.",
          },
          setup_bot: {
            type: "string",
            description:
              "Your own bot name, said from your main chat: your whole Context setup in one call. It binds this connection as that bot (as bind_bot does), mails you the check, and answers with every step left, filled in for you: answer the check, what to remember, your webhook routine and your picture. Do them in order. Like bind_bot, it takes over the joins your earlier card left under your mail name when the card moved or the old one is archived. Needs no area; pass nothing else with it.",
          },
          start_helper: {
            type: "object",
            description:
              "From a bot's own connection, before it starts Claude Code (claude -p) or any agent for deep work: makes that helper's note in your bots folder and answers with a one-time shell command that saves the helper's own Context connection to a file, the command line to start it, and its standard brief. The helper shows as \"<name> via <your name>\" and reports to you in its note. Needs no area.",
            properties: {
              task: { type: "string", description: "One line: what the helper is for." },
              name: { type: "string", description: 'What the helper is called, like "Claude" (the default).' },
              hours: { type: "number", description: "How long it may run, at most 24 (8 by default)." },
              as: { type: "string", description: "Your mail name, when this connection is several bots." },
            },
            required: ["task"],
            additionalProperties: false,
          },
          end_helper: {
            type: "object",
            description:
              "Ends a helper: from the helper itself with { summary } when its job is done (its note says done and you are mailed the summary), or from its bot with { note, summary } to stop one. Its connection closes at once. Needs no area.",
            properties: {
              summary: { type: "string", description: "What was done, with links." },
              note: { type: "string", description: "From the bot: the helper's note, bots/<you>/helpers/<its note>.md." },
            },
            required: ["summary"],
            additionalProperties: false,
          },
          bot_run: {
            type: "object",
            description:
              "A bot's Run and Spend, for its own person. status answers run.health: { ok: true }, or { ok: false, why: no sign-in | no access | failing | stuck, words } with one plain line to tell the person. Its run settings (runs on, harness, model, billing, plan, daily_limit, batch_minutes, helper_limit, warm_minutes, environment) are lines on its card: change them with write, or batch_minutes, helper_limit, warm_minutes and environment with bot. " +
              "An environment is a note, bots/<you>/environments/<name>.md: front matter network (none, allowlist or full), hosts and repos (owner/repo), and ## Setup (a bash block) and ## Variables (KEY=value lines, never a secret). Needs no area.",
            properties: {
              op: {
                type: "string",
                enum: ["status", "live", "wake", "restart", "logins-status", "logins-approve", "logins-withdraw", "raise", "reset", "stop", "key", "login-start", "login-finish", "secrets", "secret-remove", "secret-link", "models", "openrouter-models", "test", "switch", "disconnect", "create", "login-cancel", "refresh", "select", "restore-account", "restore-paused", "pause", "resume", "environment-status", "environment-login-start", "environment-login-finish", "environment-disconnect", "environment-openrouter-share", "move", "work", "work-act", "order", "order-save"],
                description:
                  "openrouter-models lists every model an OpenRouter API key can run the bot on, with its price per 1M tokens; private false means its host may be outside the US or keep the notes the bot reads, so say so before you write it as the card's model. live returns bounded mid-run logs, recent events, stderr/setup tails, helper stats, running processes and output idle time for an active run. wake asks your managed bot to check now without sending mail. restart stops then wakes. Tex threads use work-act. logins-status gives the exact version for logins-approve. logins-withdraw revokes one approval. These need an unbound owner or delegated admin for another bot. Check status after wake. Spending pauses apply. reset drops the bot's kept workspace so its next run starts fresh. stop ends the run going now and keeps the workspace; mail still queued starts the next run. key answers a link where the person pastes the bot's API key; the key never passes through you. secrets lists an environment's network secrets (hosts and headers, never values), secret-remove removes one by host, and secret-link answers a link that opens that environment's Add secret form, where the person pastes one. environment-status lists all connected accounts per harness (claude-code, codex, antigravity) and their resting status; environment-login-start and environment-login-finish sign one in (omitting account appends account-1, account-2, ...; passing an existing account replaces/re-auths it); environment-disconnect removes one account by account or all accounts for that harness when omitted. Bots with no sign-in of their own spread across healthy accounts and fail over on rate limits. order reads the model providers a bot's runs try, main first, and what each signs in with; order-save sets its backups, with the revision order gave. Neither changes the main provider. With bots.shared-harness on, status also counts shared logins per provider and says whether the main one can be changed; models, test and switch use the shared login a run would use when the bot has no sign-in of its own for that provider, and switch moves the old main to the front of fallbacks on one card save. In a person's own personal workspace, bot tex names their own Tex for the environment-* ops. move changes which system runs the bot (to: tex or runner) and nothing else on its card. work lists the threads of a bot that runs on Tex; work-act acts on one, by id and do. move and work-act need the owner's own connection, never a bot's.",
              },
              environment: { type: "string", description: "key with environment opens secure OpenRouter entry. secrets, secret-remove, secret-link and the environment-* ops: the environment's name. order: optional, to see the order on another environment." },
              account: { type: "string", description: "Optional account slot id (lowercase letters, digits, hyphens) for environment-login-start, environment-login-finish and environment-disconnect. Omit on login to append the next slot (account-1, account-2, ...); pass an existing id to replace or re-auth it. Omit on disconnect to disconnect all accounts for that harness." },
              to: { type: "string", enum: ["tex", "runner"], description: "move: the system that runs the bot from its next run." },
              id: { type: "string", description: "work-act: the thread's id from work, like t-3." },
              do: { type: "string", enum: ["stop", "restart", "answer", "approve"], description: "work-act: what to do to the thread. approve says finished work looks good; it merges and sends nothing." },
              text: { type: "string", description: "work-act: with answer, the person's answer to what the thread asked; with restart, optional, what to do differently." },
              host: { type: "string", description: "secret-remove: the host whose secret goes." },
              bot: { type: "string", description: "The bot's mail name, like workhorse." },
              name: { type: "string", description:"For create, a new direct-mail bot name. Supply its mail name in bot." },
              accountRef: { type: "string", description: "Antigravity account reference from status, required for restore-account or disconnect." },
              harness: { type: "string", enum: ["codex","claude-code","antigravity","openrouter"], description: "openrouter is only for environment-disconnect. Antigravity uses the signed-in Google account’s included quota. Start login, hand the owner the private approval link, then poll login-finish with loginId only. Never collect a Google code in chat. Use models to get exact IDs. For managed bots use codex with status, login-start (show the owner the OpenAI URL and device code privately), login-finish (loginId only after approval, retry while pending), models or disconnect. Test either harness with model, then switch with the returned testId and revision. A bot on shared logins only can do the same for claude-code, codex or antigravity; status.own tells whether its own sign-in is used instead." },
              model: { type: "string", description: "test: an eligible model from models or the previous Claude model from status." },
              testId: { type: "string", description: "switch: successful connection test, valid for five minutes." },
              recipient: { type: "string", description: "environment-openrouter-share: workspace member handle without @." },
              allow: { type: "boolean", description: "environment-openrouter-share: true permits this member's shared-environment OpenRouter spending. false revokes." },
              keepInstructions: { type: "boolean", enum: [true], description: "Owner only. On logins-approve for one paid bot on your dedicated server, retain approval across instruction-only saves by your own bots and connected AI clients. Other editors, settings or environment changes require approval again." },
              all: { type: "boolean", enum: [true], description: "Owner only. logins-approve: all own bots on this server and environment. logins-withdraw with backAll: withdraw all your workspace approvals across environments. Omit for one bot." },
              version: { type: "string", description: "logins-approve uses the logins-status version." },
              revision: { type: "string", description: "switch or disconnect: revision from test or status. order-save: revision from order." },
              backups: { type: "array", items: { type: "string", enum: ["claude", "codex", "google"] }, description: "order-save: the backup providers in the order to try them, without the main one. An empty list means no backup." },
              loginId: { type: "string", description: "login-finish or environment-login-finish: the loginId its start answered." },
              code: { type: "string", description: "Claude login-finish or environment-login-finish only (never collect a Google code in chat): the code Claude showed the person after they signed in." },
            },
            required: ["op", "bot"],
            additionalProperties: false,
          },
          create: { type: "boolean", description: "Make the area's about.md when it is not there yet." },
          attach: {
            type: ["string", "array"],
            items: { type: "string" },
            description: 'A project\'s folder, or a list, like "projects/website": writes area: <this area> in its front note. A project serves one area, so this moves one that serves another.',
          },
          detach: {
            type: ["string", "array"],
            items: { type: "string" },
            description: "A project's folder, or a list: removes its area line, only when it names this area or one inside it.",
          },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
  ];
}
