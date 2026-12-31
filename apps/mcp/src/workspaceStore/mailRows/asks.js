/**
 * Agent Mail's asks (SUPA-292): everything that waits on the reader, then on their directs, then on everyone below them:
 * each open obligation, and each mail thread that says it waits (`waits.js`) and has none, so Asks and the threads agree,
 * past-due ones first in each and then the newest. On the page (`ctx.leftFirst`), what an assistant left for the reader
 * comes before the rest of their own. The rows and rules are the unified inbox's (`owedList.js`). An ask whose note
 * the reader cannot open is left out and counted nowhere. A handle never names its debtor, and a person is never
 * named by account id. Only the inbox page includes the complete text in the interaction.
 *
 * The three counts need every open ask once, so that is what is walked: a few short columns off one index holding only
 * open ones. What was answered is never read, and only the page's own asks are read in full.
 */

import { interactionOf } from "../../../../../packages/sdk/interactions.js";
import comments from "../../../../../packages/shared/src/comments.cjs";
import mail from "../../../../../packages/shared/src/mail.cjs";
import { leftAmong, looksFor } from "../asks/looks.js";
import { propsOf } from "../commentReach.js";
import { authorKey } from "../commentRecipients.js";
import { askReader, awaits, owes } from "../commentOwed.js";
import { isPerson } from "../commentPings.js";
import { roleThreadOf } from "../commentRoleKeys.js";
import { bodyLines, docAskKey } from "../docAskLines.js";
import { shortWords } from "../shortWords.js";
import { lifecycleRequest } from "../ownSteps.js";
import { obligations } from "../obligations.js";
import { placeOf, refOf, seatOfRow, topicOf } from "../owedList.js";
import { TEX } from "../texInbox.js";
import { FINISHED, finishOf } from "../projectFinished.js";
import { positionReviews } from "../positionReviews.js";
import { headOf, noteTitle } from "./chatSides.js";
import { MAIL_ROW_TABLES as T, PAGE, seqOf } from "./schema.js";
import { threadKeyOf } from "./seen.js";
import { isLater, putOff, dropWhole, setLater } from "./later.js";
import { progressOf } from "./progress.js";
import { spoken } from "./words.js";
import { chainNames, inboxQueue } from "./escalations.js";
import { openWaits } from "./waits.js";
import { all, cursorOf, nextOf, pageOf, START } from "./walk.js";

const { parseComments } = comments;
const { approvalOf } = mail;

const SECTIONS = Object.freeze(["you", "directs", "team"]);
const INDEXES = [
  "CREATE INDEX IF NOT EXISTS ws_obligations_asks ON ws_obligations (opened_at, source, note_id, position, owed_by, handled_by, due_at) WHERE receipt IS NULL",
  "CREATE INDEX IF NOT EXISTS ws_obligations_asks_due ON ws_obligations (note_id, due_at) WHERE receipt IS NULL",
];
const made = new WeakSet();

/** The obligations' table, with the indexes these reads walk; made only where Agent Mail's rows are on. */
function ready(sql) {
  if (made.has(sql)) return;
  obligations(sql);
  for (const statement of INDEXES) sql.exec(statement);
  made.add(sql);
}

/** Whether any mail ask in these notes (their ids as JSON) is past when it was due, but for the threads in `off` (as JSON) and what Tex has, which is not late for its person yet. */
export function overdueIn(sql, noteIds, now, off = "[]") {
  ready(sql);
  return all(sql.exec("SELECT 1 FROM ws_obligations WHERE receipt IS NULL AND note_id IN (SELECT value FROM json_each(?)) AND due_at < ? AND source = 'mail' AND NOT (handled_by = ? AND power IS NOT NULL) AND note_id || ':' || thread NOT IN (SELECT value FROM json_each(?)) LIMIT 1", noteIds, now, TEX, off)).length > 0;
}

/**
 * Whether a wait's own ask was closed while its thread stayed open for somebody else (`asks/closeAsks.js`): the same
 * thread holds a settled ask of the same debtor, made when the wait was or since. Asked again, the wait is newer.
 */
