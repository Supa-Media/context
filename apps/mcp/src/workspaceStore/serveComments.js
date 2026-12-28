/**
 * The workspace object's comment calls (projects/doc-collaboration, part 1): a reader's "comments for you" list, a
 * mention check before a comment is written, Subscribe / Unsubscribe / Mute, and an item answered by its holder. Each is
 * judged as a read is (`serve.js` `judgeFor`): the caller's own clearance, over this object's rows and rules.
 *
 * Who the reader is comes from the gateway, from the signed-in session (`reader: {handle, formerNames, userId, bot}`):
 * a person's `@handle` and the handles they had before, and the bot their connection is bound as, if any. Nothing a
 * client types names them. A handle told with its account is kept (`commentPings.js` `learn`), so a mention of that
 * person typed in the app can be judged here later.
 *
 * - `ws.comments.inbox` `{reader, filter?}` → `{served, items, counts, subscriptions}` (`commentInbox.js`); `subscriptions` the paths the reader subscribed to and may open.
 * - `ws.comments.check` `{path, names, resolved?}` → `{served, names: [{name, kind: "person"|"bot"|"tex"|"position", ok}]}`:
 *   whether each named person may open the note (`commentReach.js`); `resolved` are the control plane's answers for
 *   handles the gateway had to ask about (`{handle, userId}`), kept so the object knows them next time.
 * - `ws.comments.follow` `{reader, path, mode, thread?}` → `{served, ok}`: `subscribe` | `unsubscribe` | `mute` | `clear`.
 * - `ws.comments.answer` `{reader, path, thread?}` → `{served, answered}`: the reader replied or resolved there.
 * - `ws.comments.maker` `{path, author, fences?}` → `{served, found, ok}`: the gateway's record of who made a note's
 *   mocks (`mockMakers.js`), sent after its own save with the save's signer, never a caller's field: `fences` (each
 *   `{hash, from}`) are new versions of the note's inline mocks; with none, a `.html` note was created by `author`.
 */

import { HOMES } from "./api.js";
import { liveRowByPath } from "./rowsByPath.js";
import { commentInbox } from "./commentInbox.js";
import { isPerson, whoKey } from "./commentPings.js";
import { isRole } from "./commentRoleKeys.js";
import { askReader, awaits, botOfTag, owes } from "./commentOwed.js";
import { fourMessagesHere } from "./mailRows/switch.js";
import { handleSees, personSees } from "./commentReach.js";
import commentTagsModule from "../../../../packages/shared/src/commentTags.cjs";
import comments from "../../../../packages/shared/src/comments.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";

const { cardMailName } = botFolders;
const { MAX_TAGS } = commentTagsModule;
const { parseComments } = comments;

export const COMMENT_OPS = Object.freeze({ INBOX: "ws.comments.inbox", CHECK: "ws.comments.check", FOLLOW: "ws.comments.follow", ANSWER: "ws.comments.answer", MAKER: "ws.comments.maker" });
const OPS = new Set(Object.values(COMMENT_OPS));
const FILTERS = new Set(["all", "unread", "mentions", "subscribed"]);
const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const isCommentOp = (op) => OPS.has(op);

/** The holders a reader reads as: their handle and former handles, and the bot they are bound as. */
function whosOf(store, reader) {
  const whos = [];
  if (typeof reader?.handle === "string") whos.push(reader.handle);
  if (Array.isArray(reader?.formerNames)) whos.push(...reader.formerNames.filter((name) => typeof name === "string").slice(0, 5));
  if (typeof reader?.bot === "string" && reader.bot !== "") whos.push(reader.bot);
  // A position is read by working it (`positionsOf`), never by a name a reader carries.
  const keys = [...new Set(whos.map(whoKey).filter((key) => key !== null && !isRole(key)))];
  // A signed-in person's own handle is theirs: kept, so a mention of them typed in the app is judged here.
  if (typeof reader?.handle === "string" && typeof reader?.userId === "string") store.commentPings.learn(reader.handle, reader.userId);
  return keys;
}

/** Who a reader is in the org chart: the bot they are bound as, and their account. */
const chartSelf = (reader) => {
  const bot = typeof reader?.bot === "string" ? whoKey(reader.bot) : null;
  return { bot: bot === null || isPerson(bot) || isRole(bot) ? null : bot, userId: typeof reader?.userId === "string" && USER_ID.test(reader.userId) ? reader.userId : null };
};
/** The positions a reader works now, as item holders (`commentRoles.js` `readsAs`). */
const positionsOf = (store, self) => store.commentRoles?.readsAs(self) ?? new Map();

const noteIdOf = (row) => NOTE_KEY.exec(row?.storageKey ?? "")?.[1] ?? row?.noteId ?? null;

