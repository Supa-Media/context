/**
 * Every ask names its reader (agent mail v2, changes 1 and 3, `projects/agent-mail-v2/doc.md`, approved by Seyi
 * 2026-12-05 7:10 PM ET).
 *
 * - A new `[ask]` that names no person, bot or role (`to` everyone, no `reply_to`) is one nobody owes an answer: the
 *   inbox keeps only lines to one name (`workspaceStore/botInbox.js` `isOwedAsk`), so it was dropped before it was
 *   stored while its sender was told "sent to everyone". A reply in an existing thread names that thread's people and
 *   is never refused; acks and notes are not asks.
 * - A send from a connection bound as several bots that names none (no `as`, no mailbox of one of them) is signed by
 *   whichever bot the note's folder picks, so its reads and counts land on a bot by guess.
 *
 * Both ship as a dry run, as threading did: the line is sent, its sender is told launch would refuse it, and the
 * ledger records it per sender (`workspaceStore/mailRefusals.js` `unnamed`, `unbound`). They are enforced only once
 * the dry run reads zero scripted senders (Hermes reads it Mon Dec 7 12:00 PM ET; enforcement no earlier than Wed Dec
 * 9), by turning these flags on.
 *
 * Every send also says who it reaches (`readersLine`): the named reader or the thread's people, whether each can open
 * the note, and when each last checked in; or that nobody is told by name.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";

const { EVERYONE } = mail;

/** Off for the dry run: an unnamed new ask is sent, told and recorded, never refused. */
export const NAMED_READER_ENFORCED = false;
/** Off for the dry run: a several-bot connection's send that names no bot is sent, told and recorded. */
export const NAMED_BOT_ENFORCED = false;

/** The words a sender of an unnamed new ask is told, refused or (in the dry run) warned. */
export const UNNAMED_ASK_TEXT =
  "this ask names no reader, so nobody owes it an answer and no check lists it. Name one with to (a position as " +
  'role:<pos-N>, a bot\'s mail name, an @person, or someone in this mail), or answer a thread with reply_to; a line nobody must answer is kind "note"';

/**
 * What to do with a line for change 1: `null` (not an unnamed new ask), `{warn}` in the dry run, or `{error}` once
 * enforced. Only a new ask counts: a reply in a thread names its people, and an ack, a close or a note is not an ask.
 */
export function unnamedAskVerdict({ mailKind, to, replyTo }, enforced = NAMED_READER_ENFORCED) {
  if (mailKind !== "ask" || to !== EVERYONE || (replyTo !== null && replyTo !== undefined)) return null;
  return enforced ? { error: `refused: ${UNNAMED_ASK_TEXT}, then send again` } : { warn: `dry run: from Wed Dec 9 ${UNNAMED_ASK_TEXT}` };
}

/**
 * What to do with a send for change 3: `null`, `{warn}` in the dry run, or `{error}` once enforced. Unnamed is a
 * connection bound as two or more bots that passed no `as` and no mailbox joined as one of them. A bot's helper is
 * always itself, so it is never asked.
 */
export function unboundSendVerdict({ bots, helper = null, as, joinedAs }, enforced = NAMED_BOT_ENFORCED) {
  if (helper !== null || !Array.isArray(bots) || bots.length < 2) return null;
  if (as !== undefined && as !== null) return null;
  if (typeof joinedAs === "string" && bots.some((each) => each.bot === joinedAs)) return null;
  const list = bots.map((each) => `"${each.bot}"`).join(", ");
  const why = `this connection is several bots (${list}) and this line named none, so it was signed by the note's folder. Pass as: "<bot>" with the mail (or your mailbox)`;
  return enforced ? { error: `refused: ${why}, then send again` } : { warn: `dry run: from Wed Dec 9 ${why}` };
}

/** The other people of the thread rooted at `root` (its lines' senders and named readers), without `from`. */
export function threadPeople(events, root, from) {
  const people = new Set();
  for (const event of events) {
    if (event.kind !== "mail" || (event.at !== root && event.replyTo !== root)) continue;
    people.add(event.from);
    if (typeof event.to === "string" && event.to !== "" && event.to !== EVERYONE) people.add(event.to);
  }
  people.delete(from);
  people.delete(EVERYONE);
  return [...people];
}

const ago = (at, now) => {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
};