export function settledIn(ctx, waits) {
  if (waits.length === 0) return () => false;
  const { sql, reader } = ctx;
  const shortOf = ({ id, noteId }) => threadKeyOf(id)?.id ?? id.slice(noteId.length + 1);
  const rows = all(sql.exec(
    `SELECT o.note_id, o.thread, o.position, o.owed_by, o.opened_at FROM json_each(?) CROSS JOIN ws_obligations o INDEXED BY ws_obligations_thread
      ON o.source = 'mail' AND o.note_id = json_extract(json_each.value, '$[0]') AND o.thread = json_extract(json_each.value, '$[1]') WHERE o.receipt IS NOT NULL`,
    JSON.stringify(waits.map((wait) => [wait.noteId, shortOf(wait)])),
  ));
  const last = new Map();
  for (const row of rows) {
    const seat = seatOfRow(reader.seats, row);
    const yours = reader.actors.includes(row.owed_by) || (seat !== null && reader.mine.has(seat.id));
    for (const debtor of [...(seat === null ? [] : [seat.id]), ...(yours ? ["you"] : [])]) {
      const key = `${row.note_id}:${row.thread}|${debtor}`;
      last.set(key, Math.max(row.opened_at, last.get(key) ?? 0));
    }
  }
  return (wait) => (last.get(`${wait.noteId}:${shortOf(wait)}|${wait.seat?.id ?? "you"}`) ?? -1) >= wait.at;
}

/** Every open ask this reader is shown, each with its section and place, at `now`. */
function openAsks(ctx, now) {
  const { sql, store, judge, reader } = ctx;
  ready(sql);
  if (reader.actors.length === 0) return [];
  const places = new Map();
  const place = (row) => {
    const key = `${row.source === "review"}|${row.note_id}`;
    if (!places.has(key)) places.set(key, placeOf(row, (noteId) => store.rows.byNoteId(noteId)?.path ?? null, (path) => judge.sees({ path })));
    return places.get(key);
  };
  const found = [];
  // Who is asked in each mail thread already found, so a thread with an obligation is not listed again for its wait.
  const asked = new Set();
  // A mail ask whose wait ended by itself is out, as its thread is closed: an old one with no subject, quiet a day.
  const open = `SELECT o.rowid AS ref, o.source, o.note_id, o.thread, o.position, o.owed_by, o.handled_by, o.opened_at, o.due_at,
    (o.source = 'mail' AND t.id IS NULL) AS lost, t.archived
    FROM ws_obligations o INDEXED BY ws_obligations_asks
    LEFT JOIN ${T.threads} t ON o.source = 'mail' AND t.id = o.note_id || ':' || o.thread
    WHERE o.receipt IS NULL AND (t.closes_at IS NULL OR t.state != 'waiting' OR t.closes_at > ?) ORDER BY o.opened_at`;
  for (const row of all(sql.exec(open, now))) {
    // Its lines were taken out of the note, or moved to another, where the thread waits on its own: nothing is left to ask.
    if (row.lost && store.mailRows.whole(row.note_id)) continue;
    if (row.archived !== null && !ctx.sees(row)) continue;
    const seat = seatOfRow(reader.seats, row);
    const yours = reader.actors.includes(row.owed_by) || reader.actors.includes(row.handled_by) || (seat !== null && reader.mine.has(seat.id));
    const section = yours ? 0 : seat === null || !reader.team.has(seat.id) ? -1 : reader.directs.has(seat.id) ? 1 : 2;
    if (section === -1) continue;
    const path = place(row);
    if (path === null) continue;
    if (row.source === "mail") {
      const thread = `${row.note_id}:${row.thread}`;
      if (section === 0) asked.add(`${thread}|you`);
      if (seat !== null) asked.add(`${thread}|${seat.id}`);
    }
    // Tex has it (`../texInbox.js`): on its person's list for Tex to go through, and not on their page until it is theirs.
    const tex = section === 0 && row.handled_by === TEX && reader.texSeats.size > 0;
    if (tex && ctx.withTex !== true) continue;
    found.push({ ref: row.ref, ...(row.source === "mail" ? { thread: `${row.note_id}:${row.thread}` } : {}), section, path, ...(tex ? { tex } : {}), seat, at: row.opened_at, late: Number.isSafeInteger(row.due_at) && row.due_at < now ? 0 : 1 });
  }
  const waits = openWaits(ctx, now).filter((wait) => !(wait.section === 0 && asked.has(`${wait.id}|you`)) && !(wait.seat !== null && asked.has(`${wait.id}|${wait.seat.id}`)));
  const settled = settledIn(ctx, waits);
  for (const wait of waits) {
    if (settled(wait)) continue;
    const path = store.rows.byNoteId(wait.noteId)?.path ?? null;
    if (path !== null) found.push({ ref: wait.id, thread: wait.id, section: wait.section, path, seat: wait.seat, at: wait.at, late: 1, wait });
  }
  for (const each of found) each.left = 1;
  if (ctx.leftFirst === true) {
    const mine = new Map(found.filter((each) => each.section === 0).map((each) => [askId(each.ref), each]));
    for (const id of leftAmong(store, [...mine.keys()], now)) mine.get(id).left = 0;
  }
  return inboxQueue(ctx, found, now);
}

