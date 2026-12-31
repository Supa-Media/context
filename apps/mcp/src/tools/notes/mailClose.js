/**
 * Won't reply: a bot closes what waits for it in one mail note without answering there
 * (`projects/legible-messaging-state`, approved by Seyi 2026-12-01: "giving agents the ability to mark things as wont
 * reply for example, so it can leave their queue").
 *
 *   write { action: "mail", path, args: { close: true, where?, reason? } }
 *
 * The item leaves the bot's queue (`workspaceStore/botInbox.js` `close`), and the bots' event log keeps who closed it,
 * when, and `where` the answer went if it went somewhere else (a note path or a link), so a close is never silence.
 * Nothing is written to the note and nobody is woken: a close replaces the acknowledgement a bot would otherwise send.
 *
 * With every message one of four (`fourMessages.js`), an ask the bot owes there is answered "can't" with the reason
 * instead, in its own thread, so whoever asked hears it; the rest leaves its queue as before.
 *
 * Only a connection bound as a bot closes, and only that bot's own items (`mail/boundBot.js`), in a note it may read.
 *
 * A pinned lifecycle step (`CONTEXT_LIFECYCLE_PINNED = "on"`, `packages/projects/object/lifecycleAsks.js`) is never closed: the
 * close is refused, naming the step and what clears it. Only the sheet moving the step to done, or an approval in its
 * approved column, clears it.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import { conversationSides } from "../../../../../packages/shared/src/texShared/mailConversation.cjs";
import { fourMessagesOn, mineOf } from "./fourMessages.js";
import { toolError, toolText } from "../results.js";
import { withActivityHint } from "../../live/activityHint.js";
import { toolReadNote } from "./read.js";
import { parseRead } from "./comment.js";
import { botFor, boundBotsOf } from "../../mail/boundBot.js";
import { MAX_REASON, MAX_WHERE } from "../../workspaceStore/botEvents.js";

const { mailName } = mail;

/** Whether `args.mail` asks for a close. */
export const isMailClose = (request) => request !== null && typeof request === "object" && request.close !== undefined;

export async function toolCloseMail(store, scope, rules, overrides, args, { send = null } = {}) {
  const request = args.mail;
  if (request.close !== true) return toolError("mail.close is true, to close what waits for you here without replying");
  const extra = ["join", "text", "to", "kind", "used", "reply_to", "read_only", "device", "wait"].find((key) => request[key] !== undefined);
  if (extra) return toolError(`mail.close goes alone with where and reason: drop ${extra}, then close again`);
  if (request.where !== undefined && (typeof request.where !== "string" || request.where.trim() === "" || request.where.length > MAX_WHERE || /[\u0000-\u001f]/.test(request.where))) {
    return toolError(`mail.where is where the answer went: a note path or a link, at most ${MAX_WHERE} characters`);
  }
  if (request.reason !== undefined && (typeof request.reason !== "string" || request.reason.trim() === "" || request.reason.length > MAX_REASON || /[\u0000-\u001f]/.test(request.reason))) {
    return toolError(`mail.reason is a short phrase, at most ${MAX_REASON} characters, such as "no reply needed"`);
  }
  if (request.as !== undefined && !mailName(request.as)) return toolError('mail.as is the bot closing, as a mail name such as "grok-bot"');
  if (store.actor?.helper) return toolError("refused: a bot's helper does not close its bot's mail; its bot closes it");
  const bots = await boundBotsOf(store);
  if (bots.length === 0) return toolError("refused: only a bot closes its own mail, and this connection is bound as no bot here. Run manage area { bind_bot: \"<your name>\" } from your main chat, then close again");
  const read = await toolReadNote(store, scope, rules, overrides, args.path);
  if (read?.isError) return read;
  const parsed = parseRead(read);
  const path = parsed?.fields?.path;
  if (typeof path !== "string" || path === "") return toolError("this note cannot carry mail: close mail in a mail note");
  const speaking = botFor(bots, { path, named: request.as === undefined ? null : mailName(request.as) });
  if (speaking.error) return toolError(`refused: ${speaking.error}, then close again`);
  const bot = speaking.bot?.bot;
  if (typeof bot !== "string" || bot === "") return toolError("refused: say which bot is closing with mail.as");
  const answered = send === null || !fourMessagesOn(store.env) ? 0 : await answerOwed(store, { path, text: parsed.body, bot, request, send });
  if (answered?.isError) return answered;
  if (typeof store.objectBots?.close !== "function") return toolError("this workspace can't close mail yet: answer in the note instead");
  const answer = await store.objectBots.close(bot, path, { where: request.where?.trim() ?? null, reason: request.reason?.trim() ?? null });
  if (answer === null) return toolError("the workspace could not be reached. Wait a moment, then close again");
  const pinned = Array.isArray(answer.pinned) ? answer.pinned : [];
  if (answer.closed === 0 && pinned.length > 0) return toolError(`refused: ${pinnedWords(pinned, path)}`);
  const kept = pinned.length > 0 ? ` ${pinnedWords(pinned, path)}` : "";
  if (answered > 0) return withActivityHint(toolText(`mail: answered ${answered === 1 ? "1 ask" : `${answered} asks`} in ${path} with "can't" for ${bot}, and whoever asked is told.${kept}`), { as: bot });
  if (answer.closed === 0) return withActivityHint(toolText(`mail: nothing waits for ${bot} in ${path}, so there was nothing to close`), { as: bot });
  const where = request.where === undefined ? "" : `; the answer went to ${request.where.trim()}`;
  // Signed as the bot that closed, so the agents-active row is that bot (`live/activityBot.js` `as`).
  return withActivityHint(toolText(`mail: closed ${answer.closed === 1 ? "1 item" : `${answer.closed} items`} for ${bot} in ${path} without replying${where}. Nobody was told, and nothing was written to the note.${kept}`), { as: bot });
}

/** Each ask `bot` owes in this note answered "can't", one line each: how many, or the refusal that stopped it. */
async function answerOwed(store, { path, text, bot, request, send }) {
  const { events } = mail.parseMail(text);
  const mine = await mineOf(store, { from: bot, names: [], bot, sides: conversationSides(events, path), asSeat: null });
  let count = 0;
  for (const thread of mailThreads.threadsOf(events, Date.now(), path)) {
    if (thread.state !== "waiting" || thread.answer !== null || !(await mine(thread.waitingOn))) continue;
    const sent = await send({ path, mail: { close: thread.id, ...(request.reason === undefined ? {} : { reason: request.reason }), ...(request.where === undefined ? {} : { where: request.where }), as: bot, used: 0 } });
    if (sent?.isError) return sent;
    count += 1;
  }
  return count;
}

/** What a close leaves pinned: each step named, and the one thing that clears it. */
export function pinnedWords(pinned, path) {
  const steps = pinned.slice(0, 5).map((each) => `"${each.stepName}" (${each.step}) of ${each.project}`);
  const more = pinned.length > 5 ? ` and ${pinned.length - 5} more` : "";
  const approve = pinned.every((each) => Array.isArray(each.roles) && !each.roles.includes("owner"));
  const clears = approve ? "an approval in its approved column of" : "the step moving to done (by, at, link), or an approval in its approved column, in";
  return `lifecycle step${pinned.length === 1 ? "" : "s"} ${steps.join(", ")}${more} ${pinned.length === 1 ? "is" : "are"} pinned and can't be closed or dismissed. Only ${clears} ${path} clears ${pinned.length === 1 ? "it" : "them"}.`;
}
