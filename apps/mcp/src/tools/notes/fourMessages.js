/**
 * Every line of agent mail as one of four messages (SUPA-493, `docs/decisions/note-mail-four-messages.md`):
 *
 *   Ask      one named owner owes an answer. A question back is an Ask under the first, whose clock stops until then
 *   Answer   settles the ask its writer owes, done or can't. It always goes to whoever asked, never to everyone
 *   Accept   closes an ask. Only whoever asked accepts, or their manager once they are gone. Before there is an answer
 *            it takes the ask back, and whoever was asked is told to stop
 *   Update   for whoever reads it. It asks nobody, wakes nobody and changes no ask
 *
 * The caller says which with `kind`, and what a line is follows from the thread it is in where it says nothing or uses
 * an older kind: a plain reply by whoever owes the ask is their Answer, and so is a close by them (a bot's is a "can't", a
 * person's "done"), so an answer is never lost for want of a word. People never pick: a reply to an answer asks again, and a plain thanks accepts it.
 *
 * `planLine` says what a line is before any guard of `mail.js` runs, from the note's own lines and who the sender speaks
 * for. `null` leaves the line as it was sent. Off (`CONTEXT_FOUR_MESSAGES`), nothing here runs.
 */
import { messageTypes, nextTurn } from "../../../../../packages/sdk/interactions.js";
import mail from "../../../../../packages/shared/src/mail.cjs";
import commentAsks from "../../../../../packages/shared/src/commentAsks.cjs";
import mailThreads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import { conversationSides } from "../../../../../packages/shared/src/texShared/mailConversation.cjs";
import { above, recipientSeat } from "../../mail/mailReach.js";
import { TAKEN_BACK } from "../../workspaceStore/mailStanding.js";
import { fourMessagesOn } from "../../workspaceStore/mailRows/switch.js";
import { botCardOf } from "./botBind.js";
import { AGENT_MAIL_NOTE, rootOf } from "./mailThread.js";

const { EVERYONE, mailName } = mail;
const { isThanks } = commentAsks;

export { fourMessagesOn };
/** The kinds only these rules take; off, `mail.js` refuses them. */
export const FOUR_KINDS = Object.freeze(messageTypes.filter(kind => kind !== "ask"));
/** Only closeAsks issues this marker, after checking chart membership and policy. */
export const ESCALATION = Symbol("resolved by a reached lead");

export function resolutionOf(events, path, id, turn) {
  const current = mailThreads.threadsOf(events, Date.now(), path).find(each => each.id === id);
  if (current?.state !== "waiting" || current.waitingOn !== turn.who || Date.parse(current.since) !== turn.since) return { error: "The ask changed. Refresh and try again." };
  // Ledger-backed asks already checked every open sibling in openIn.
  // An initial wait alone has only the opening line until a reply arrives.
  const shared = turn.waitOnly && (current.stillOwed || (current.since === current.at && events.some(event => event.at === current.at && event.also?.length)));
  return { mailKind: shared ? "ack" : "close", to: EVERYONE };
}

/** `args[AS_SEAT]`: the position a reply by reference answers for (`mailPosition.js`), which its writer may only act for. */
export const AS_SEAT = Symbol("as seat");
/** `args[ASKS_PERSON]`: the `@handle` a bot's group line names (`mailBotGroup.js`), which can't be a line's reader. */
export const ASKS_PERSON = Symbol("asks person");
/** `args[REPLIED_TO]`: who a person's reply in the app goes to where nobody waits on them: the one they replied to. */
export const REPLIED_TO = Symbol("replied to");
/** How many questions back whoever owes an ask may send before its manager is told: the third goes to them. */
export const QUESTIONS_BACK = 3;

/** A bot's or a person's name as a refusal shows it. */
const shown = (name) => (typeof name === "string" && name !== "" ? name.replace(/^role:/, "") : "someone else");

const refuse = (error) => ({ error: `refused: ${error}` });