/** The id an ask is known by: an obligation's by its row, a wait's by its thread. */
const askId = (ref) => (typeof ref === "number" ? refOf(ref) : `wait-${ref}`);

/**
 * On the page (`ctx.page`), what the reader put off is taken out of what waits on them, soonest back first. One asked
 * again since it was put off waits as any other. One whose thread they archived still waits: only a time takes it out.
 */
function apart(ctx, found, now) {
  if (ctx.page !== true) return { found, later: [] };
  const off = putOff(ctx.sql, ctx.reader.person, now);
  const asides = ctx.asides();
  if (off.size === 0 && asides.size === 0) return { found, later: [] };
  const backAt = (each) => {
    const whole = each.section === 0 && each.thread !== undefined ? asides.get(each.thread) : undefined;
    if (whole?.whole === true && !whole.archived && !whole.due) return whole.until;
    const put = each.section === 0 ? off.get(askId(each.ref)) : undefined;
    return put !== undefined && each.at <= put.at ? put.until : null;
  };
  const later = found.flatMap((each) => (backAt(each) === null ? [] : [{ each, until: backAt(each) }])).sort((a, b) => a.until - b.until);
  return { found: found.filter((each) => backAt(each) === null), later };
}

/** How long until the first topic they put off is back, for the page to read again then: only it knows of one in a chat it has not opened. */
function backIn(ctx, now) {
  const next = Math.min(...[...ctx.asides().values()].filter((each) => !each.archived && !each.due).map((each) => each.until));
  return Number.isFinite(next) ? { backIn: next - now } : {};
}

/**
 * `ws.mailrows.later { asks, until }`: these asks put off until then, or with `until` null brought back. All of them
 * must wait on the reader now, or nothing is changed: `{ served, ok }`, with `error` "invalid" or "not_found".
 */
export function putAsksOff(ctx, { asks, until }) {
  const { person } = ctx.reader;
  if (person === null || !isLater({ asks, until }, ctx.now)) return { served: true, ok: false, error: "invalid" };
  const mine = new Map(openAsks(ctx, ctx.now).filter((each) => each.section === 0).map((each) => [askId(each.ref), each.thread]));
  if (!asks.every((ask) => mine.has(ask))) return { served: true, ok: false, error: "not_found" };
  const threads = asks.flatMap((ask) => mine.get(ask) ?? []);
  ctx.withAsides = true;
  // A topic put off whole is off by its asks from here, so the ones not named keep their time.
  for (const [ask, thread] of mine) {
    const whole = threads.includes(thread) && !asks.includes(ask) ? ctx.asides().get(thread) : undefined;
    if (whole?.whole === true && !whole.archived && !whole.due) setLater(ctx.sql, person, [ask], whole.until, ctx.now);
  }
  dropWhole(ctx.sql, person, threads);
  setLater(ctx.sql, person, asks, until, ctx.now);
  return { served: true, ok: true };
}

/** An obligation's row number, newest first, then a thread's id. */
const byRef = (a, b) => (typeof a === "number" && typeof b === "number" ? b - a : typeof a === typeof b ? (a < b ? 1 : a > b ? -1 : 0) : typeof a === "number" ? -1 : 1);
const ordered = (a, b) => a.section - b.section || a.left - b.left || a.late - b.late || b.at - a.at || byRef(a.ref, b.ref);

/** A wait with no obligation, as an obligation's row reads. */
export const rowOfWait = ({ id, noteId, waitingOn, at }) => ({ ref: id, source: "mail", note_id: noteId, thread: id.slice(noteId.length + 1), owed_by: waitingOn.replace(/^role:/, ""), power: null, via: null, opened_at: at, due_at: null });

