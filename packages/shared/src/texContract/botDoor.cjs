/**
 * A BOT'S SETTINGS, RUN GRANTS AND WORK LIST, BETWEEN CONTEXT AND TEX (SUPA-367,
 * `docs/decisions/app-and-console/bot-door.md`).
 *
 * TEX ASKS CONTEXT, with the action `BOT_ACTION` over the `TexMcp` binding (`apps/mcp/src/tools/texBot.js`), on the
 * person's own texting grant or that bot's own run grant. `context` names another workspace the person reaches, and
 * only their own texting grant may pass it:
 *
 *   { op: "settings", bot, context? } → { bot, botId, name, owner, path, system, choice, onlyMine, problems,
 *                                         environment, paused }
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

module.exports = { BOT_ACTION, BOT_ACTION_OPS, MAX_ENDED_GRANTS, BOT_WORK_METHOD, BOT_WORK_OPS, BOT_WORK_WHYS, MAX_WORK_TEXT };