/**
 * What this line is: `{ mailKind, text?, to?, answer?, accepted?, asks?, reader?, copy?, said? }` to send in place of what
 * was passed, `{ error }`, or null to leave it as it is.
 *
 * @param {object} store
 * @param {object} line `kind` as passed (undefined when none was), `mailKind` as read, `to` the resolved reader,
 *   `named` whether the caller named one, `names` everything the sender goes by, `bot` the bot that speaks, `person`
 *   whether a person does
 */
export async function planLine(store, { events, path, from, names, bot, person, kind, mailKind, text, to, named, replyTo, cant = false, closing = false, asksPerson = null, asSeat = null, repliedTo = null, now = Date.now() }) {
  if (mailKind === "topic") return null;
  const root = replyTo === null ? null : rootOf(events, replyTo);
  // A `reply_to` that names nothing here is `fileLine`'s to refuse, or to find in the archive.
  // Nor are the lines of any other note one of the four: they are a job's, and wait on nobody by its state.
  if ((replyTo !== null && root === null) || !AGENT_MAIL_NOTE.test(path)) return FOUR_KINDS.includes(kind) ? { mailKind: kind === "answer" || root === null ? "note" : "ack", text: words(text) ?? "Accepted" } : null;
  const asking = mailKind === "ask" || mailKind === "interrupt";
  const readers = asksPerson ?? (named && to !== EVERYONE ? to : null);
  if (root === null) return openerOf({ kind, mailKind, asking, person, readers, asksPerson, path });

  const thread = mailThreads.threadsOf(events, now, path).find((each) => each.at === root) ?? null;
  if (thread === null) return null;
  const sides = conversationSides(events, path);
  const mine = await mineOf(store, { from, names, bot, sides, asSeat });
  const live = thread.state === "waiting";
  const answered = live && thread.answer !== null;
  // What a person asked is theirs alone to accept: whoever writes for their position never does it for them.
  const askedBy = thread.askedBy ?? thread.from;
  const asker = live && (askedBy.startsWith("@") ? askedBy === from || names.includes(askedBy) : await mine(askedBy));
  const turn = live ? nextTurn(answered ? "answer" : "ask", { from: askedBy, to: thread.waitingOn }) : null;
  const owes = turn?.next === "answer" && (await mine(turn.who));
  const stillOwes = owes || (live && (await owesBeside(events, thread, from, mine)));
  // A correction to their own answer is an answer again; a bot's plain word beside it moves nothing.
  const again = answered && (await mine(thread.answeredBy));

  if (kind === "update") return { mailKind: "ack", to: EVERYONE };
  if (closing || kind === "accept") {
    if (!live && thread.state !== "closed" && (await mine(thread.from))) return { mailKind: "close", to: EVERYONE, text: words(text) ?? "Accepted" };
    if (asker || (live && !stillOwes && (await managesGone(store, { names, bot, asker: thread.askedBy ?? thread.from })))) return acceptOf(thread, { text, answered });
    if (closing && !live) return null;
    // A person marks an ask done; a bot's close of one it owes gives it up.
    if (closing && stillOwes) return { mailKind: "note", text: words(text) ?? (person && !cant ? "Done." : "Can't do this one."), answer: person && !cant ? "done" : "cant", reader: askedBy, to: addressOf(askedBy, sides) };
    if (!live) return refuse("nothing in this thread is waiting for you to accept it. It is closed or asked nobody");
    if (again) return refuse(`your answer is with ${shown(thread.askedBy)}, who accepts it. There is nothing more for you to do here`);
    return refuse(`only whoever asked accepts an ask, and ${shown(thread.askedBy)} asked this one${stillOwes ? '. You owe its answer: send kind "answer", with cant: true if you can\'t do it' : ""}`);
  }
  // Someone else in the thread, picked by a person who owes the ask: that is a question to them, not the answer.
  const elsewhere = person && readers !== null && readers !== thread.askedBy && !(sides?.same(readers, thread.askedBy) ?? false);
  if (kind === "answer" || (stillOwes && !asking && !elsewhere) || (again && person && !asking && !elsewhere)) {
    if (!stillOwes && !again) return refuse(`nothing in this thread is waiting on you, so there is no ask to answer${asker ? '. You asked it: send kind "accept" to close it, or kind "ask" to ask again' : '. Send kind "update" to say something here'}`);
    return { mailKind: "note", answer: cant ? "cant" : "done", reader: askedBy, to: addressOf(askedBy, sides) };
  }
  if (stillOwes) return await questionBack(store, { events, thread, from, bot, sides, readers });
  if (answered && asker) {
    if (person && !asking && isThanks(text)) return acceptOf(thread, { text, answered });
    // Asked again: the same ask, back with whoever owned it.
    if (asking || person) return { mailKind: "ask", ...askOf(readers === null ? thread.answeredBy : readers, sides) };
    return { mailKind, said: `${shown(thread.answeredBy)}'s answer here still waits for you: send kind "accept" to close it, or kind "ask" to ask again` };
  }
  if (person && !asking && (readers ?? repliedTo) !== null) return { mailKind: "ask", ...askOf(readers ?? repliedTo, sides) };
  if (asksPerson !== null && kind !== "note") return { mailKind: "ask", asks: asksPerson, to: EVERYONE };
  return mailKind === "interrupt" && store.mailTurn?.role !== "tex" ? { mailKind: "ask" } : null;
}