/** `(store, op, fields, judge)` → the answer's JSON, or null for an op that is not a comment call. */
export function serveComments(store, op, fields, judge) {
  if (!OPS.has(op)) return null;
  if (!store.commentPings || store.rows.home() !== HOMES.OBJECT) return { served: false };
  const pings = store.commentPings;
  if (op === COMMENT_OPS.INBOX) {
    const whos = whosOf(store, fields.reader);
    if (whos.length === 0) return { served: true, items: [], counts: { total: 0, unread: 0, overdue: 0 } };
    const reads = [...whos, ...positionsOf(store, chartSelf(fields.reader)).keys()];
    const filter = FILTERS.has(fields.filter) ? fields.filter : "all";
    return { served: true, ...commentInbox(store, pings, reads, (row) => judge.sees(row), { filter }), subscriptions: subscriptionsOf(store, pings, whos, judge) };
  }
  const path = typeof fields.path === "string" ? fields.path : "";
  const row = path === "" ? null : liveRowByPath(store.sql, path);
  // A note the caller may not open answers as one that is not there.
  if (row === null || row.kind !== "file" || !judge.sees(row)) return { served: true, found: false };
  // A `.html` or `.csv` note is kept at `files/<noteId><ext>`: its id is on its row.
  const noteId = noteIdOf(row) ?? store.rows.byPath?.(row.path)?.noteId ?? null;
  if (noteId === null) return { served: true, found: false };
  if (op === COMMENT_OPS.MAKER) {
    if (!store.mockMakers) return { served: false };
    const fences = Array.isArray(fields.fences) ? fields.fences : null;
    if (fences === null && !/\.html$/i.test(row.path)) return { served: true, found: true, ok: false };
    const ok = fences === null ? store.mockMakers.file(noteId, fields.author) : store.mockMakers.versions(noteId, fences, fields.author);
    return { served: true, found: true, ok };
  }
  if (op === COMMENT_OPS.CHECK) {
    for (const each of Array.isArray(fields.resolved) ? fields.resolved.slice(0, MAX_TAGS) : []) {
      if (typeof each?.handle === "string" && typeof each?.userId === "string" && USER_ID.test(each.userId)) pings.learn(each.handle, each.userId);
    }
    const names = (Array.isArray(fields.names) ? fields.names : []).slice(0, 2 * MAX_TAGS).filter((name) => typeof name === "string");
    return { served: true, found: true, names: names.map((name) => (isRole(name) ? checkRole(store, name, row.path, judge) : checkName(store, pings, name, row.path))) };
  }
  const whos = whosOf(store, fields.reader);
  if (whos.length === 0) return { served: true, found: true, ok: false };
  if (op === COMMENT_OPS.FOLLOW) {
    const mode = fields.mode === "clear" ? null : fields.mode;
    const thread = typeof fields.thread === "string" ? fields.thread : "";
    // A bound bot follows as itself; a person as their handle.
    const who = typeof fields.reader?.bot === "string" && fields.reader.bot !== "" ? whoKey(fields.reader.bot) : whos.find(isPerson);
    return { served: true, found: true, ok: who != null && pings.follow(who, noteId, { thread, mode }) };
  }
  if (op === COMMENT_OPS.ANSWER) {
    const thread = typeof fields.thread === "string" && fields.thread !== "" ? fields.thread : null;
    // A bot that read a comment and has nothing to say to it: its own item alone, never a person's comment or a newer one.
    if (fields.settledAt !== undefined) {
      const { bot } = chartSelf(fields.reader);
      const own = bot === null || thread === null || !Number.isFinite(fields.settledAt) ? undefined : pings.itemsOf([bot]).find((item) => item.noteId === noteId && item.thread === thread);
      const mine = own !== undefined && own.via === null && !(typeof own.from === "string" && own.from.startsWith("@"));
      return { served: true, found: true, answered: mine ? pings.answer(bot, noteId, thread, fields.settledAt) : 0 };
    }
    let answered = 0;
    // Writing in a thread leaves what its holder still owes there, or has yet to accept (`commentOwed.js`).
    const held = thread === null ? () => false : stillHeld(store, row, noteId, thread);
    for (const who of whos) if (!held(who)) answered += pings.answer(who, noteId, thread);
    // A position's ask is answered in its own thread, so one closed for the whole note leaves it.
    if (thread !== null) {
      const at = Date.now();
      // A bot's connection carries its person's account too, and answers as the bot alone.
      const self = chartSelf(fields.reader);
      const works = [...positionsOf(store, self).keys()];
      for (const who of works.some(held) ? [] : (store.commentRoles?.answered(self.bot === null ? self : { bot: self.bot }, { noteId, thread, at, account: true }) ?? [])) answered += pings.answer(who, noteId, thread, at);
    }
    return { served: true, found: true, answered };
  }
  return { served: false };
}

