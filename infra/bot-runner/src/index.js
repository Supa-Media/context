/**
 * The bot runner Worker (`projects/bot-runner`, SUPA-208). It has no public URL (`workers_dev: false`, no routes):
 * only the gateway reaches it, through its `BOT_RUNNER` service binding.
 *
 * - `POST /deliver` `{workspaceId, bot, owner, botName, item, urgent}` → `{ok}`: an item for a bot on Cloudflare.
 * - `POST /status` `{workspaceId, bot}` → today's spend, the run's state and its `health` (`health.js`).
 * - `POST /signed-in` `{workspaceId, bot}` → `{ok}`: its person saved a new sign-in, so an old "no sign-in" is dropped.
 * - `POST /live` `{workspaceId, bot}` → bounded live mid-run logs, recent events, helper stats and processes (`live.js`).
 * - `POST /reset` `{workspaceId, bot}` → `{ok, dropped}`: the bot's kept workspace is dropped; its next run starts fresh.
 * - `POST /stop` `{workspaceId, bot}` → `{ok, stopped, state}`: the run going now is stopped; its container is destroyed.
 * - `POST /raise` `{workspaceId, bot, usd}` → `{raisedUsd}`.
 * - `POST /login/start` `{workspaceId, bot}` → `{loginId, url}` or `{error}`.
 * - `POST /login/finish` `{workspaceId, bot, loginId, code}` → `{token}` or `{error}`.
 * - `POST /tex/assign | /tex/status | /tex/deliver | /tex/cancel`: a helper of a bot that runs on Tex, in that bot's box
 *   (`texHelpers.js`). The gateway names the workspace and bot from the caller's own grant.
 *
 * - a daily cron: the sweep (sweep.js, SUPA-207), behind CONTEXT_CLAUDE_PUSH_WAKE (off by default).
 *
 * Each bot is one Durable Object, placed in eastern North America like every object of ours.
 */

import { BotRunner, log } from "./runner.js";
import { qaGithubCall } from "./qaDriver.js";
import { sendCodex, transportFetch } from "./codexTransport.js";
import { askOf } from "./asks.js";
// A bot's object and its sign-in's are never the same one, so a sign-in never touches a run.
import { objectOf } from "./objectPlace.js";
import { AllowHost, InjectSecrets } from "./egress.js";
import { SWEEP_REGISTRY, dueBots, markSwept, rememberBot, runSweep, sweepOn } from "./sweep.js";

/**
 * The runner on the `durable_object` scheduling policy, which container snapshots (the kept workspace) need. A policy
 * can't change on an existing container application, so it is a new class with a container application of its own;
 * `BotRunner` and its application stay only so a rollback is a config change (`wrangler.jsonc`).
 */
export class BotRunnerKept extends BotRunner {
  // Only the private binding addresses dedicated transport objects via fetch.
  fetch(request) {
    return transportFetch(this.ctx, request);
  }

  // The daily sweep's registry (SUPA-207, sweep.js): called only on the object named SWEEP_REGISTRY.
  sweepRemember(entry) {
    return rememberBot(this.ctx.storage, entry, Date.now());
  }

  sweepDue(now) {
    return dueBots(this.ctx.storage, now);
  }

  sweepMark(key, now) {
    return markSwept(this.ctx.storage, key, now);
  }
}

// The outbound intercepts' handlers (`egressPlan.js`), reached by a run's DO through `ctx.exports`.
export { AllowHost, BotRunner, InjectSecrets };

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // SUPA-432 route 2: the preview-only QA driver exists only when the generated preview config sets QA_DRIVER=1.
    if (url.pathname === "/__qa/githubCall") {
      if (env.QA_DRIVER !== "1") return json({ error: "not_found" }, 404);
      return qaGithubCall(request, env);
    }
    // The gateway's own calls to ChatGPT, already signed in: `sendCodex` holds them to the paths Codex needs.
    if (url.hostname === "chatgpt.com") return sendCodex(env, request, { trusted: true });
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const path = new URL(request.url).pathname;
    const ask = askOf(path, await request.text().catch(() => ""));
    if (ask === null) return json({ error: "invalid_request" }, 400);
    const name = `${ask.workspaceId}:${ask.bot}`;
    try {
      if (path === "/antigravity") {
        const suffix = ask.op.startsWith("login-") ? ask.loginId : crypto.randomUUID();
        return json(await objectOf(env, "agy:" + name + ":" + ask.owner + ":" + suffix).antigravity(ask));
      }
      if (path === "/probe") return json(await objectOf(env, "probe:" + crypto.randomUUID()).probe(ask));
      if (path.startsWith("/codex/")) {
        const login = objectOf(env, "codex:" + name + ":" + ask.owner);
        return json(path === "/codex/start" ? await login.deviceStart() : await login.deviceCheck(ask.loginId));
      }
      if (path === "/deliver") {
        const delivered = await objectOf(env, name).deliver(ask);
        // With the daily sweep on, the bot is remembered for it (no mail kept: ids, name, owner, batch window).
        if (sweepOn(env)) {
          const remembered = objectOf(env, SWEEP_REGISTRY).sweepRemember(ask).catch(() => log({ event: "sweep_remember_failed" }));
          if (typeof ctx?.waitUntil === "function") ctx.waitUntil(remembered);
          else await remembered;
        }
        return json(delivered);
      }
      if (path.startsWith("/tex/")) {
        const box = objectOf(env, `tex:${name}`);
        return json(await (path === "/tex/assign" ? box.assignHelper(ask) : path === "/tex/status" ? box.helperStatus(ask) : path === "/tex/deliver" ? box.messageHelper(ask) : box.cancelHelper(ask)));
      }
      if (path === "/next-run") return json(await objectOf(env,name).nextRun());
      if (path === "/signed-in") return json(await objectOf(env, name).signedIn());
      if (path === "/status") return json(await objectOf(env, name).status());
      if (path === "/live") return json(await objectOf(env, name).live());
      if (path === "/reset") return json(await objectOf(env, name).reset());
      if (path === "/stop") return json(await objectOf(env, name).stop());
      if (path === "/raise") return json(await objectOf(env, name).raise(ask));
      if (path === "/login/start") return json(await objectOf(env, `login:${name}`).loginStart());
      if (path === "/login/finish") return json(await objectOf(env, `login:${name}`).loginFinish(ask));
    } catch {
      log({ event: "error", path });
      return json({ error: "server_error" }, 500);
    }
    return json({ error: "not_found" }, 404);
  },

  /** The daily sweep (SUPA-207, sweep.js), behind CONTEXT_CLAUDE_PUSH_WAKE: off, it logs a skip and does nothing. */
  async scheduled(controller, env, ctx) {
    const registry = objectOf(env, SWEEP_REGISTRY);
    const swept = runSweep({
      env,
      now: controller?.scheduledTime ?? Date.now(),
      log,
      registry: { due: (now) => registry.sweepDue(now), mark: (key, now) => registry.sweepMark(key, now) },
      deliverTo: (who) => objectOf(env, who.workspaceId + ":" + who.bot),
    });
    if (typeof ctx?.waitUntil === "function") ctx.waitUntil(swept);
    else await swept;
  },
};
