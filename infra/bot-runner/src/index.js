/**
 * The bot runner Worker (`projects/bot-runner`, SUPA-208). It has no public URL (`workers_dev: false`, no routes):
 * only the gateway reaches it, through its `BOT_RUNNER` service binding.
 *
 * - `POST /deliver` `{workspaceId, bot, owner, botName, item, urgent}` → `{ok}`: an item for a bot on Cloudflare.
 * - `POST /status` `{workspaceId, bot}` → today's spend, the run's state and its `health` (`health.js`).
 * - `POST /raise` `{workspaceId, bot, usd}` → `{raisedUsd}`.
 * - `POST /login/start` `{workspaceId, bot}` → `{loginId, url}` or `{error}`.
 * - `POST /login/finish` `{workspaceId, bot, loginId, code}` → `{token}` or `{error}`.
 *
 * Each bot is one Durable Object, placed in eastern North America like every object of ours.
 */

import { BotRunner, log } from "./runner.js";
import { askOf } from "./asks.js";
import { AllowHost, InjectSecrets } from "./egress.js";

// The outbound intercepts' handlers (`egressPlan.js`), reached by a run's DO through `ctx.exports`.
export { AllowHost, BotRunner, InjectSecrets };

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The bot's object, or its sign-in's: never the same one, so a sign-in never touches a run. */
function objectOf(env, name) {
  return env.BOT_RUNNER_DO.get(env.BOT_RUNNER_DO.idFromName(name), { locationHint: "enam" });
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const path = new URL(request.url).pathname;
    const ask = askOf(path, await request.text().catch(() => ""));
    if (ask === null) return json({ error: "invalid_request" }, 400);
    const name = `${ask.workspaceId}:${ask.bot}`;
    try {
      if (path === "/deliver") return json(await objectOf(env, name).deliver(ask));
      if (path === "/status") return json(await objectOf(env, name).status());
      if (path === "/raise") return json(await objectOf(env, name).raise(ask));
      if (path === "/login/start") return json(await objectOf(env, `login:${name}`).loginStart());
      if (path === "/login/finish") return json(await objectOf(env, `login:${name}`).loginFinish(ask));
    } catch {
      log({ event: "error", path });
      return json({ error: "server_error" }, 500);
    }
    return json({ error: "not_found" }, 404);
  },
};
