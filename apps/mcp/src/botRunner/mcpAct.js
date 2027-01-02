/**
 * `manage set_area { bot_run }`: the bot panel's Run and Spend through the MCP door (`projects/bot-runner`, SUPA-208;
 * agent-first, Dev 2026-12-11: "we really need to be ai native"). The same asks as the app's `/app/bots/run`, through
 * the same `runAct`, so the two cannot drift.
 *
 * - `{op: "status", bot}`: today's spend, limit raise, runs, and whether a key or Claude sign-in is saved.
 * - `{op: "wake", bot}`: dispatch for an owner or delegated admin. Restart stops first.
 * - logins-status returns the version for logins-approve. logins-withdraw affects one bot only.
 * - `{op: "openrouter-models", bot}`: the models an OpenRouter key can run a bot on, with prices, for its card's `model`.
 * - `{op: "raise", bot}`: today's limit goes up by one step, until midnight ET.
 * - `{op: "reset", bot}`: drops the bot's kept workspace (`~/work` and its session history); its next run starts fresh.
 * - `{op: "stop", bot}`: stops the run going now and destroys its container, so a wedged run ends now; queued mail
 *   starts the next run. The kept workspace stays.
 * - Codex: add harness codex on both login ops. The user enters the device code on OpenAI. Finish with loginId only.
 * - `{op: "login-start", bot}`: starts `claude setup-token`; answers the sign-in link to hand the person.
 * - `{op: "login-finish", bot, loginId, code}`: the code Claude showed the person; the token is sealed in the vault.
 * - `{op: "key", bot}`: answers a link to the bot's own page, where the person pastes the API key in its Keys row.
 *   A key is never taken here: it would pass through the model (Dev, 2026-12-11: "it should give you a link where
 *   you can paste the API key into"). A `secret` is refused, not ignored, so an agent learns not to ask for one.
 *
 * - `{op: "secrets", bot, environment}`: the environment's network secrets, hosts and headers only, never a value.
 * - `{op: "secret-remove", bot, environment, host}`: removes one.
 * - `{op: "secret-link", bot, environment}`: a link to the Bots page, which lists the person's environments, naming the
 *   environment (`?environment=<name>`), which the app opens on its Add secret form with Value focused. Like a key, a
 *   network secret never passes through an agent, and never rides in the link: only the environment's name does.
 *
 * - `{op: "environment-status" | "environment-login-start" | "environment-login-finish" | "environment-disconnect", bot,
 *   environment, harness?, account?}`: the environment's own Claude and ChatGPT sign-in pool (SUPA-300, `environmentSignInAct.js`).
 *   The answer is the provider's handoff (a link and loginId, or OpenAI's device code) and status only; a token never.
 *
 * - `{op: "move", bot, to: "tex" | "runner"}`, `{op: "work", bot}` and `{op: "work-act", bot, id, do: "stop" | "restart" |
 *   "answer" | "approve", text?}`: which system runs the bot, and its work list on Tex (SUPA-367, `texSide.js`).
 *
 * The run settings (runs on, harness, model, billing, plan, daily limit) are lines on the bot's card, which `write`
 * already changes.
 */

import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import noteAppLink from "../../../../packages/shared/src/noteAppLink.cjs";
import { hasScope, SCOPE_READ } from "../session.js";
import { toolError, toolText } from "../tools/results.js";
import { askOfBody, BUSY, runAct, runnerOn } from "./appRoute.js";
import { BOTS_OFF } from "./botsOff.js";
import { runnerCard } from "./cards.js";

const { noteLinkUrl } = noteAppLink;
const { validName } = botEnvironment;

const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SHAPE =
  'bot_run takes { op: "status" | "live" | "models" | "test" | "openrouter-models" | "switch" | "disconnect" | "wake" | "restart" | "logins-status" | "logins-approve" | "logins-withdraw" | "raise" | "reset" | "stop" | "key" | "login-start" | "login-finish" | "secrets" | "secret-remove" | "secret-link" | "environment-status" | "environment-login-start" | "environment-login-finish" | "environment-disconnect" | "move" | "work" | "work-act", bot: "<bot mail name>" }, move takes to: "tex" or "runner"; work-act takes id (t-<number>, from work) and do: "stop", "restart", "answer" or "approve", answer with text, restart with optional text. Codex login-start and login-finish need harness codex, finish with loginId only. disconnect takes harness (codex or claude-code) and the revision that status with that harness gave. Claude takes loginId and code, environment for the secret and environment ops, host for secret-remove, harness (claude-code, codex or antigravity) for the environment sign-in ops, and optional account slot id (omit on login to append account-1, account-2, ...; pass to replace/re-auth or disconnect one slot). Status counts shared logins per provider and says canChange; models, test and switch work for a bot that only uses shared logins (no own sign-in for the chosen provider), testing on the login a run would use and saving the old main first in fallbacks.';