function countsOf(found) {
  const counts = { you: 0, directs: 0, team: 0 };
  for (const each of found) counts[SECTIONS[each.section]] += 1;
  return counts;
}

export const countAsks = (ctx) => countsOf(apart(ctx, openAsks(ctx, ctx.now), ctx.now).found);

/** The comment threads of an ask's note, read once for a page of asks. */
function threadsIn(ctx, noteId) {
  if (!ctx.comments.has(noteId)) {
    let threads = [];
    try {
      threads = parseComments(new TextDecoder().decode(ctx.store.objects.get(`notes/${noteId}.md`).body)).threads;
    } catch {
      // A note that can't be read names nobody.
    }
    ctx.comments.set(noteId, threads);
  }
  return ctx.comments.get(noteId);
}

/**
 * The comment an ask was made from, `{ author, text }`: a position's or a person's is one a thread, opened by the newest
 * comment that asked them; a doc ask's (`docAsks.js`) is found by making its key again, a hash of that comment's thread,
 * writer and time. Null for an ask made from a line of the page, whose writer nothing keeps, and for a project assigned
 * to a person (`assigneeRoutes.js`).
 */
function commentOf(ctx, row) {
  const asked = roleThreadOf(row.thread);
  if (asked === null && !row.thread.startsWith("c")) return null;
  for (const { id, events } of threadsIn(ctx, row.note_id)) {
    if (asked !== null && id !== asked) continue;
    const said = events.filter((event) => event.kind === "comment");
    // Comments are timed to the second: an ask and its answer within one are told apart by their order.
    const found = asked === null ? said.find(({ author, at }) => row.thread === docAskKey(row.owed_by, `${id}|${author}|${at}`, true)) : said.findLast(({ at }) => Date.parse(at) === row.opened_at);
    if (found !== undefined) return found;
  }
  return null;
}

/** Whether what a person's comment row waits for is their yes to an answer (`commentOwed.js`), rather than an answer. */
export function acceptsComment(ctx, row) {
  const asked = row.source === "comment" ? roleThreadOf(row.thread) : null;
  const thread = asked === null || !isPerson(row.owed_by) ? undefined : threadsIn(ctx, row.note_id).find(({ id }) => id === asked);
  if (thread === undefined) return false;
  const state = askReader({ botOf: (tag) => ctx.reader.botNamed(tag), roles: ctx.store.commentRoles ?? null })(thread);
  return awaits(state, [row.owed_by]) && !owes(state, [row.owed_by]);
}

/** Who asked: the mail line that opened it, or the comment it was written in; null where nothing kept says. */
export function askerOf(ctx, row, thread) {
  if (row.source === "mail") return all(ctx.sql.exec(`SELECT sender FROM ${T.messages} WHERE id = ?`, `${row.note_id}:${row.opened_at}`))[0]?.sender ?? thread?.opened_by ?? null;
  if (row.source !== "comment") return null;
  if (row.thread === FINISHED || acceptsComment(ctx, row)) return row.owed_by;
  const author = commentOf(ctx, row)?.author;
  return author === undefined ? null : authorKey(author, (tag) => ctx.reader.botNamed(tag));
}

/** A project given to a person says what they are asked, its `ask:` line, after its title (SUPA-473). */
function projectAsk(ctx, noteId, ask) {
  const title = noteTitle(ctx, noteId);
  if (typeof ask !== "string" || ask.trim() === "") return title;
  return title === null ? shortWords(ask, 300) : `${title}: ${shortWords(ask, 300)}`;
}

/** What an ask is about: its mail thread's topic, a review's own, or the title of the page a comment ask is on. */
function aboutOf(ctx, row, found, thread, now, assignment) {
  if (thread !== null) return thread.topic;
  if (row.source === "comment") return row.thread === "assignee" ? projectAsk(ctx, row.note_id, assignment) : noteTitle(ctx, row.note_id);
  return row.source === "review" && found.path === row.note_id ? topicOf(() => positionReviews(ctx.sql), found.path, ctx.reader.actors, now) : null;
}

/** Whether a mail thread asks for a yes before something goes ahead: a line in it was sent as one (`mail.cjs` `approvalOf`). */
export function isApproval(sql, threadId) {
  return all(sql.exec(`SELECT text FROM ${T.messages} WHERE thread = ? AND text LIKE '%[approval]%'`, threadId)).some(({ text }) => approvalOf(text));
}

