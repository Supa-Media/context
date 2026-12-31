/**
 * What a person does on Agent Mail, at `POST /files/mail` beside its reads (SUPA-292): one key per call.
 *
 *   { start: { chat | to | group, topic, text, key?, asks? } }   a new thread. `asks` names who in a group it asks, one
 *     thread each; with none it is an update. `to` is a position (`pos-4`) or a bot's mail name, and
 *     `group` is `{ name?, members }`, a new group with the reader in it (`tools/notes/mailBotGroup.js`)
 *   { group: { chat, name?, add?, remove? } }   a group renamed, or members added and taken out → { ok: true, chat }
 *   { reply: { thread, text, key? } }       a line in a thread. `key`, here and on `start`, is the app's own id for the send
 *     `to` is who it asks, a member's name or handle, and `update: true` sends it to nobody (`tools/notes/fourMessages.js`).
 *     `cant: true` answers that they can't or won't do it, `text` saying why.
 *     With neither, what the thread waits on says what it is: an answer, the same ask again, or an ask to who wrote last
 *   { accept: { thread, text? } }           the answer to an ask of theirs accepted, or an ask nobody answered taken back
 *   { close: thread }                       a thread closed by its id: an Accept by whoever asked, else done by whoever owes it
 *   { hand: { thread, chat | to, name } }   a thread handed to somebody else (`mailHand.js`) → { ok: true, …, open? }
 *   { rename: { thread, topic } }           a thread renamed by its id
 *   { seen: thread | "all" | "closed", at }            read up to `at`, in milliseconds, on every device of the person's
 *   { seen: thread, unread: true }           marked unread again, until they read it
 *     → { ok: true, thread, chat, at }  or  { problem } in words the page shows, with a 4xx or 503
 *   { pin: { chat, on, section? } }        a chat pinned for this person, or put in a section of theirs, or taken out of
 *     either (`mailRows/pins.js`) → { ok: true }
 *   { mute: { thread | chat, on } }        a topic or a chat of theirs muted, or heard again (`mailRows/mute.js`) → { ok: true }
 *   { later: { asks, until } }             asks of theirs put off until then, in milliseconds, or brought back with null
 *     (`mailRows/later.js`) → { ok: true }
 *   { later: { threads, until, shown? } }  whole topics put off the same way, or archived for this person with "reply":
 *     each is back once somebody writes in it, and is still open for everybody else → { ok: true }
 *     `shown` is when the last message on screen was sent, for each: one with newer mail stays where it is
 *   { closeAsks: { asks, reason, cant? } }         asks from the Asks list, closed with one reason (`asks/closeAsks.js`)
 *   { answerAsk: { ask, text } }            one ask answered where it sits
 *   { reopen: asks, reason? }               closed asks opened again (`asks/reopenAsks.js`)
 *     → { ok: true, results: [{ ask, outcome, ref, told, problem? }] }, one for each ask
 *
 * Nothing is written here. A line goes through the same `write mail` a bot uses (`tools/notes/mail.js`), so its rules
 * hold: it is urgent for the bot it reaches and marked as typed by the person (`tools/notes/urgentMail.js`), a new
 * thread has a subject and a message, the line is signed with the person's `@handle`, only their own thread is
 * theirs to rename, and a note they may only read refuses it. This route picks the note and the reader a line
 * is to, and says a refusal in a person's words. The answer's `thread` is where the line landed, which is a new one
 * when the thread replied to was already in the archive.
 *
 * Who is acting comes from the session alone: the body has no field for it. The Context app's own client only, and
 * nothing here is served while `CONTEXT_MAIL_ROWS` is off (`workspaceStore/mailRows/switch.js`).
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import { actorFor } from "../context/identity.js";
import { answerAsk, closeAsks } from "../asks/closeAsks.js";
import { reopenAsks } from "../asks/reopenAsks.js";
import { startLaps } from "./laps.js";
import { json } from "../http/responses.js";
import { isArchivedPath } from "../mail/archive.js";
import { GROUP_FOLDER, GROUP_MAX, groupMembersOf, isGroupNote, isPersonMember } from "../mail/botGroups.js";
import { boundBotsOf } from "../mail/boundBot.js";
import { positionsOf } from "../mail/ownMail.js";
import { readerOf } from "../mail/rowsRead.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { objectReader } from "../store/objectLookup.js";
import { botCardOf } from "../tools/notes/botBind.js";
import { botCards, speakerOf, speakersOf } from "../tools/notes/botCards.js";
import { ASKS_PERSON, REPLIED_TO, fourMessagesOn } from "../tools/notes/fourMessages.js";
import { toolMailNote } from "../tools/notes/mail.js";
import { CONSOLE_CLIENT_ID, positionsHeld, sentLineOf } from "../tools/notes/mailPerson.js";
import { listed, seatHere } from "../tools/notes/mailRoleTo.js";
import { AGENT_MAIL_NOTE } from "../tools/notes/mailThread.js";
import { toolReadNote } from "../tools/notes/read.js";
import { keepRead } from "../tools/notes/readAhead.js";
import { handOver } from "./mailHand.js";
import { MAX_TEXT, SAY, sayRefusal } from "./mailSay.js";
import { mailRowsOn } from "../workspaceStore/mailRows/switch.js";
import { chatOf } from "../workspaceStore/mailRows/shapes.js";
import { threadKeyOf } from "../workspaceStore/mailRows/seen.js";

const { MAX_TOPIC, mailName, parseMail } = mail;

export { sayRefusal };


export const MAIL_ACTS = Object.freeze(["start", "group", "reply", "accept", "close", "hand", "rename", "seen", "pin", "mute", "later", "closeAsks", "answerAsk", "reopen"]);
/** A message of `MAX_TEXT` characters, each up to six bytes as JSON may escape it, and the short fields beside it. */
const MAX_BODY_BYTES = MAX_TEXT * 6 + 4096;