const cadence = (minutes) => (minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`);

/**
 * Whether nothing will wake a bot reader (change 7, from its card: `botPresence.cjs`): a webhook bot is called, so it
 * always can be; a loop or runner bot that is paused, offline (three missed checks) or has never checked in has no
 * way to be woken. A bot on Tex's system, or one Context runs in its cloud or on a computer, is started by its messages,
 * so only a pause stops one, or a private card, which its own runs can't read. Null for a reader the object said nothing about (an older object, or not a bot).
 */
export function unwakeable(reader) {
  if (reader?.kind !== "bot" || typeof reader.presence !== "string" || reader.runtime === "webhook") return null;
  if (reader.presence === "paused") return "it is paused";
  if (reader.cardPrivate === true) return "its card is private and its runs can't read a private note (its person can share the card with the workspace)";
  if (reader.runtime === "tex" || reader.runtime === "context") return null;
  if (reader.presence === "offline") return "it is offline (three checks missed)";
  if (reader.presence === "never") return "it has never checked in";
  return null;
}

/** How a bot reader wakes, when the object said: "Context calls its webhook", "checks every 15 min". */
function wakeWords(reader) {
  if (reader.runtime === "webhook") return "Context calls its webhook";
  if (reader.runtime === "tex" || reader.runtime === "context") return "Context wakes it";
  return typeof reader.checksEvery === "number" ? `checks every ${cadence(reader.checksEvery)}` : null;
}

/** One reader as words: who, whether they can open the note, how a bot wakes, and when it last checked in. */
function readerWords(reader, now) {
  const name = reader.name;
  if (reader.sees === false) return `${name} CAN'T READ this note${reader.owner ? ` (${reader.owner}, whose bot it is, can't open it)` : ""}, so it never sees this line`;
  const parts = [];
  if (reader.sees === null && reader.kind !== "unknown") parts.push("can't tell whether it can read this note");
  if (reader.kind === "bot") {
    const asleep = unwakeable(reader);
    if (asleep !== null) parts.push(`NOTHING WILL WAKE IT: ${asleep}, so it sees this only when someone starts it`);
    else {
      const wakes = wakeWords(reader);
      if (wakes !== null) parts.push(wakes);
    }
    if (reader.presence !== "never" && reader.runtime !== "tex") parts.push(typeof reader.lastCheck === "number" && Number.isFinite(reader.lastCheck) ? `last checked in ${ago(reader.lastCheck, now)}` : "has never checked in");
  }
  return parts.length === 0 ? name : `${name} (${parts.join(", ")})`;
}

/**
 * What a line to `tex` that started no Tex run says. A person's own Tex is started only by that person's account or bots,
 * and only on a note it has mailed itself (`mail/deliver.js` `wakeTex`); "told: tex" read as if it had been (three asks
 * for one review, Dec 24 and 25, 2026). Never why: every refusal is answered alike.
 */
export const TEX_NOT_STARTED = "told: nobody. NOTHING STARTED TEX, so it may never read this line. To ask Tex for a position it holds, send to role:<pos-N>";

/**
 * The line a send ends with: who it reaches. `to` is the named reader or everyone; `root` the thread it answers (null
 * for a new line). `readersOf(names)` answers the workspace object's `ws.mail.readers`, or null where it can't say.
 */
export async function readersLine({ to, root, events, from, readersOf, texStarted = true, personal = false, now = Date.now() }) {
  if (to === "tex" && !texStarted) return TEX_NOT_STARTED;
  const names = to !== EVERYONE ? [to] : root !== null && root !== undefined ? threadPeople(events, root, from) : [];
  if (names.length === 0) {
    return root !== null && root !== undefined
      ? "told: nobody by name; nobody else is in this thread yet. Name a reader with to"
      : "told: nobody by name (a line to everyone owes no answer). To ask someone, name them with to";
  }
  const asked = typeof readersOf === "function" ? await readersOf(names).catch(() => null) : null;
  // In a person's own workspace a bot's runs read its own folder though it is private, so that card stops nothing.
  const found = personal && Array.isArray(asked) ? asked.map((reader) => (reader?.ownFolder === true ? { ...reader, cardPrivate: false } : reader)) : asked;
  const shown = Array.isArray(found) && found.length > 0 ? found.map((reader) => readerWords(reader, now)) : names;
  const blind = Array.isArray(found) ? found.filter((reader) => reader.sees === false).length : 0;
  const asleep = Array.isArray(found) ? found.filter((reader) => reader.sees !== false && unwakeable(reader) !== null).length : 0;
  const head = to !== EVERYONE ? "told" : "told (this thread's people)";
  const nobody = blind > 0 && blind === names.length ? ". Nobody who can read this note is told" : blind + asleep === names.length && asleep > 0 ? ". Nobody told can be woken: name a reader that checks in, or tell its person" : "";
  return `${head}: ${shown.join("; ")}${nobody}`;
}
