/**
 * A BOT'S MESSAGE REACHES TEX (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`): the shapes Context and
 * Tex both read when a bot whose card says `system: tex` has something to do.
 *
 * 1. `TexRoutines.botRun(call)`, Context to Tex over the `TEXTING` binding:
 *
 *        { grantToken, grants: [sha256 of grantToken], expiresAt, bot,
 *          session: { workspaceId, actorUserId, actorClientId, grantId, scopes, who },
 *          message: { type, urgent, note?, area?, from?, thread?, topic?, form?, text?, plan?, others? } }
 *
 *    Tex queues the turn and answers in seconds `{ taken, keeps, why? }`. `keeps: true` hands Tex the grant: the turn
 *    runs on it, the bot answers with its own mail tools, and Tex ends it by its hash. Any other answer, or none, and
 *    Context ends it at once. `taken` without `keeps`: a turn already running reads the message. The token is never stored.
 *    At a day's limit: `{ taken: false, keeps: false, why: "daily_limit", limit: "daily_cap" | "bot_limit", until? }`,
 *    the person's own cap or the bot's. Context alone tells the person; Tex tells nobody.
 *    `others` names the messages that waited with this one, each `{ type, note?, area?, from?, thread?, topic?, form? }`
 *    with no words: the same turn answers them all, and any past the twentieth is in the bot's own mail.
 *    `TexRoutines.botStatus({ workspaceId, bot })` → `{ state: "idle" | "running" }`: whether a turn of this bot is
 *    going, queued, or lost and not yet reported. A message waits for others, and a timed wake starts one, only when idle.
 *
 * 2. `tex_bot_helper` on the door, called on the run's own live grant: `{ op: "started" | "settled", helper }` →
 *    `{ ok }`. Context keeps which run started which helper, by the hash of the grant the call came on.
 *
 * 3. `POST /tex-mcp/bot-wake` `{ workspaceId, botId, helper, run }`, on the binding with no bearer: a fresh grant for a
 *    bot whose helper finished after its grant ran out. `run` is the hash of the grant the helper was started on.
 *    `{ grant: { accessToken, expiresAt, grant, workspaceId, bot, session } }`, or `{ grant: null }` for every refusal.
 *    One helper gives one grant: a second ask for it is refused, unless the woken run says it started the helper again.
 *
 * 4. `POST /tex-mcp/bot-lost` `{ workspaceId, botId, lost: [{ run, acted, limit?, until? }] }`, on the binding with no
 *    bearer: turns Tex took and did not finish, because its object restarted, a day's limit was reached or no model
 *    answered. `run` is the hash of the grant Context minted for that message. `limit`, and `until` when it is known,
 *    are there only when a limit stopped the turn. `acted: false`: Context delivers the message again on a fresh grant,
 *    once. `acted: true`: a tool that can change something was asked, so nothing is repeated and a person sees it.
 *    Any 2xx is received; anything else may be sent again.
 *
 * 5. `TexRoutines.botTurnWork({ workspaceId, bot, turnId, name, args })`, Context to Tex over the `TEXTING` binding →
 *    `{ ok, text }`: a thread tool asked for by the bot's own turn on its owner's computer. Tex started that turn on
 *    `/agent/machine/assign` with `kind: "turn"`, `turnId` and `workTools: [{ name, description, inputSchema }]`, and
 *    Context shows those tools to that run's grant alone. Tex takes a call only for the turn it is running now. No
 *    answer means it may have been done.
 *
 * 6. `person: true` on `/agent/machine/assign`, for a bot's turn or helper: it answers a person. Context runs it on the
 *    card's `model_people:` where there is one. Left out, or read by a Context from before it, nothing changes.
 *
 * 7. `projects: [...]` on `/agent/machine/assign`, for a bot's helper: up to five projects the work is for, each a project
 *    folder's name or its id (`SUPA-12`). Context counts what the run uses on them. One it can't read is left out and
 *    never refuses the start. Left out, or read by a Context from before it, the run is counted under no project.
 *
 * Pure, with no imports. It holds no wording and no secret.
 */
"use strict";

