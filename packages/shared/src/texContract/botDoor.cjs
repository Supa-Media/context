/**
 * A BOT'S SETTINGS, RUN GRANTS AND WORK LIST, BETWEEN CONTEXT AND TEX (SUPA-367,
 * `docs/decisions/app-and-console/bot-door.md`).
 *
 * TEX ASKS CONTEXT, with the action `BOT_ACTION` over the `TexMcp` binding (`apps/mcp/src/tools/texBot.js`), on the
 * person's own texting grant or that bot's own run grant. `context` names another workspace the person reaches, and
 * only their own texting grant may pass it:
 *
 *   { op: "settings", bot, context? } → { bot, botId, name, owner, path, system, choice, onlyMine, problems,
 *                                         environment, paused, model, helperLimit }; `model` is the
 *                                       Claude model it thinks with on our models, and `helperLimit` how many threads
 *                                       it may run at once, both from its card
 *   { op: "settings" }                → the person's own lines in tex/about.md, in the same shape: `bot`, `botId`,
 *                                       `system` and the rest a card alone has are null
 *   { op: "grant", bot, context? }    → { accessToken, expiresAt, grant, workspaceId }, for one more run
 *   { op: "runners", bot, context? }  → { runners }: the bot's environment and the computers its card lets it use, each
 *                                       with what it can do (`nodeRunner.cjs` `runnersOf` reads them)
 *   { op: "end", bot, grants, context? } → { ended: "ended" | "none" | "unknown" }; `grants` is always named
 *
 * CONTEXT ASKS TEX, with the RPC method `BOT_WORK_METHOD` on the `TEXTING` binding, for a bot whose card says
 * `system: tex`. Context checked who is asking first; no token crosses:
 *
 *   botWork({ op, workspaceId, botId, bot, owner, person, id?, text? }) → { ok: true, list } | { ok: false, why }
 *
 * `op` is one of `BOT_WORK_OPS`, `id` a thread of the list (`workList.cjs` `THREAD_ID`), `list` the list after it.
 *
 * CONTEXT TELLS TEX TO FORGET A BOT, with the RPC method `BOT_FORGET_METHOD` on the `TEXTING` binding, when its card or its
 * workspace is deleted for good. Asked again until Tex says it did, so it must be safe to repeat:
 *
 *   botForget({ workspaceId, botId }) → { ok: true }
 *   botForget({ person: { workspaceId } }) → { ok: true }, a person's own work list, when their workspace is deleted
 *
 * OVER THE LIMIT. A bot's turn on our models (`tex_model`, purpose `bot-run`) refused because a day's limit is reached
 * says so in one fixed shape, so its work can wait until then and the person be told once. `BOT_OVER_LIMIT` is its
 * person's own allowance, `BOT_OVER_OWN_LIMIT` the `daily_limit` on the bot's card:
 *
 *   op "start" → { allowed: false, reason, until }
 *   op "round" → isError, with structuredContent { refused: reason, until }
 *
 * `until` is when that limit lifts, in milliseconds: midnight UTC for the allowance, midnight Eastern for the card's. Any other refusal, and a meter
 * that could not be reached, carries neither, so it is never read as over the limit.
 *
 * Pure, with no imports.
 */
"use strict";

const BOT_ACTION = "tex_bot";
const BOT_ACTION_OPS = Object.freeze(["settings", "grant", "end", "runners"]);
/** The most grants one end names: a run's first and each its refreshes brought. */
const MAX_ENDED_GRANTS = 8;
const BOT_WORK_METHOD = "botWork";
/** answer carries `text`; restart may; approve is for a thread waiting on a look. */
const BOT_WORK_OPS = Object.freeze(["list", "stop", "restart", "answer", "approve"]);
const BOT_WORK_WHYS = Object.freeze(["no such thread", "not possible now", "busy"]);
const MAX_WORK_TEXT = 4000;
const BOT_FORGET_METHOD = "botForget";
const BOT_OVER_LIMIT = "daily_cap";
const BOT_OVER_OWN_LIMIT = "bot_limit";

module.exports = { BOT_ACTION, BOT_ACTION_OPS, MAX_ENDED_GRANTS, BOT_WORK_METHOD, BOT_WORK_OPS, BOT_WORK_WHYS, MAX_WORK_TEXT, BOT_FORGET_METHOD, BOT_OVER_LIMIT, BOT_OVER_OWN_LIMIT };
