/**
 * A bot that can't take what another bot asked says so with `decline: true` (SUPA-473, Seyi, 2026-12-27: "why didn't
 * Urkel go back to scope things out"). Urkel asked Workhorse for a fix, Workhorse answered "I can't take this, send it
 * to Steve Jobs" as a plain line, and that line was the ask's receipt: the ask closed, nothing was owed by anybody,
 * and the work was lost.
 *
 * A decline still answers the ask it is in. It is written as an ask back to whoever sent that one, so the work is
 * theirs again until they send it on or drop it, by the rules every ask already has: it waits in their queue, it is
 * due when any bot's answer is, and it is late when they leave it.
 *
 * A plain line that reads as a refusal is sent back once, naming both ways to say it (`decline: true` or `false`),
 * since nothing else tells the asker's list that the work came back.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import mailConversation from "../../../../../packages/shared/src/texShared/mailConversation.cjs";
import { deliveredKind } from "../../mail/kinds.js";

const { SILENT_KINDS } = mail;
const { conversationSides } = mailConversation;

/** Only words that turn the work itself away: "I can't approve this yet" is an answer to a review, not one of these. */
const REFUSES = /\b(?:I|we)(?: can(?:no|['’])t| can not| won['’]t| will not|['’](?:m| am) not able to|(?: am| are|['’]re) (?:not able|unable) to|['’]m unable to) (?:take|pick up|accept|own) (?:this|that|it|the|on)\b/i;

/**
 * The ask `from` still owes an answer in the thread `replyTo` names (its id or a line's time): the newest one another
 * name sent it, or null once it wrote there after it.
 */
export function owedAskIn(events, { path, from, replyTo }) {
  const lines = events.filter((event) => event.kind === "mail" && !SILENT_KINDS.includes(event.mailKind));
  const thread = events.find((event) => event.kind === "mail" && (event.thread === replyTo || event.at === replyTo))?.thread;
  if (thread === undefined) return null;
  const sides = conversationSides(events, path);
  const mine = (name) => name === from || (sides !== null && sides.same(name, from));
  const inThread = lines.filter((event) => event.thread === thread);
  const last = inThread.findLastIndex((event) => event.from === from);
  return inThread.slice(last + 1).findLast((event) => deliveredKind(event.mailKind) === "ask" && event.from !== from && (mine(event.to) || (event.also ?? []).some(mine))) ?? null;
}

/**
 * What `decline` makes of one line: `{}` for a line it leaves alone, `{ to }` for a decline and who it goes back to,
 * or `{ error }`. A person who asked reads the reply itself, so a decline to a person stays a plain one.
 */
export function declineOf(events, request, { path, from, bot, mailKind }) {
  const { decline, reply_to: replyTo } = request;
  if (decline !== undefined && typeof decline !== "boolean") return { error: "mail.decline is true or false" };
  if (decline === false || (decline === undefined && (!bot || mailKind !== "note" || !REFUSES.test(request.text)))) return {};
  if (decline === true && (replyTo === undefined || replyTo === null)) return { error: "mail.decline goes with reply_to: the thread of the ask you can't take" };
  if (decline === true && request.kind !== undefined && request.kind !== "note") return { error: "mail.decline goes with text and no kind: it goes back to whoever asked" };
  const ask = owedAskIn(events, { path, from, replyTo });
  if (ask === null) return decline === true ? { error: "mail.decline answers an ask you still owe, and there is none from another name in that thread. Send this without decline" } : {};
  if (ask.from.startsWith("@")) return {};
  if (decline === undefined) return { error: `not sent: this reads as turning down what ${ask.from} asked. If it is, send it again with decline: true, saying why and which position should have it, and it goes back on ${ask.from}'s list. If you are doing the work, send it with decline: false` };
  return { to: conversationSides(events, path)?.sideOf(ask.from) ?? ask.from };
}