const ENVIRONMENT = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** The answer to `bot_run` for `session` (the routed caller's), on `store`. */
export async function toolBotRun(store, raw, session) {
  if (session === null || session === undefined) return toolError("bot_run can't be used on this connection.");
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return toolError(`invalid: ${SHAPE}`);
  if ("secret" in raw) {
    return toolError('refused: a key or secret never goes through an agent. Call bot_run { op: "key", bot } (a model key) or { op: "secret-link", bot, environment } (a network secret) for a link, and give the person that link to paste it in.');
  }
  if (raw.op === "key") return await keyLink(store, raw, session, { environment: raw.environment });
  if (raw.op === "secret-link") return await keyLink(store, raw, session, { environment: raw.environment });
  // A network secret is saved in the app alone; the door lists and removes them.
  if (raw.op === "device-check" || raw.op === "secret" || raw.op === "urgent") return toolError(`invalid: ${SHAPE}`);
  const ask = askOfBody(raw);
  if (ask === null) return toolError(`invalid: ${SHAPE}`);
  const [body, status] = await runAct(ask, store, session, store?.env ?? {});
  if (status !== 200) {
    if (body.error === "forbidden") return toolError("refused: this connection can't change how the bot runs");
    const retry = Number.isFinite(body.retryAt) ? ` Try again after ${new Date(body.retryAt).toISOString()}.` : "";
    return toolError(`refused: ${body.message ?? "not done"}${retry}`);
  }
  if (ask.op.startsWith("environment-")) return toolText(JSON.stringify(environmentAnswerOf(ask, body)));
  return toolText(JSON.stringify(["codex", "antigravity", "claude-code"].includes(ask.harness) || ["pause","resume","restore-account","switch"].includes(ask.op) ? body : answerOf(ask.op, body)));
}

/** What the agent is told beside each answer, so it does the next step with the person. */
function answerOf(op, body) {
  if (body.on === false) return { on: false, next: body.off === true ? BOTS_OFF : "The bot runner isn't on in this deployment." };
  if (op === "login-start") {
    return { ...body, next: "Give the person url. They sign in to Claude there and copy the code it shows; pass that code back with login-finish and this loginId." };
  }
  if (op === "reset") return { ...body, next: "The bot's next run starts fresh: its kept workspace is gone." };
  if (op === "stop") return { ...body, next: body.stopped ? "The run was stopped. Mail still queued starts the bot's next run; check with bot_run { op: \"live\", bot }." : "No run was going, so nothing was stopped." };
  if (op === "login-finish") return { ...body, next: "The Claude sign-in is saved for this bot. Nobody saw the token." };
  if (op === "move") {
    if (!body.changed) return { ...body, next: `It was already there: ${body.system === "tex" ? "Tex runs this bot" : "the bot runner runs this bot"}.` };
    if (body.system === "tex" && body.choice?.place === "computer") return { ...body, next: "Its card says Tex now. Tex runs its turns on its owner's computer." };
    // Tex runs no box as a bot's own engine (`cardOnTex`): such a card stays with the runner.
    if (body.system === "tex" && body.choice?.place !== "worker") return { ...body, next: "Its card says Tex now. Tex runs no bot in a cloud box, so the bot runner keeps running this one until its card says harness: pi, or runs_on: computer." };
    return { ...body, next: body.system === "tex" ? 'Its next run is on Tex. bot_run { op: "move", bot, to: "runner" } takes it back.' : "Its next run is on the bot runner, as before." };
  }
  if (op === "secrets") return { ...body, next: 'Values are never shown. To add one, call bot_run { op: "secret-link", bot, environment } and give the person the link.' };
  return body;
}

/** An environment sign-in's answer, with the next step for the agent to take with the person. */
function environmentAnswerOf(ask, body) {
  if (body.on === false) return answerOf(ask.op, body);
  if (ask.op === "environment-login-start") {
    return {
      ...body,
      next: ask.harness === "codex"
        ? `Show the person the OpenAI url and one-time code privately. After they approve, call environment-login-finish with this environment, harness codex${body.account ? `, account ${body.account}` : ""} and loginId only; repeat while pending. Never ask for a password or token.`
        : ask.harness === "antigravity"
          ? `Give the person Google's url privately. Never ask for a Google code in chat. Poll environment-login-finish with this environment, harness antigravity${body.account ? `, account ${body.account}` : ""} and loginId only (or pass the single-use code privately from Context).`
          : `Give the person url privately. They sign in to Claude there and copy the code it shows; pass it back with environment-login-finish, harness claude-code${body.account ? `, account ${body.account}` : ""} and this loginId.`,
    };
  }
  if (ask.op === "environment-login-finish" && body.state === "connected") {
    return { ...body, next: `Saved${body.account ? ` as ${body.account}` : ""} for the ${ask.environment} environment. Its bots with no ${ask.harness === "codex" ? "ChatGPT" : ask.harness === "antigravity" ? "Antigravity" : "Claude"} sign-in of their own share it. Nobody saw the credential.` };
  }
  if (ask.op === "environment-login-finish") return { ...body, next: "Wait for the person to approve, then repeat environment-login-finish with the same loginId." };
  return body;
}

/**
 * A link to the bot's page, for its model key; or with `environment`, to the Bots page, which opens that environment on
 * its Add secret form (`BotsPage.tsx` reads `?environment=`).
 */
async function keyLink(store, raw, session, { environment } = {}) {
  const allowed = environment === undefined ? ["op", "bot"] : ["op", "bot", "environment"];
  const extra = Object.keys(raw).filter((key) => !allowed.includes(key));
  if (extra.length > 0 || typeof raw.bot !== "string" || !BOT.test(raw.bot)) return toolError(`invalid: ${SHAPE}`);
  if (environment !== undefined && (typeof environment !== "string" || !ENVIRONMENT.test(environment) || !validName(environment))) return toolError(`invalid: ${SHAPE}`);
  const where = raw.op === "key" && environment !== undefined ? "enter the OpenRouter key under Accounts" : environment === undefined ? "paste the key in its Keys row" : `paste a network secret for the ${environment} environment in its Add secret form`;
  if (!hasScope(session, SCOPE_READ)) return toolError("refused: this connection can't change how the bot runs");
  if (!runnerOn(store?.env)) return toolText(JSON.stringify(answerOf("key", { on: false })));
  const card = await runnerCard(store, raw.bot).catch(() => undefined);
  if (card === undefined) return toolError(`refused: ${BUSY}`);
  if (card === null) return toolError(`refused: no bot card is ${raw.bot}. Add the bot first.`);
  if (!card.mine) return toolError("refused: only the bot's own person changes how it runs.");
  const origin = typeof store?.appOrigin === "string" ? store.appOrigin : null;
  const slug = typeof session.workspaceSlug === "string" ? session.workspaceSlug : "";
  // A key: the bot's own folder. A secret: the Bots page, where the person's environments are listed.
  const page = environment === undefined ? card.path.replace(/\/[^/]+$/, "") : typeof card.home === "string" && card.home !== "" ? card.home : card.path;
  if (origin === null || slug === "" || page === card.path) {
    return toolText(JSON.stringify({ next: environment === undefined ? `Tell the person to open ${card.name} on the Bots page in Context and ${where}.` : `Tell the person to open the ${environment} environment on the Bots page in Context and ${where}.` }));
  }
  if (environment !== undefined) {
    const link = `${noteLinkUrl(origin, slug, page)}?environment=${encodeURIComponent(environment)}`;
    if (raw.op === "key") return toolText(JSON.stringify({
      link: link + "&provider=openrouter",
      next: "Open the environment’s OpenRouter form. Enter the key there only, never in chat.",
    }));
    return toolText(JSON.stringify({ link, next: `Give the person link: it opens the ${environment} environment's Add secret form, where they paste the value. Never ask them to paste it to you.` }));
  }
  return toolText(JSON.stringify({ link: noteLinkUrl(origin, slug, page), next: `Give the person link: it opens ${card.name}'s page, where they ${where}. Never ask them to paste it to you.` }));
}
