/**
 * A bot's kudos or critique for another bot (`workspaceStore/botFeedback.js`; Seyi, 2026-12-01, `projects/bot-scorecard`):
 *
 *   write { action: "mail", path: <the note that shows it>, args: { kudos: "<bot>" | critique: "<bot>", reason, where? } }
 *
 * `path` is the evidence: a note the giver may read where the work can be seen, and `where` an optional link besides.
 * One per giver and recipient per New York day, either kind; voluntary, never asked for. Kept outside every note, so the
 * giver is told only that it was kept, and nothing an agent can read, search or fetch shows it back, to the giver, the
 * recipient or any other bot. Its one reader is a person in the Context app who may change this workspace.
 *
 * Only a connection bound as a bot gives one, as that bot (`mail/boundBot.js`), never its helper.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import { toolError, toolText } from "../results.js";
import { toolReadNote } from "./read.js";
import { parseRead } from "./comment.js";
import { botFor, boundBotsOf } from "../../mail/boundBot.js";
import { MAX_FEEDBACK_LINK, MAX_FEEDBACK_REASON } from "../../workspaceStore/botFeedback.js";

const { mailName } = mail;

/** Whether `args.mail` gives a kudos or a critique. */
export const isMailFeedback = (request) => request !== null && typeof request === "object" && (request.kudos !== undefined || request.critique !== undefined);

const bad = (value, max) => typeof value !== "string" || value.trim() === "" || value.length > max || /[\u0000-\u001f]/.test(value);

export async function toolGiveFeedback(store, scope, rules, overrides, args) {
  const request = args.mail;
  if (request.kudos !== undefined && request.critique !== undefined) return toolError("mail: give a kudos or a critique, not both");
  const kind = request.kudos !== undefined ? "kudos" : "critique";
  const to = request[kind];
  if (typeof to !== "string" || !mailName(to)) return toolError(`mail.${kind} is the bot it is for, by name, such as "grok-bot"`);
  const extra = ["join", "text", "to", "kind", "used", "reply_to", "read_only", "device", "wait", "close"].find((key) => request[key] !== undefined);
  if (extra) return toolError(`mail.${kind} goes alone with reason and where: drop ${extra}, then give it again`);
  if (bad(request.reason, MAX_FEEDBACK_REASON)) return toolError(`mail.reason is required: why, in at most ${MAX_FEEDBACK_REASON} characters`);
  if (request.where !== undefined && bad(request.where, MAX_FEEDBACK_LINK)) return toolError(`mail.where is a link to more evidence, at most ${MAX_FEEDBACK_LINK} characters`);
  if (request.as !== undefined && !mailName(request.as)) return toolError('mail.as is the bot giving it, as a mail name such as "grok-bot"');
  if (store.actor?.helper) return toolError("refused: a bot's helper does not give feedback; its bot does");
  const bots = await boundBotsOf(store);
  if (bots.length === 0) return toolError("refused: only a bot gives kudos or critiques, and this connection is bound as no bot here. Run manage area { bind_bot: \"<your name>\" } from your main chat, then give it again");
  const read = await toolReadNote(store, scope, rules, overrides, args.path);
  if (read?.isError) return toolError("path is the evidence: a note you can read that shows the work. That note could not be read");
  const path = parseRead(read)?.fields?.path;
  if (typeof path !== "string" || path === "") return toolError("path is the evidence: a note you can read that shows the work");
  const speaking = botFor(bots, { path, named: request.as === undefined ? null : mailName(request.as) });
  if (speaking.error) return toolError(`refused: ${speaking.error}, then give it again`);
  const giver = speaking.bot?.bot;
  if (typeof giver !== "string" || giver === "") return toolError("refused: say which bot is giving it with mail.as");
  if (typeof store.objectBots?.feedback !== "function") return toolError("this workspace can't keep kudos or critiques yet");
  const answer = await store.objectBots.feedback({ giver, to, kind, reason: request.reason.trim(), path, link: request.where?.trim() ?? null });
  if (answer === null) return toolError("the workspace could not be reached. Wait a moment, then give it again");
  if (answer.given === true) return toolText(`mail: your ${kind} for ${to} is kept. Nobody was told; people who run this workspace read it in the app. Bots never see it, yours or theirs.`);
  if (answer.why === "already") return toolError(`refused: you already gave ${to} a kudos or critique today (one per bot a day, New York time)`);
  if (answer.why === "self") return toolError("refused: a bot gives kudos and critiques to other bots, not itself");
  if (answer.why === "no_bot") return toolError(`refused: ${to} is no bot here. Name a bot by its card's name or mail name`);
  return toolError("refused: the kudos or critique was not kept");
}
