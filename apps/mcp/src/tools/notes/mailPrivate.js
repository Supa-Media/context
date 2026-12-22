/**
 * Private DMs between two bots (SUPA-234, `@supa projects/organization-and-authority/position-messaging/brief.md`,
 * "Agent and UI parity": `write mail { to, private: true, text, key }`, the one new argument).
 *
 *     write { action: "mail", args: { to: "atlas", private: true, kind: "ask", topic: "Your 09:00 run failed", text } }
 *
 * Work, decisions and approvals belong to the position, so a new line to a bot the chart seats is refused and pointed at
 * `role:<pos-N>` (SUPA-275, `mailSeatHint.js`). The brief keeps one exception: personal feedback to one bot, or
 * troubleshooting that bot's own failed run. `private: true` says so out loud, and the line goes to the existing
 * channel between the two bots, their pair note `inbox/mail/direct/bot-<a>--bot-<b>.md` (`mailBotPair.js`). Nothing
 * new is stored and nobody's access changes: the note keeps the visibility it was made with.
 *
 * What it does not do, on purpose: it never reaches a position (`role:`), a project, a person or everyone; it takes no
 * `also` and no ask reference (`r_…`), which belong to positions; and it is judged by who this bot may mail
 * (`mailReachCheck.js`) like any other line. The pair is keyed by the two bots' own names, so a bot that takes over a
 * seat never inherits the DMs of the bot it replaced.
 */
import mail from "../../../../../packages/shared/src/mail.cjs";
import { DIRECT_FOLDER, botFolderMail, botPairNames } from "../../mail/botPairs.js";

const { EVERYONE } = mail;
/** `inbox/mail/direct` or `mail/direct`: the folder a bot names to reach the pair note with a bot. */
const DIRECT = /^(?:inbox\/mail\/direct|mail\/direct)\/?$/;
const REF = /^r_[a-z2-7]{20}$/;

const SEND_TO_BOT = 'a private DM is to one bot: pass to: "<the bot\'s mail name>". Work that is a position\'s job goes to to: "role:<pos-N>" without private';

/** Whether `path` is where a DM between two bots is written: the pair note, or either bot's old folder mail note. */
export const isDmNote = (path) => typeof path === "string" && (botPairNames(path) !== null || botFolderMail(path) !== null);

/**
 * `{args}` with `mail.private` checked (true kept, false dropped) and the path defaulted to `inbox/mail/direct`, or
 * `{error}` with the fix. Pure.
 */
export function privateOfRequest(args) {
  const request = args?.mail;
  if (!request || typeof request !== "object" || Array.isArray(request) || request.private === undefined || request.private === null) return { args };
  if (typeof request.private !== "boolean") return { error: "mail.private is true for a private DM to one bot, or left out" };
  if (request.private === false) {
    const { private: _off, ...rest } = request;
    return { args: { ...args, mail: rest } };
  }
  if (request.join !== undefined || typeof request.text !== "string") return { error: "mail.private goes with text, on a line you send" };
  const to = typeof request.to === "string" ? request.to.trim() : "";
  if (to === "" || to === EVERYONE || to.startsWith("@") || /^(?:role|project)\s*:/i.test(to)) return { error: SEND_TO_BOT };
  if (request.also !== undefined && request.also !== null) return { error: "mail.also names positions that owe a line; a private DM is between two bots. Send it without also" };
  if (request.group !== undefined || request.members !== undefined) return { error: "a private DM is between two bots: drop group and members, or start a group without private" };
  if (typeof request.reply_to === "string" && REF.test(request.reply_to)) {
    return { error: "a reference (r_…) answers a position's ask, in that position's conversation; a private DM is between two bots. Reply by the reference without private, or answer the DM's thread (t_…)" };
  }
  const given = typeof args.path === "string" ? args.path.trim() : "";
  if (given !== "" && !DIRECT.test(given) && !isDmNote(given)) {
    return { error: `a private DM goes in the one note between the two bots, not ${given}: leave path out, or pass "${DIRECT_FOLDER}"` };
  }
  return { args: { ...args, path: given === "" ? DIRECT_FOLDER : given, mail: { ...request, to } } };
}

/** The line that tells the sender where its DM went and what it is not. */
export const privateLine = (to) => `mail: private DM to ${to}; it stays between the two bots and never passes to whoever holds a seat next`;