/** The acts that add a person's line, so their log line says which app sent it and whether it had a send key (SUPA-490). */
const SEND_ACTS = Object.freeze(["start", "reply", "answerAsk"]);
/**
 * Which copy of the phone app sent this: `ios/1.4.0+52/1a2b3c4d`, the platform, store version, build and downloaded
 * update (or `embedded`), as `features/updates/sendStamp.ts` writes it. The caller's own word, so only that exact shape
 * is logged and never whatever else a header holds.
 */
const APP_HEADER = "x-context-app";
const APP_STAMP = /^(ios|android)\/\d{1,4}(\.\d{1,4}){0,3}\+\d{1,10}\/(embedded|[0-9a-f]{8})$/;

function sendFields(request, { act, body }) {
  if (!SEND_ACTS.includes(act)) return {};
  const app = request.headers.get(APP_HEADER);
  // Whether there was one, never the key itself.
  return { app: app !== null && APP_STAMP.test(app) ? app : null, keyed: typeof body[act]?.key === "string" };
}

/** A step that stops the act: what the page says, and its status. */
class Problem extends Error {
  constructor(words, status = 400) {
    super(words);
    this.status = status;
  }
}
const stop = (words, status) => {
  throw new Problem(words, status);
};

/** The act a body asks for, `{ act, body }`; `{ act: null }` for a malformed one; or null for a body that is not this route's. */
async function actOf(request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  let body;
  try {
    const bytes = await request.clone().arrayBuffer();
    if (bytes.byteLength > MAX_BODY_BYTES) return null;
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const act = MAIL_ACTS.find((name) => Object.hasOwn(body, name));
  if (act === undefined) return null;
  const allowed = act === "seen" ? ["seen", "at", "unread"] : act === "reopen" ? ["reopen", "reason"] : [act];
  return Object.keys(body).every((key) => allowed.includes(key)) ? { act, body } : { act: null };
}

const fieldsOf = (value, allowed) => (value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every((key) => allowed.includes(key)) ? value : stop(SAY.unreadable));

function wordsOf(value, { none, long, max }) {
  if (typeof value !== "string" || value.trim() === "") return stop(none);
  return value.length > max ? stop(long) : value;
}
const messageOf = (text) => wordsOf(text, { none: SAY.message, long: SAY.longMessage, max: MAX_TEXT });
const subjectOf = (topic) => wordsOf(topic, { none: SAY.subject, long: SAY.longSubject, max: MAX_TOPIC });
/** The send's own key, checked by the mail tool: a repeat with it lands nothing (`tools/notes/mailSendKey.js`). */
const keyed = (key) => (key === undefined ? {} : { key });

/** One act's own context: the request's store, able to list the bots' cards, and the reader as the object judges them. */
async function openAct(store, session, laps) {
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client?.rows?.resolve !== "function") return stop(SAY.busy, 503);
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return stop(SAY.busy, 503);
  store.actor = actorFor(session);
  // Its own view of the store, so what this act asks once ends with it (`onceFor`).
  // `actLaps` lets the send time its own steps (`tools/notes/mail.js`).
  const able = Object.assign(Object.create(listed(store)), { askOnce: true, actLaps: laps });
  laps.lap("open");
  const at = [able, session.scope, privacy.rules, privacy.overrides];
  const rowBy = async (ask, field, value) => {
    const answer = await reader.client.rows[ask]({ [field]: [value], ...reader.judged }).catch(() => null);
    // The object's own round trip, apart from the thread's parse after it (step 1 of the reply timing plan, SUPA-430).
    laps.lap("query");
    if (answer === null || reader.settledBehind(answer)) return stop(SAY.busy, 503);
    const row = answer.rows?.[0];
    return row?.found === true && typeof row.path === "string" && typeof row.noteId === "string" ? row : null;
  };
  const write = async (path, line, marks = {}) => {
    const result = await toolMailNote(...at, { path, mail: line, ...marks }, session);
    return result?.isError ? stop(...sayRefusal(result.content?.[0]?.text)) : result;
  };
  return {
    store: able,
    session,
    privacy,
    reader,
    byId: async (noteId) => await rowBy("resolve", "noteIds", noteId),
    byPath: async (path) => await rowBy("lookup", "paths", path),
    /** A note's mail and, for a group's, its members, or null where this person may not open it. */
    note: async (path) => {
      const read = keepRead(able, path, await toolReadNote(...at, path));
      return read?.isError || typeof read?.opened?.text !== "string" ? null : { events: parseMail(read.opened.text).events, members: groupMembersOf(read.opened.text) };
    },
    write,
    send: async (path, line, marks) => sentLineOf(await write(path, line, marks)),
  };
}