/** Whoever an ask waits on, by a name that may be said: a position's id, a bot, a handle; never an account id. */
function waitingOn(ctx, row, seat) {
  if (seat !== null) return seat.id;
  if (row.via === "returned" || ctx.reader.actors[0] === row.owed_by) return null;
  return row.power !== null && !row.owed_by.startsWith("@") ? null : row.owed_by;
}

/** Read the request at its own time. An update can have arrived in the meantime. */
export function askedIn(store, thread, at) {
  const lines = all(store.sql.exec(`SELECT text, mail_kind FROM ${T.messages} WHERE thread = ? AND archived IS ? AND seq >= ? AND seq < ? AND at = ? ORDER BY seq`, thread.id, thread.archived, seqOf(at), seqOf(at + 1), at));
  return (lines.find((line) => line.mail_kind === "ask") ?? lines[0])?.text;
}

/** A body-line ask is keyed by its normalized line. Only read the page the reader can open. */
function lineOf(ctx, row) {
  if (row.source !== "comment" || !/^l[0-9a-f]{8}$/.test(row.thread)) return null;
  const lines = (ctx.askLines ??= new Map());
  if (!lines.has(row.note_id)) {
    const note = ctx.store.objects.get(`notes/${row.note_id}.md`);
    lines.set(row.note_id, note?.body ? bodyLines(new TextDecoder().decode(note.body)) : []);
  }
  return lines.get(row.note_id).find((line) => docAskKey(row.owed_by, line.trim().replace(/\s+/g, " "), false) === row.thread);
}

export function askOf(ctx, found, row, now) {
  const mailThread = row.source === "mail" ? `${row.note_id}:${row.thread}` : null;
  const thread = mailThread === null ? null : all(ctx.sql.exec(`SELECT id, note_id, archived, chat, topic, opened_by, last_from, excerpt, answer, state, since FROM ${T.threads} WHERE id = ?`, mailThread))[0] ?? null;
  const review = row.source === "review" && found.path === row.note_id;
  if (!review) ctx.uses(row.note_id);
  const chat = thread === null ? null : ctx.reader.chats.of(row.note_id, thread.chat);
  const asker = askerOf(ctx, row, thread);
  const answered = thread !== null && thread.state === "waiting" && thread.answer !== null;
  const comment = row.source === "comment" ? commentOf(ctx, row) : null;
  const accepts = comment !== null && acceptsComment(ctx, row);
  // A project they asked for, marked finished: theirs to accept (`projectFinished.js`).
  const finish = row.source === "comment" && row.thread === FINISHED ? finishOf(ctx.sql, row.note_id) : null;
  const due = Number.isSafeInteger(row.due_at) ? row.due_at : null;
  const debtor = waitingOn(ctx, row, found.seat);
  const project = row.source === "comment" && row.thread === "assignee" ? propsOf(ctx.store.facts, found.path) : null;
  const step = row.source === "comment" && row.thread.startsWith("lifecycle:") ? lifecycleRequest(ctx.sql, row) : null;
  const ask = {
    ask: askId(row.ref),
    ...(found.chain ? { escalation: chainNames(ctx, found.chain), escalatedToMe: found.section !== 0 } : {}),
    source: row.source,
    // Where it opens: a mail thread by its id, anything else by its note and its key there.
    thread: mailThread,
    chat,
    // Who that chat is with and what it is called, as its row in the list says; nobody for an ask that is not mail.
    ...(chat === null ? { title: null, with: [] } : headOf(ctx, chat)),
    note: found.path,
    key: mailThread === null ? row.thread : null,
    topic: aboutOf(ctx, row, found, thread, now, project?.ask),
    from: ctx.id(asker),
    // What it says, for the page: only while the last message is still the one who asked.
    ...(ctx.page === true && thread !== null && (answered || thread.last_from === asker) ? { excerpt: thread.excerpt } : {}),
    ...(ctx.page === true && comment !== null ? { excerpt: shortWords(comment.text ?? "", 160) } : {}),
    waiting_on: ctx.id(debtor),
    // Their own ask, answered: to accept, or to ask again (SUPA-493). Its excerpt is the answer's.
    ...(answered ? { answer: thread.answer, answered_by: ctx.id(thread.last_from) } : {}),
    ...(accepts ? { answer: "done", answered_by: ctx.id(authorKey(comment.author, (tag) => ctx.reader.botNamed(tag))) } : {}),
    ...(finish === null ? {} : { answer: "done", answered_by: ctx.id(finish.by), ...(ctx.page === true ? { excerpt: `marked it ${shortWords(finish.status, 60)}` } : {}) }),
    ...(ctx.page === true && thread !== null ? progressOf(ctx, thread.id, debtor) : {}),
    since: row.opened_at,
    // A formal review is one with no marking.
    ...(found.tex ? { with_tex: true } : {}),
    approval: row.source === "review" || (thread !== null && isApproval(ctx.sql, thread.id)),
    due_at: due,
    overdue: due !== null && due < now,
  };
  let request = project?.ask ?? step?.topic ?? comment?.text ?? lineOf(ctx, row);
  if (thread && !found.tex && ctx.sees(thread)) {
    ctx.draws(thread);
    const text = askedIn(ctx.store, thread, answered ? thread.since : row.opened_at);
    request = text ? spoken(text) : answered ? thread.excerpt : null;
  }
  const interaction = interactionOf({ ...ask, request, expects: step?.expects ?? project?.expects });
  // Summaries only carry the topic. The inbox page may show the request in full.
  return { ...ask, interaction: ctx.page ? interaction : { ...interaction, body: ask.topic ?? "" } };
}

