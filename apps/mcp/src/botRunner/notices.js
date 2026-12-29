/**
 * The mail a managed bot sends when it has stopped: its pause at the daily limit (`gate.js`) and its health alerts
 * (`alert.js`). Both went out for weeks without reaching anybody, because the mail step refused them and only "not
 * sent" was logged (SUPA-313, 2026-12-23). So they are sent from one place, by the rules bot mail has
 * (`tools/notes/mail.js`), and a refusal's own words are kept for the log.
 *
 * - Every line says `used`: a bot's line in a mail folder is refused without it.
 * - A person's notice goes in their own mail with the bot and names nobody. A name is refused until it has joined that
 *   note, and a person seldom has; the note is theirs, so the line is in their chat with the bot either way.
 * - A manager that is a bot is asked, because a plain note wakes no bot. It is asked at its position, since a new line
 *   to a seated bot by name is refused (SUPA-275), or, with no position, in its own
 *   mail, which the mail step files in the one note between the two bots.
 * - Every notice opens by saying it is automatic: the bot itself does not know it was sent, so a reply asking what it
 *   meant met a bot with no answer (2026-12-24).
 * - The topic is `standing`: a second notice while the thread is open is a line in it, not a clash of topics.
 */

import { botCardOf } from "../tools/notes/botBind.js";
import { listed } from "../tools/notes/mailRoleTo.js";

const folderOf = (cardPath) => (typeof cardPath === "string" && cardPath.endsWith("/about.md") ? cardPath.slice(0, -"/about.md".length) : null);

/** The mail step's own refusal, on one line and cut short: it names bots and notes, never what a note says. */
function refusalOf(answer) {
  const said = (Array.isArray(answer?.content) ? answer.content : []).map((part) => part?.text ?? "").join(" ").replace(/\s+/g, " ").trim();
  return (said || "refused").slice(0, 300);
}

/** How every notice opens. */
export const AUTOMATIC = "Automatic notice, sent by Context for me:";

/** Sends one line as the bot: null when it was written, else why not. */
async function send({ store, session, callTool }, path, { text, ...args }) {
  try {
    const answer = await callTool({ name: "write", arguments: { action: "mail", path, args: { used: 0, standing: true, text: `${AUTOMATIC} ${text}`, ...args } } }, store, session);
    return answer?.isError === true ? refusalOf(answer) : null;
  } catch (error) {
    return String(error?.message ?? "threw").slice(0, 300);
  }
}

/** The bot tells `person`, in their own mail with it. Null when it was written, else why not. */
export async function noticeToPerson(to, card, person, { text, topic }) {
  const folder = folderOf(card.path);
  return folder === null ? "no folder" : send(to, `${folder}/mail/${person}.md`, { text, topic });
}

/**
 * The seats a notice from `bot` to `manager` goes between, or null when either holds none: the bot's seat that reports
 * to the manager first, because a bot may hold several.
 */
async function seatsBetween(store, bot, manager) {
  if (typeof store?.objectBots?.position !== "function") return null;
  const chart = await store.objectBots.position("reach", { by: bot }).catch(() => null);
  const seats = chart?.ok && Array.isArray(chart.seats) ? chart.seats.filter((seat) => seat?.kind === "bot") : [];
  const own = seats.filter((seat) => seat.actor === bot);
  const theirs = seats.filter((seat) => seat.actor === manager);
  if (own.length === 0 || theirs.length === 0) return null;
  for (const seat of own) {
    const parent = theirs.find((each) => each.id === seat.parent);
    if (parent) return { from: seat.id, to: parent.id };
  }
  return { from: own[0].id, to: theirs[0].id };
}

/** What a handle or a mail name looks like: a manager with no card is a person only when the name could be one. */
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * The bot tells the `manager` its card reports to, a bot or a person. Null when it was written, else why not. A card may
 * name its manager by the name people use (`Mr Beast`), while seats and mail know a bot by its mail name
 * (`growth-lead`), so the manager's own card is read first. The person's own bot of that
 * name comes first, then the one bot with that mail name, then any one bot called it; two of those is a refusal.
 */
export async function noticeToManager(to, card, bot, manager, words) {
  let theirs = null;
  let unread = null;
  try {
    const store = listed(to.store);
    theirs = (await botCardOf(store, manager, { owner: card.owner })) ?? (await botCardOf(store, manager, { byMail: NAME.test(manager) }));
  } catch (error) {
    unread = `manager not looked up: ${String(error?.message ?? "threw").slice(0, 200)}`;
  }
  if (theirs?.ambiguous) return "two bots answer to that name";
  const name = theirs?.mail ?? manager;
  const seats = await seatsBetween(to.store, bot, name);
  if (seats !== null) return send(to, "inbox/mail/direct", { ...words, kind: "ask", to: `role:${seats.to}`, position: seats.from });
  if (unread !== null) return unread;
  const folder = folderOf(theirs?.path);
  if (folder !== null) return send(to, `${folder}/mail/${bot}.md`, { ...words, kind: "ask", to: name });
  return NAME.test(manager) ? noticeToPerson(to, card, manager, words) : "no bot of that name has a card here";
}