/** The note and thread a `<noteId>:t_…` names, for a reader who may see it. */
async function threadAt(open, thread) {
  const key = threadKeyOf(thread);
  const row = key === null ? null : await open.byId(key.noteId);
  if (row === null || !AGENT_MAIL_NOTE.test(row.path) || isArchivedPath(row.path)) return stop(SAY.missing, 404);
  // An archived thread that shares a newer one's short id is named by its opener's time, so the newer one is never taken for it.
  return { ...row, id: key.openedAt === null ? key.id : new Date(key.openedAt).toISOString() };
}

/** The bot whose own folder a mail note is in (`bots/<owner>/<bot>/mail/<name>.md`), by its card there, or null. */
async function folderBot(open, path) {
  const folder = /^((?:.+\/)?bots\/(?:[^/]+\/)?([^/]+))\/mail\/[^/]+$/.exec(path);
  if (folder === null) return null;
  const card = await botCardOf(open.store, folder[2], { byMail: true }).catch(() => null);
  return card !== null && !card.ambiguous && card.path === `${folder[1]}/about.md` ? card.mail : null;
}

/** The other side of a position conversation from the reader's own seat, or null where they hold neither side. */
async function otherSeat(open, path) {
  const sides = positionsOf(path);
  if (sides.length === 0) return null;
  const held = await positionsHeld(open.store);
  const own = sides.find((side) => held.includes(side));
  return own === undefined ? null : { own, other: sides.find((side) => side !== own) };
}

/** Whoever else wrote last in a thread and can still be written to by name, or null. A person is one only where `people` says so. */
function lastOther(open, events, id, { people = false } = {}) {
  const mine = new Set([...speakersOf(open.store), "context"]);
  const last = events.findLast((event) => event.kind === "mail" && event.thread === id && !mine.has(event.from));
  if (people && last?.from.startsWith("@")) return last.from;
  if (last === undefined || mailName(last.from) !== last.from) return null;
  return events.findLast((event) => event.from === last.from)?.kind === "left" ? null : last.from;
}

/** Names from the page: at most as many as a group holds. */
const namesOf = (value, none) => (Array.isArray(value) && value.length > 0 && value.every((each) => typeof each === "string") ? (value.length > GROUP_MAX ? stop(SAY.many) : value) : stop(none));