const BOT_WAKE_PATH = "/tex-mcp/bot-wake";
const BOT_LOST_PATH = "/tex-mcp/bot-lost";
/** The most turns one report names; Tex sends the rest in another. */
const MAX_LOST = 20;
const BOT_HELPER_ACTION = "tex_bot_helper";
/** How long Context remembers which run started a helper nobody settled. */
const BOT_HELPER_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Tex's reasons that mean "not mine": the message goes the way it went before. */
const TODAYS_PATH = Object.freeze(["off", "runner"]);

/** Whose day's limit stopped a turn: the person's own cap, or the one on the bot's card. */
const BOT_LIMITS = Object.freeze(["daily_cap", "bot_limit"]);

const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const BOT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const HELPER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const RUN = /^[0-9a-f]{64}$/;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const only = (value, keys) => isObject(value) && Object.keys(value).every((key) => keys.includes(key));
const matches = (value, pattern) => typeof value === "string" && pattern.test(value);

const isTime = (value) => Number.isSafeInteger(value) && value > 0;

/** Tex's answer to `botRun`, read strictly: Tex owns the grant only when it said both words. */
function readBotRunAnswer(value) {
  const taken = isObject(value) && value.taken === true;
  const why = isObject(value) && typeof value.why === "string" && /^[a-z_]{1,32}$/.test(value.why) ? value.why : null;
  const answer = { taken, keeps: taken && value.keeps === true, why };
  if (why !== "daily_limit" || taken) return answer;
  // Which limit it was, and when the message may be told again, in milliseconds.
  return { ...answer, ...(BOT_LIMITS.includes(value.limit) ? { limit: value.limit } : {}), ...(isTime(value.until) ? { until: value.until } : {}) };
}

/** Tex's answer to `botStatus`: `"idle"`, `"running"`, or null for anything else. */
function readBotStatus(value) {
  return isObject(value) && ["idle", "running"].includes(value.state) ? value.state : null;
}

/** `tex_bot_helper`'s arguments, or null. */
function readHelperCall(value) {
  if (!only(value, ["op", "helper"]) || !["started", "settled"].includes(value.op) || !matches(value.helper, HELPER_ID)) return null;
  return { op: value.op, helper: value.helper };
}

/** A wake's body, or null: every part is needed, and nothing else is taken. */
function readWakeCall(value) {
  if (!only(value, ["workspaceId", "botId", "helper", "run"])) return null;
  const { workspaceId, botId, helper, run } = value;
  if (!matches(workspaceId, WORKSPACE_ID) || !matches(botId, BOT_ID) || !matches(helper, HELPER_ID) || !matches(run, RUN)) return null;
  return { workspaceId, botId, helper, run };
}

/** One lost turn: `until` is taken only beside the limit it belongs to. */
function readLost(value) {
  if (!only(value, ["run", "acted", "limit", "until"]) || !matches(value.run, RUN) || typeof value.acted !== "boolean") return null;
  const { run, acted, limit, until } = value;
  if (limit === undefined) return until === undefined ? { run, acted } : null;
  if (!BOT_LIMITS.includes(limit) || (until !== undefined && !isTime(until))) return null;
  return { run, acted, limit, ...(until === undefined ? {} : { until }) };
}

/** A lost turns report, or null for one with any part that can't be read. */
function readLostCall(value) {
  if (!only(value, ["workspaceId", "botId", "lost"]) || !matches(value.workspaceId, WORKSPACE_ID) || !matches(value.botId, BOT_ID)) return null;
  if (!Array.isArray(value.lost) || value.lost.length === 0 || value.lost.length > MAX_LOST) return null;
  const lost = value.lost.map(readLost);
  return lost.includes(null) ? null : { workspaceId: value.workspaceId, botId: value.botId, lost };
}

module.exports = { BOT_WAKE_PATH, BOT_LOST_PATH, MAX_LOST, BOT_HELPER_ACTION, BOT_HELPER_TTL_MS, BOT_LIMITS, TODAYS_PATH, readBotRunAnswer, readBotStatus, readHelperCall, readWakeCall, readLostCall };