export function readAsks(ctx, { next }) {
  const at = cursorOf(next);
  // A list being read as this shipped has a place that says nothing of what was left.
  const from = at === null || at === START ? at : { left: 1, ...at };
  const pinned = from !== null && from !== START;
  if (from === null || (pinned && !((Number.isSafeInteger(from.ref) || typeof from.ref === "string") && Number.isSafeInteger(from.now) && [0, 1, 2].includes(from.section) && [0, 1].includes(from.late) && [0, 1].includes(from.left)))) return { served: true, error: "invalid_request" };
  // What is late is judged at the first page's time, so an ask that falls due between two pages does not change places.
  const now = pinned ? Math.min(ctx.now, from.now) : ctx.now;
  // One caller reading page after page in the same step hands them one `walk`, so every open ask is found once for them all.
  if (ctx.walk !== null && ctx.walk.now !== now) Object.assign(ctx.walk, { now, open: openAsks(ctx, now) });
  const { found, later } = apart(ctx, ctx.walk?.open ?? openAsks(ctx, now), now);
  const rest = found.sort(ordered).filter((each) => !pinned || ordered(from, each) < 0);
  const { items, last, more } = pageOf(rest, (each) => each);
  // What was put off comes whole, with the first page: it is a short list, and it is not part of the pages.
  const off = pinned ? [] : later.slice(0, PAGE);
  const rows = new Map(
    all(ctx.sql.exec("SELECT rowid AS ref, source, note_id, thread, owed_by, power, via, opened_at, due_at FROM ws_obligations WHERE rowid IN (SELECT value FROM json_each(?))", JSON.stringify([...items, ...off.map(({ each }) => each)].filter((each) => each.wait === undefined).map((each) => each.ref)))).map((row) => [row.ref, row]),
  );
  const answer = { you: [], directs: [], team: [] };
  for (const { ref, wait } of [...items, ...off.map(({ each }) => each)]) if (wait !== undefined) rows.set(ref, rowOfWait(wait));
  for (const each of items) if (rows.has(each.ref)) answer[SECTIONS[each.section]].push(askOf(ctx, each, rows.get(each.ref), now));
  // Whether an assistant has been through each one, and why it was left (`asks/looks.js`); a review says nothing of it.
  looksFor(ctx.store, ctx.reader, [...answer.you, ...answer.directs, ...answer.team], { now: ctx.now });
  const put = off.filter(({ each }) => rows.has(each.ref)).map(({ each, until }) => ({ ...askOf(ctx, each, rows.get(each.ref), now), back_at: until }));
  return { ...answer, ...(!pinned && ctx.nextEscalation ? { escalationIn: ctx.nextEscalation - now } : {}), ...(put.length > 0 ? { later: put } : {}), ...backIn(ctx, now), counts: countsOf(found), next: more ? nextOf(last.at, "", { ref: last.ref, section: last.section, late: last.late, left: last.left, now }) : null };
}