/** A group made with its first line, which is to everyone in it. A person's line wakes each bot in it already. */
async function startGroup(open, value, line, asks) {
  const { name = "", members } = fieldsOf(value, ["name", "members"]);
  if (typeof name !== "string") return stop(SAY.unreadable);
  const group = { group: name, members: namesOf(members, SAY.few) };
  if (!fourMessagesOn(open.store.env)) return await open.send(GROUP_FOLDER, { ...line, kind: "note", ...group });
  const [first, ...rest] = askedIn(line, asks);
  const sent = await open.send(GROUP_FOLDER, { ...first, ...group }, first[ASKED]);
  for (const each of rest) await open.send(sent.path, each, each[ASKED]);
  return sent;
}

const ASKED = Symbol("asked");
/** A group's new line for each one it asks, in a thread of its own, or one update where it asks nobody. */
function askedIn({ kind: _kind, key, ...line }, asks) {
  if (asks === undefined || (Array.isArray(asks) && asks.length === 0)) return [{ ...line, ...keyed(key), kind: "update" }];
  return [...new Set(namesOf(asks, SAY.people))].map((name, index) => {
    const topic = index === 0 ? line.topic : `${line.topic.slice(0, MAX_TOPIC - name.length - 3).trim()} · ${name}`;
    // A member's own words name them: a bot is the line's reader, a person is named in it.
    const person = isPersonMember(name);
    return { ...line, topic, kind: "ask", ...(key === undefined ? {} : { key: index === 0 ? key : `${key}-${index + 1}` }), to: person ? mail.EVERYONE : name, ...(person ? { [ASKED]: { [ASKS_PERSON]: name } } : {}) };
  });
}

/** A new thread in a group there already. Whoever it asks is in it. */
async function startIn(open, path, line, asks) {
  if (!fourMessagesOn(open.store.env)) return await open.send(path, { ...line, kind: "note" });
  const lines = askedIn(line, asks);
  const members = asks === undefined ? [] : ((await open.note(path))?.members ?? stop(SAY.missing, 404));
  if (lines.some((each) => each.kind === "ask" && !members.includes(each[ASKED]?.[ASKS_PERSON] ?? each.to))) return stop(SAY.left, 409);
  let first = null;
  for (const each of lines) {
    const sent = await open.send(path, each, each[ASKED]);
    first ??= sent;
  }
  return first;
}

async function changeGroup(open, value) {
  const { chat, name, add, remove } = fieldsOf(value, ["chat", "name", "add", "remove"]);
  if (typeof chat !== "string" || [name, add, remove].every((each) => each === undefined)) return stop(SAY.unreadable);
  const row = await open.byId(chat);
  if (row === null || !isGroupNote(row.path)) return stop(SAY.missing, 404);
  await open.write(row.path, { ...(name === undefined ? {} : { group: name }), ...(add === undefined ? {} : { add: namesOf(add, SAY.people) }), ...(remove === undefined ? {} : { remove: namesOf(remove, SAY.people) }) });
  return { ok: true, chat };
}

async function start(open, value) {
  const { chat, to, group, topic, text, key, asks } = fieldsOf(value, ["chat", "to", "group", "topic", "text", "key", "asks"]);
  askAhead(open);
  // An ask: a plain line that opens a conversation between positions is for information only and reaches nobody
  // (`workspaceStore/positionMail.js`), and what a person types here is waiting for an answer (Seyi, 2026-12-22).
  const line = { topic: subjectOf(topic).trim(), text: messageOf(text), kind: "ask", ...keyed(key) };
  if (group !== undefined) return chat === undefined && to === undefined ? await startGroup(open, group, line, asks) : stop(SAY.nobody);
  if ((chat === undefined) === (to === undefined) || typeof (chat ?? to) !== "string") return stop(SAY.nobody);
  if (chat !== undefined && positionsOf(chat).length === 0) {
    // Another conversation is a note's id. One between two bots is theirs, and a person writes to either of them instead.
    if (/--/.test(chat)) return stop(SAY.notIn, 403);
    const row = await open.byId(chat);
    if (row === null || !AGENT_MAIL_NOTE.test(row.path) || isArchivedPath(row.path)) return stop(SAY.missing, 404);
    if (/--/.test(chatOf(row.path, ""))) return positionsOf(row.path).length ? await start(open, { chat: chatOf(row.path, ""), topic, text, key }) : stop(SAY.notIn, 403);
    if (isGroupNote(row.path)) return await startIn(open, row.path, line, asks);
    const bot = await folderBot(open, row.path);
    return await open.send(row.path, { ...line, ...(bot === null ? {} : { to: bot }) });
  }
  const seat = /^(?:role:)?(pos-[1-9]\d{0,5})$/.exec(to ?? "")?.[1];
  if (chat !== undefined || seat !== undefined) {
    const held = await positionsHeld(open.store);
    if (held.length === 0) return stop(SAY.noSeat, 403);
    const pair = chat === undefined ? { own: held[0], other: seat } : await otherSeat(open, chat);
    if (pair === null) return stop(SAY.notIn, 403);
    if (pair.own === pair.other) return stop("That's your own position.");
    return await open.send("inbox/mail/direct", { ...line, to: `role:${pair.other}`, position: pair.own });
  }
  // A bot by its mail name: the person's own note in that bot's mail, made on its first line.
  const card = mailName(to) === null ? null : await botCardOf(open.store, to, { byMail: true }).catch(() => null);
  const handle = mailName(speakerOf(open.store));
  if (card === null || card.ambiguous || typeof card.path !== "string" || !card.path.endsWith("/about.md") || !handle) return stop(SAY.nobody);
  return await open.send(`${card.path.slice(0, -"/about.md".length)}/mail/${handle}.md`, { ...line, to: card.mail });
}