/** A new thread: an ask on the one it names, or an Update. Between two positions a bot's plain line is an Update already. */
function openerOf({ kind, mailKind, asking, person, readers, asksPerson, path }) {
  if (kind === "answer" || kind === "accept") return refuse(`${kind === "answer" ? "an answer" : "an accept"} goes in the thread it is about: pass reply_to: "<thread id>"`);
  if (asksPerson !== null && kind !== "note" && kind !== "update") return { mailKind: "ask", asks: asksPerson, to: EVERYONE };
  const conversation = conversationSides([], path) !== null;
  if (kind === "update" || (kind === "note" && !person)) return conversation ? { mailKind: "note" } : { mailKind: "note", to: EVERYONE };
  if (readers !== null && (person || (!conversation && kind === undefined))) return { mailKind: "ask" };
  return asking && mailKind === "interrupt" ? { mailKind: "ask" } : null;
}

/** The person `asked` names in a note with no side of their own, by a line of theirs here or the group's list, or null. */
export function personNamed(asked, { events, members }) {
  const handle = typeof asked === "string" && asked.trim().startsWith("@") ? asked.trim().toLowerCase() : null;
  return handle !== null && (members.includes(handle) || events.some((event) => event.kind === "mail" && event.from === handle)) ? handle : null;
}

/** What was said beside a close, or null where nothing was (`mailThread.js` writes "closed" for that). */
const words = (text) => (typeof text === "string" && text.trim() !== "" && text !== "closed" ? text.trim() : null);

/** The line that accepts: a close, or a quiet line where somebody else still owes an answer in this thread. */
function acceptOf(thread, { text, answered }) {
  const said = words(text);
  if (!answered) return { mailKind: "close", to: EVERYONE, text: said === null ? TAKEN_BACK : `${TAKEN_BACK}: ${said}` };
  if (thread.stillOwed > 0) return { mailKind: "ack", to: EVERYONE, accepted: true, text: said ?? "Accepted" };
  return { mailKind: "close", to: EVERYONE, text: said ?? "Accepted" };
}

