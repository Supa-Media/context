/**
 * Several lines in one save. Closing fifteen asks of one note was fifteen reads and fifteen saves of it, one after
 * another (`asks/closeAsks.js`, SUPA-292). The first line goes through every check a line goes through; the rest ride
 * with it, signed the same, each in a thread of its own.
 *
 * A caller passes them as `args[MORE]`, a symbol, so no request can. `landed(result)` says what became of each, in order:
 * the time of its line, or null for one that did not go with the save and is to be sent alone.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import { fileLine, threadLineRequest } from "./mailThread.js";
import { stagePersonMail } from "./urgentMail.js";

export const MORE = Symbol("more lines");
/**
 * `args[SETTLES]`: this line closes an ask or opens one again, sent by the act that judged who may (`asks/closeAsks.js`).
 * Whoever may edit a note may do that, so a bot need not be in the group whose note it is, and undoing thirty closes is
 * not thirty messages. A symbol for the same reason: no request can say so of itself.
 */
export const SETTLES = Symbol("settles asks");
/** `args[AS_IS]`: a line that ends asks of its own accord, never one of the four messages (`fourMessages.js`): work that is finished. */
export const AS_IS = Symbol("as is");
const LANDED = Symbol("landed");

export const landed = (result) => result?.[LANDED] ?? null;
export const withLanded = (result, more) => (more === null ? result : { ...result, [LANDED]: more.at });

/**
 * The other lines of a mail save, against `text` as the first line is: `{ changes, entries, at }`, or null where there
 * are none. A close or an ack rides along with any: it goes to everyone and asks nobody, so nothing is owed a check. One
 * that says something to somebody rides only with a first line of its own kind to that same reader, who was checked.
 */
export async function moreMail(text, asked, { plan = null, request: led, events, path, entry, at, bot, tex, subjects }) {
  if (!Array.isArray(asked) || asked.length === 0) return null;
  const first = Date.parse(at);
  const more = { changes: [], entries: [], at: [] };
  for (const [index, asking] of asked.entries()) {
    const { request: sent, error: wrong } = threadLineRequest(asking);
    const planned = plan === null || wrong !== undefined ? null : await plan({ kind: asking.kind, mailKind: sent.kind ?? "note", text: sent.text, to: sent.to ?? mail.EVERYONE, named: sent.to !== undefined, replyTo: sent.reply_to ?? null, cant: sent.cant === true, closing: sent !== asking && sent.kind === "close" });
    const error = wrong ?? planned?.error;
    const request = planned === null || error !== undefined ? sent : { ...sent, kind: planned.mailKind, text: planned.text ?? sent.text, ...(planned.to === undefined ? {} : { to: planned.to }) };
    const marks = { answer: planned?.answer, accepted: planned?.accepted, asks: planned?.asks };
    const silent = ["close", "ack"].includes(request?.kind);
    const rides = error === undefined && (silent || planned?.answer !== undefined || (entry.replyTo !== undefined && request.reply_to !== undefined && request.kind === led.kind && request.to === led.to && request.approval === undefined));
    const filed = rides ? fileLine({ events, path, from: entry.from, mailKind: request.kind ?? "note", text: request.text, replyTo: request.reply_to, bot, tex, subjects }) : null;
    // A line is known by its time, so no two of one save share one.
    const each = filed === null || filed.error ? null : { ...entry, also: undefined, approval: undefined, ...marks, to: silent ? mail.EVERYONE : (planned?.to ?? entry.to), text: filed.text, mailKind: request.kind ?? "note", replyTo: filed.replyTo, at: new Date(first + index + 1).toISOString() };
    const outcome = each === null ? null : mail.appendMail(text, each);
    const goes = outcome !== null && outcome.error === undefined;
    more.at.push(goes ? each.at : null);
    if (!goes) continue;
    more.changes.push(...outcome.changes);
    more.entries.push(each);
  }
  return more;
}

/** Each of them is known as the person's own, as the first is (`urgentMail.js`). */
export const stageMore = async (store, more, { path, ...who }) => await Promise.all((more?.entries ?? []).map((entry) => stagePersonMail(store, { path, at: entry.at, entry, ...who })));