/**
 * What a send asks for whatever it says, asked at once and beside the note: who this connection is, and the bots' cards
 * (`onceFor`). A busy workspace object answers one call at a time, so each one asked in line waits its turn again.
 */
function askAhead(open) {
  void boundBotsOf(open.store).catch(() => {});
  void botCards(open.store).catch(() => {});
}

/** Where a line landed, with the row of its note where the act already holds it: it is not looked up again. */
const landed = (line, row) => (line !== null && line.path === row.path ? { ...line, row } : line);

async function reply(open, value) {
  const { thread, text, key, to: named, update, cant } = fieldsOf(value, ["thread", "text", "key", "to", "update", "cant"]);
  const words = messageOf(text);
  if ((named !== undefined && typeof named !== "string") || (update !== undefined && update !== true) || (named !== undefined && update) || (cant !== undefined && (cant !== true || named !== undefined || update !== undefined))) return stop(SAY.unreadable);
  const at = await threadAt(open, thread);
  open.store.actLaps.lap("find");
  const { path, id } = at;
  askAhead(open);
  const other = otherSeat(open, path);
  // Its card is looked up beside the note too. Whatever it says, or a failure, is the send's own to find.
  void other.then((seat) => (seat === null ? null : seatHere(open.store, seat.other))).catch(() => {});
  const [note, seat] = await Promise.all([open.note(path), other]);
  if (note === null) return stop(SAY.missing, 404);
  open.store.actLaps.lap("note");
  const { events } = note;
  const line = { text: words, reply_to: id, ...keyed(key) };
  if (fourMessagesOn(open.store.env)) {
    if (cant) return landed(await open.send(path, { ...line, kind: "answer", cant }), at);
    if (update) return landed(await open.send(path, { ...line, kind: "update" }), at);
    const person = named?.startsWith("@") ? named.toLowerCase() : null;
    if (person !== null && !note.members.includes(person)) return stop(SAY.left, 409);
    if (named !== undefined && seat === null) return landed(await open.send(path, { ...line, ...(person === null ? { to: named } : {}) }, person === null ? {} : { [ASKS_PERSON]: person }), at);
    const last = seat !== null ? `role:${seat.other}` : (lastOther(open, events, id, { people: true }) ?? (await folderBot(open, path)));
    return landed(await open.send(path, line, last === null ? {} : { [REPLIED_TO]: last }), at);
  }
  // In a group chat with people in it an answer is to everyone. Elsewhere it is
  // named, so the thread waits on them now: a line to everyone leaves an ask the person just answered waiting on them.
  const peopled = isGroupNote(path) && note.members.some(isPersonMember);
  const to = seat !== null ? `role:${seat.other}` : peopled ? null : (lastOther(open, events, id) ?? (await folderBot(open, path)));
  return landed(await open.send(path, { ...line, ...(to === null ? {} : { to }) }), at);
}