/** An ask from whoever owes one: it goes to whoever asked, unless it names another. The third also asks its manager to settle it. */
async function questionBack(store, { events, thread, from, bot, sides, readers }) {
  const since = events.findLastIndex((event) => event.kind === "mail" && event.thread === thread.id && event.mailKind === "close");
  const asked = events.slice(since + 1).filter((event) => event.kind === "mail" && event.thread === thread.id && event.mailKind === "ask" && event.from === from && event.replyTo !== null).length + 1;
  const askedBy = thread.askedBy ?? thread.from;
  const manager = asked === QUESTIONS_BACK && bot !== null && !String(askedBy).startsWith("@") ? await managerOf(store, bot) : null;
  return { mailKind: "ask", ...askOf(readers ?? askedBy, sides), ...(manager === null ? {} : { copy: { copyTo: manager.manager, from: manager.seat, target: shown(askedBy), stuck: { asked, thread: thread.id } } }) };
}

/** Where a line to whoever `name` is goes: their side, their name, or, for a person's handle, everyone. */
function addressOf(name, sides) {
  const side = sides?.sideOf(name) ?? null;
  if (side !== null) return side;
  return typeof name === "string" && (name.startsWith("role:") || mailName(name) === name) ? name : EVERYONE;
}

/** The same for an ask, which names a person in its words where their handle can't be its reader. */
function askOf(name, sides) {
  const to = addressOf(name, sides);
  return to === EVERYONE && typeof name === "string" && name.startsWith("@") ? { to, asks: name } : { to };
}

/** Whether one of the positions an opener names beside its first (`also`) is the sender's, and has not answered. */
async function owesBeside(events, thread, from, mine) {
  const opener = events.find((event) => event.kind === "mail" && event.at === thread.at);
  if (!opener?.also?.length || events.some((event) => event.thread === thread.id && event.from === from && event.answer !== undefined)) return false;
  for (const name of opener.also) if (await mine(name)) return true;
  return false;
}

/** `(name) => whether the sender is who it names`: by a name of theirs, their side here, or a position they act as. */
export async function mineOf(store, { from, names, bot, sides, asSeat }) {
  const selves = new Set([from, ...names]);
  return async (name) => {
    if (typeof name !== "string" || name === "") return false;
    if (selves.has(name) || (sides !== null && sides.same(from, name))) return true;
    if (!name.startsWith("role:")) return false;
    const seat = name.slice(5);
    if (asSeat !== null) return asSeat === seat;
    if (typeof store.objectBots?.position !== "function") return false;
    const by = bot ?? store.actor?.userId;
    if (typeof by !== "string" || by === "") return false;
    const acts = await store.objectBots.position("acts", { by, as: seat, human: bot === null }).catch(() => null);
    return acts?.ok === true;
  };
}

const chartOf = async (store) => {
  if (typeof store.objectBots?.position !== "function") return null;
  const reach = await store.objectBots.position("reach", {}).catch(() => null);
  return reach?.ok && Array.isArray(reach.seats) ? reach.seats : null;
};

async function managerOf(store, bot) {
  const seats = await chartOf(store);
  const seat = seats?.find((each) => each.kind === "bot" && each.actor === bot) ?? null;
  const manager = seat === null ? null : (above(seats, seat)[0] ?? null);
  return manager === null ? null : { seat: seat.id, manager: manager.id };
}

/** Whether the asker is gone (a bot with no card, a position nobody holds) and the sender is above them in the chart. */
async function managesGone(store, { names, bot, asker }) {
  if (typeof asker !== "string" || asker.startsWith("@")) return false;
  const seats = await chartOf(store);
  if (seats === null) return false;
  const seat = recipientSeat(seats, asker);
  const gone = asker.startsWith("role:") ? !seat?.actor : (await botCardOf(store, asker, { byMail: true }).catch(() => ({}))) === null;
  if (!gone) return false;
  const selves = new Set(bot === null ? [store.actor?.userId, ...names] : [bot]);
  // One whose position went with it is nobody's to manage by the chart: whoever is at the top of it may close its asks.
  const managers = seat === null ? seats.filter((each) => !each.parent) : above(seats, seat);
  return managers.some((each) => selves.has(each.actor));
}
