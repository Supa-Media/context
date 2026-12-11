/**
 * The gateway's side of a bot runner run (`projects/bot-runner`, SUPA-208), for the runner Worker alone: a named
 * entrypoint (`BotRunnerGate` in `index.js`) with no public URL, reached only through the runner's service binding.
 *
 * - `POST /runner/start` `{workspaceId, bot, owner, botName, spentUsd, raisedUsd, pausedMailed}` → `{run}` or `{skip}`.
 *   The control plane mints a short-lived grant for the bot's person, bound to this one bot (`/gateway/bots/run-grant`,
 *   60 minutes, like a Tex job's). The gateway then reads, as that person: the bot's card (it
 *   must be theirs and say `runs_on: cloudflare` with a harness v1 can start), today's spend against its daily limit,
 *   and its credential, opened from the vault here and handed to this run alone. Nothing is kept: no credential is in
 *   the runner's Durable Object, and the grant ends with the run. A bot at its limit is paused, and its person is
 *   mailed once a day, by the bot, in its own mail.
 * - `POST /runner/end` `{workspaceId, bot, owner}` → `{ok}`: the run's grant expires now.
 *
 * The runner is trusted with ids it was handed by a workspace object (`deliver.js`); every one is checked again here
 * against what the grant can see, so a wrong owner or bot name starts nothing.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { createControlPlane } from "../controlPlane.js";
import { actorFor } from "../context/identity.js";
import { json } from "../http/responses.js";
import { attachLinkCalls } from "../http/routing.js";
import { bindBot } from "../mail/boundBot.js";
import { resolveSession, storeForSession } from "../session.js";
import { callToolForSession } from "../tools/session.js";
import { runnerCard } from "./cards.js";
import { harnessEnv, openCredential } from "./credential.js";

const { money, runSettings, runsOnCloudflare } = botRunner;

export const RUNNER_START_PATH = "/runner/start";
export const RUNNER_END_PATH = "/runner/end";

const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HANDLE = /^@?[a-z0-9][a-z0-9-]{0,39}$/i;
const MAX_BODY_BYTES = 2048;

async function bodyOf(request) {
  const text = await request.text();
  if (text.length === 0 || text.length > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(text);
    if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
    if (typeof body.workspaceId !== "string" || body.workspaceId === "" || body.workspaceId.length > 64) return null;
    if (typeof body.bot !== "string" || !BOT.test(body.bot) || typeof body.owner !== "string" || !HANDLE.test(body.owner)) return null;
    return body;
  } catch {
    return null;
  }
}

const skip = (reason, extra = {}) => json({ skip: reason, ...extra });

/** Serves the runner's two calls. `controlPlane` is injectable for the tests. */
export async function serveRunnerGate(request, env, { controlPlane = createControlPlane(env), openStore = storeForSession, resolve = resolveSession, callTool = callToolForSession, findCard = runnerCard, openKey = openCredential, bind = bindBot, attach = attachLinkCalls } = {}) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const path = new URL(request.url).pathname;
  const body = await bodyOf(request);
  if (body === null) return json({ error: "invalid_request" }, 400);
  const owner = body.owner.replace(/^@/, "").toLowerCase();
  const where = { owner: `@${owner}`, bot: body.bot };
  if (path === RUNNER_END_PATH) {
    await controlPlane.botRunEnd(body.workspaceId, where).catch(() => null);
    log({ event: "end", workspaceId: body.workspaceId, bot: body.bot });
    return json({ ok: true });
  }
  if (path !== RUNNER_START_PATH) return json({ error: "not_found" }, 404);
  if (env?.CONTEXT_BOT_RUNNER !== "on") return skip("off");

  const botName = typeof body.botName === "string" && body.botName.trim() !== "" ? body.botName.trim().slice(0, 64) : body.bot;
  const minted = await controlPlane.botRunGrant(body.workspaceId, { ...where, botName }).catch(() => null);
  const grant = minted?.grant ?? null;
  if (grant === null || typeof grant.accessToken !== "string") return skip("no grant");
  const end = (reason, extra) => {
    void controlPlane.botRunEnd(body.workspaceId, where).catch(() => null);
    log({ event: "skip", reason, workspaceId: body.workspaceId, bot: body.bot });
    return skip(reason, extra);
  };

  let session;
  let store;
  try {
    session = await resolve(grant.accessToken, null, controlPlane);
    if (session.workspaceId !== body.workspaceId) return end("wrong workspace");
    store = await openStore(session, env, controlPlane);
    // The tree's facts and listing, as a tool call's store has them (`http/requestStore.js`): without them no card's
    // front matter can be read, and every bot reads as no one's.
    attach(store, session, controlPlane, env);
    store.actor = actorFor(session);
    // The control plane minted this grant for `owner` and no one else, so that handle is the session's person. A session
    // the person object resolves carries no personal workspace to read the name from, and without it no card is theirs.
    if (store.actor.name === null) store.actor.name = `@${owner}`;
  } catch {
    return end("no session");
  }

  let card = null;
  let threw = false;
  const trace = {};
  try {
    card = await findCard(store, body.bot, trace);
  } catch {
    threw = true;
  }
  if (card === null || !card.mine || card.owner.replace(/^@/, "") !== owner) {
    // Which check failed, never a path or a name: no card, a card read as another person's, or one naming another owner.
    log({ event: "not_their_bot", workspaceId: body.workspaceId, bot: body.bot, why: threw ? "threw" : card === null ? "no_card" : !card.mine ? "not_mine" : "owner", ...counts(trace) });
    return end("not their bot");
  }
  if (!runsOnCloudflare(card.props)) return end("self-hosted");
  const settings = runSettings(card.props);
  const spent = Number.isFinite(body.spentUsd) ? body.spentUsd : 0;
  const raised = Number.isFinite(body.raisedUsd) ? body.raisedUsd : 0;
  const limitUsd = settings.dailyLimit + raised;
  if (spent >= limitUsd) {
    if (body.pausedMailed !== true) await mailPause(store, session, card, { bot: body.bot, spent, limitUsd, owner }, { callTool, bind }).catch(() => null);
    return end("limit", { paused: true, limitUsd, mailed: true });
  }

  const credential = await openKey(store, body.bot);
  if (credential === null || credential.billing !== settings.billing) return end("no key", { limitUsd });
  // What this run writes is signed as the bot, not as its person's app.
  const bound = await bind(store, { bot: body.bot, name: card.name }).catch(() => ({ error: "unbound" }));
  if (bound.ok !== true) return end("not bound", { limitUsd });

  log({ event: "start", workspaceId: body.workspaceId, bot: body.bot, model: settings.model, billing: settings.billing });
  return json({
    run: {
      model: settings.model,
      limitUsd,
      cardPath: card.path,
      botName: card.name,
      mcpUrl: `${String(env?.PUBLIC_ORIGIN ?? "https://mcp.context.lc").replace(/\/+$/, "")}/mcp`,
      env: { ...harnessEnv(credential, settings.model), CONTEXT_TOKEN: grant.accessToken },
    },
  });
}

/** The bot tells its person, in their own mail with it, that it stopped at its limit. Once a day; best effort. */
async function mailPause(store, session, card, { bot, spent, limitUsd, owner }, { callTool, bind }) {
  const folder = card.path.endsWith("/about.md") ? card.path.slice(0, -"/about.md".length) : null;
  if (folder === null) return;
  await bind(store, { bot, name: card.name }).catch(() => null);
  const text = `I've paused: I spent ${money(spent)} of my ${money(limitUsd)} limit today. Open my panel on the Bots page and press Raise for today to let me go on, or I start again after midnight ET.`;
  await callTool({ name: "write", arguments: { action: "mail", path: `${folder}/mail/${owner}.md`, args: { text, topic: "Paused at my daily limit" } } }, store, session);
}

/** Ids and reasons only: never a token, a key or a card's text. */
/** The card lookup's counts and yes/no answers only (`cards.js` `runnerCard`), for the log. */
function counts(trace) {
  const out = {};
  for (const key of ["speakers", "listed", "paths", "facts", "cards"]) if (typeof trace[key] === "number" || typeof trace[key] === "boolean") out[key] = trace[key];
  return out;
}

function log(fields) {
  try {
    console.log(JSON.stringify({ event: "bot_runner_gate", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}