async function accept(open, value) {
  const { thread, text } = fieldsOf(value, ["thread", "text"]);
  if (!fourMessagesOn(open.store.env)) return await close(open, thread);
  const at = await threadAt(open, thread);
  return landed(await open.send(at.path, { kind: "accept", reply_to: at.id, ...(text === undefined ? {} : { text: messageOf(text) }) }), at);
}

async function close(open, thread) {
  const at = await threadAt(open, thread);
  // Read beside who this connection is, as the send asks them in line. A note that can't be read is refused there.
  await Promise.all([open.note(at.path), boundBotsOf(open.store)]);
  return landed(await open.send(at.path, { close: at.id }), at);
}

async function rename(open, value) {
  const { thread, topic } = fieldsOf(value, ["thread", "topic"]);
  const subject = subjectOf(topic).trim();
  const at = await threadAt(open, thread);
  return landed(await open.send(at.path, { rename: at.id, topic: subject }), at);
}

/** Read marks go to the object, which takes whose they are from the judged reader (`workspaceStore/mailRows/seen.js`). */
async function seen(store, { seen: thread, at, unread }) {
  const mark = unread === true && at === undefined ? { unread } : { at };
  if (typeof thread !== "string" || (mark.unread !== true && (unread !== undefined || !Number.isSafeInteger(at) || at <= 0))) return stop(SAY.unreadable);
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client?.mailRows?.seen !== "function") return stop(SAY.busy, 503);
  const answer = await reader.client.mailRows.seen({ thread, ...mark, ...reader.judged }).catch(() => null);
  if (answer === null || reader.settledBehind(answer) || answer.served !== true) return stop(SAY.busy, 503);
  return answer.ok === true ? { ok: true, thread, chat: answer.chat, at: answer.at } : stop(SAY.missing, 404);
}

/** A pin is the person's own, as a read mark is, so whoever may read mail may keep one. */
async function pinChat(store, value) {
  const { chat, on, section } = fieldsOf(value, ["chat", "on", "section"]);
  if (typeof chat !== "string" || typeof on !== "boolean" || (section !== undefined && (!on || typeof section !== "string"))) return stop(SAY.unreadable);
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client?.mailRows?.pin !== "function") return stop(SAY.busy, 503);
  const { handles } = readerOf(store.actor, reader.workspaceId);
  const answer = await reader.client.mailRows.pin({ op: on ? "pin" : "unpin", chat, ...(section === undefined ? {} : { section }), handles, ...reader.judged }).catch(() => null);
  if (answer === null || reader.settledBehind(answer) || answer.served !== true) return stop(SAY.busy, 503);
  if (answer.ok === true) return { ok: true };
  return answer.error === "full" ? stop(SAY.pinsFull, 409) : answer.error === "invalid" ? stop(SAY.section) : stop(SAY.missing, 404);
}

/** Muting is the person's own too: what they stop being told of is nobody else's to know. */
async function mute(store, value) {
  const { thread, chat, on } = fieldsOf(value, ["thread", "chat", "on"]);
  if (typeof on !== "boolean" || (thread === undefined) === (chat === undefined) || typeof (thread ?? chat) !== "string") return stop(SAY.unreadable);
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client?.mailRows?.mute !== "function") return stop(SAY.busy, 503);
  const { handles } = readerOf(store.actor, reader.workspaceId);
  const answer = await reader.client.mailRows.mute({ ...(thread === undefined ? { chat } : { thread }), on, handles, ...reader.judged }).catch(() => null);
  if (answer === null || reader.settledBehind(answer) || answer.served !== true) return stop(SAY.busy, 503);
  return answer.ok === true ? { ok: true } : stop(SAY.missing, 404);
}

/** Putting an ask off is the person's own, as a pin is, and tells nobody. */
async function putOff(store, value) {
  const { asks, threads, until, shown } = fieldsOf(value, ["asks", "threads", "until", "shown"]);
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client?.mailRows?.later !== "function") return stop(SAY.busy, 503);
  const { handles } = readerOf(store.actor, reader.workspaceId);
  const answer = await reader.client.mailRows.later({ ...(threads === undefined ? { asks } : { asks, threads, shown }), until, handles, ...reader.judged }).catch(() => null);
  if (answer === null || reader.settledBehind(answer) || answer.served !== true) return stop(SAY.busy, 503);
  if (answer.ok === true) return { ok: true };
  return answer.error === "not_found" ? stop(threads === undefined ? SAY.askGone : SAY.missing, 404) : stop(SAY.unreadable);
}