/** `(who)` → whether something in this thread still waits on them, for themselves or for the person they hold it for. */
function stillHeld(store, row, noteId, thread) {
  if (!fourMessagesHere(store.sql)) return () => false;
  const body = store.objects.get(row.storageKey ?? `notes/${noteId}.md`)?.body;
  const found = body ? parseComments(new TextDecoder().decode(body)).threads.find((each) => each.id === thread) : undefined;
  if (found === undefined) return () => false;
  const state = askReader({ botOf: (tag) => botOfTag(store.areaRoutines?.bots, tag), roles: store.commentRoles ?? null })(found);
  return (who) => {
    const via = store.commentPings.itemsOf([who]).find((item) => item.noteId === noteId && item.thread === thread)?.via ?? null;
    return owes(state, via === null ? [who] : [who, via]) || awaits(state, [who]);
  };
}

const MAX_SUBSCRIPTIONS = 500;

/**
 * The paths of the notes `whos` subscribed to as a whole (a Subscribe row with no thread), for the app's bell: only
 * live notes the reader may open, so a subscription to a note since held back names nothing.
 */
function subscriptionsOf(store, pings, whos, judge) {
  const paths = new Set();
  for (const who of whos) {
    for (const follow of pings.followsBy(who)) {
      if (follow.mode !== "subscribe" || follow.thread !== "" || paths.size >= MAX_SUBSCRIPTIONS) continue;
      const row = store.rows.byNoteId(follow.noteId);
      if (row !== null && typeof row?.path === "string" && judge.sees(row)) paths.add(row.path);
    }
  }
  return [...paths].sort();
}

/** One name of a mention: a bot by its card, Tex, or a person who may or may not open the note. */
function checkName(store, pings, raw, path) {
  const name = String(raw).trim().replace(/^@/, "").toLowerCase();
  if (name === "tex") return { name: `@${name}`, kind: "tex", ok: true };
  const card = store.areaRoutines?.bots?.cardOfMail?.(name) ?? null;
  const mail = card === null ? null : cardMailName(card);
  if (typeof mail === "string" && mail !== "") return { name: `@${name}`, kind: "bot", ok: true };
  const sees = handleSees(store, pings, `@${name}`, path);
  // `unknown`: nobody this object knows by that handle, or a person it cannot judge here; refused all the same.
  return { name: `@${name}`, kind: "person", ok: sees === true, ...(sees === null ? { unknown: true } : {}) };
}

/**
 * A position a comment asks. One the chart does not have, or whose note the writer can't open, is `unknown`: the two
 * read alike. One held by a person who may not open this note is refused, as a mention of that person is.
 */
function checkRole(store, name, path, judge) {
  if (!store.commentRoles?.enabled()) return { name, kind: "position", ok: false, off: true };
  const seat = store.commentRoles.seatOf(name);
  if (seat === null || !seat.path || !judge.sees({ path: seat.path })) return { name, kind: "position", ok: false, unknown: true };
  const ok = seat.kind !== "human" || !seat.actor || personSees(store, seat.actor, path) === true;
  return { name, kind: "position", ok };
}

/**
 * A bot's comment items, for its check-in (`ws.bots.check`): unanswered ones in notes the reader may open, shaped as
 * the check-in's items were (`kind: "comment"`, with the comment's words; `ask` false for another bot's update, which
 * nobody owes anything for, and `expects: "accept"` for an answer to the bot's own ask), plus `via` and `overdue` for a delegate,
 * and `position` for one asked of a position it works; `owedBy` that position's person, when it reads it for them.
 */
export function botCommentItems(store, bot, sees) {
  if (!store.commentPings) return [];
  const self = chartSelf({ bot });
  if (isRole(whoKey(bot))) return [];
  const positions = positionsOf(store, self);
  const { items } = commentInbox(store, store.commentPings, [bot, ...positions.keys()], (row) => sees(row.path), { filter: "unread" });
  return items.map((item) => ({ kind: "comment", note: item.path, area: null, from: item.from, at: item.at, ask: item.expects !== null || isPerson(item.from ?? ""), ...(item.expects === "accept" ? { expects: "accept" } : {}), thread: item.thread, text: item.text, ...(item.via ? { via: item.via } : {}), ...(item.overdue ? { overdue: true } : {}), ...(item.position ? { position: item.position } : {}), ...(positions.get(`role:${item.position}`) ? { owedBy: positions.get(`role:${item.position}`) } : {}) }));
}