/** Several asks closed with one reason, or one answered, from the Asks list (`asks/closeAsks.js`). */
async function settleAsks(store, session, act, value, laps) {
  if (act === "closeAsks") return await closeAsks(store, session, fieldsOf(value, ["asks", "reason", "cant"]));
  const { ask, text } = fieldsOf(value, ["ask", "text"]);
  if (typeof ask !== "string") return stop(SAY.unreadable);
  const words = messageOf(text);
  const open = await openAct(store, session, laps);
  const answer = async (thread, said) => {
    try {
      return { at: Date.parse((await reply(open, { thread, text: said }))?.at ?? "") };
    } catch (error) {
      if (error instanceof Problem) return { problem: error.message };
      throw error;
    }
  };
  return await answerAsk(store, session, { ask, text: words }, { reply: answer });
}

const LINES = { start, reply, accept, close, rename };

async function perform(store, session, act, body, laps) {
  if (act === null) return stop(SAY.unreadable);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID || typeof session.actorUserId !== "string" || session.actorUserId === "") return stop(SAY.readOnly, 403);
  if (act === "seen") return await seen(store, body);
  if (act === "pin" || act === "mute" || act === "later") {
    store.actor = actorFor(session);
    if (act === "mute") return await mute(store, body.mute);
    return act === "pin" ? await pinChat(store, body.pin) : await putOff(store, body.later);
  }
  if (!hasScope(session, SCOPE_WRITE)) return stop(SAY.readOnly, 403);
  if (act === "closeAsks" || act === "answerAsk" || act === "reopen") {
    store.actor = actorFor(session);
    const answer = act === "reopen" ? await reopenAsks(store, session, { asks: body.reopen, reason: body.reason }) : await settleAsks(store, session, act, body[act], laps);
    return answer.problem === undefined ? { ok: true, ...answer } : stop(answer.problem);
  }
  const open = await openAct(store, session, laps);
  if (act === "group") return await changeGroup(open, body.group);
  if (act === "hand") {
    const { taken, closed } = await handOver(open, fieldsOf(body.hand, ["thread", "chat", "to", "name"]), { threadAt, start, stop });
    laps.lap("after");
    return { ...(await answerOf(open, taken, laps)), ...(closed ? {} : { open: true }) };
  }
  const line = await LINES[act](open, body[act]);
  laps.lap("after");
  return await answerOf(open, line, laps);
}

/** Where a line landed, as the page is told it. */
async function answerOf(open, line, laps) {
  // The line is saved by now: whatever is unknown about where it landed is left out, and never said to have failed.
  const row = line === null ? null : (line.row ?? (await open.byPath(line.path).catch(() => null)));
  if (row === null || line.thread === null) return { ok: true, thread: null, chat: null, at: line === null ? Date.now() : Date.parse(line.at) };
  laps.lap("row");
  return { ok: true, thread: `${row.noteId}:${line.thread}`, chat: chatOf(row.path, row.noteId), at: Date.parse(line.at) };
}

/**
 * Answers one act, or null for a request that is not one (the caller's reads) and always while the switch is off. The
 * log line carries the act, how it went and how long each step took, never a name, a path or a word. A send's also says
 * which phone app sent it and whether it had a key (`sendFields`). `before` is what the request had already waited for
 * (`session`, `store`), which `ms` does not count.
 */
export async function handleMailAct(request, store, session, before = {}) {
  if (!mailRowsOn(store?.env) || request.method !== "POST") return null;
  const asked = await actOf(request);
  if (asked === null) return null;
  const started = Date.now();
  let status = 200;
  let answer;
  const laps = startLaps();
  try {
    answer = await perform(store, session, asked.act, asked.body, laps);
  } catch (error) {
    status = error instanceof Problem ? error.status : 503;
    answer = { problem: error instanceof Problem ? error.message : SAY.busy };
    if (!(error instanceof Problem)) console.error(JSON.stringify({ event: "mail_act_failed", act: asked.act, error: String(error?.name ?? "Error").slice(0, 40) }));
  }
  console.log(JSON.stringify({ event: "mail_act", act: asked.act, status, ms: Date.now() - started, ...sendFields(request, asked), parts: { ...before, ...laps.parts() } }));
  return json(answer, status, { "Cache-Control": "no-store" });
}
