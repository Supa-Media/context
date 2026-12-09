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
 * - `ws.comments.check` `{path, names, resolved?}` → `{served, names: [{name, kind: "person"|"bot"|"tex", ok}]}`:
 *   whether each named person may open the note (`commentReach.js`); `resolved` are the control plane's answers for
 *   handles the gateway had to ask about (`{handle, userId}`), kept so the object knows them next time.
 * - `ws.comments.follow` `{reader, path, mode, thread?}` → `{served, ok}`: `subscribe` | `unsubscribe` | `mute` | `clear`.
 * - `ws.comments.answer` `{reader, path, thread?}` → `{served, answered}`: the reader replied or resolved there.
 * - `ws.comments.read` `{reader, path, thread?}` → `{served, read}`: the reader read the thread (or the whole note's)
 *   in the app; the email digest never mails what was read (`commentEmail.js`). It does not answer the item.
 * - `ws.comments.email` `{reader, enabled?, timeZone?}` → `{served, ok, enabled, timeZone}`: the reader's own email
 *   digest, turned on or off, or (with neither) as it is. Off for everyone until they turn it on.
 * - `ws.comments.maker` `{path, author, fences?}` → `{served, found, ok}`: the gateway's record of who made a note's
 *   mocks (`mockMakers.js`), sent after its own save with the save's signer, never a caller's field: `fences` (each
 *   `{hash, from}`) are new versions of the note's inline mocks; with none, a `.html` note was created by `author`.
 * - `ws.comments.link` `{token}` → `{served, ok, action}`: a one-tap link from a digest's footer
 *   (`commentEmailLinks.js`), checked here: `off`, or `mute` on one thread. Judged by its signature, not a reader.
 */

import { HOMES } from "./api.js";
import { liveRowByPath } from "./rowsByPath.js";
import { commentInbox } from "./commentInbox.js";
import { isPerson, whoKey } from "./commentPings.js";
import { handleSees } from "./commentReach.js";
import commentTagsModule from "../../../../packages/shared/src/commentTags.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";

const { cardMailName } = botFolders;
const { MAX_TAGS } = commentTagsModule;

export const COMMENT_OPS = Object.freeze({ INBOX: "ws.comments.inbox", CHECK: "ws.comments.check", FOLLOW: "ws.comments.follow", ANSWER: "ws.comments.answer", READ: "ws.comments.read", EMAIL: "ws.comments.email", MAKER: "ws.comments.maker" });
/** A digest's one-tap link: no reader, so not judged as a read is (`serve.js` answers it before the judge). */
export const COMMENT_LINK_OP = "ws.comments.link";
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
  const keys = [...new Set(whos.map(whoKey).filter((key) => key !== null))];
  // A signed-in person's own handle is theirs: kept, so a mention of them typed in the app is judged here.
  if (typeof reader?.handle === "string" && typeof reader?.userId === "string") store.commentPings.learn(reader.handle, reader.userId);
  return keys;
}

const noteIdOf = (row) => NOTE_KEY.exec(row?.storageKey ?? "")?.[1] ?? row?.noteId ?? null;

/** `(store, op, fields, judge)` → the answer's JSON, or null for an op that is not a comment call. */
export function serveComments(store, op, fields, judge) {
  if (!OPS.has(op)) return null;
  if (!store.commentPings || store.rows.home() !== HOMES.OBJECT) return { served: false };
  const pings = store.commentPings;
  if (op === COMMENT_OPS.INBOX) {
    const whos = whosOf(store, fields.reader);
    if (whos.length === 0) return { served: true, items: [], counts: { total: 0, unread: 0, overdue: 0 } };
    const filter = FILTERS.has(fields.filter) ? fields.filter : "all";
    return { served: true, ...commentInbox(store, pings, whos, (row) => judge.sees(row), { filter }), subscriptions: subscriptionsOf(store, pings, whos, judge) };
  }
  if (op === COMMENT_OPS.EMAIL) return emailSetting(store, fields);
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
    const names = (Array.isArray(fields.names) ? fields.names : []).slice(0, MAX_TAGS).filter((name) => typeof name === "string");
    return { served: true, found: true, names: names.map((name) => checkName(store, pings, name, row.path)) };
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
    let answered = 0;
    for (const who of whos) answered += pings.answer(who, noteId, thread);
    return { served: true, found: true, answered };
  }
  if (op === COMMENT_OPS.READ) {
    const userId = typeof fields.reader?.userId === "string" ? fields.reader.userId : null;
    if (userId === null || !store.commentEmail) return { served: true, found: true, read: 0 };
    const thread = typeof fields.thread === "string" && fields.thread !== "" ? fields.thread : null;
    let read = 0;
    for (const item of pings.itemsOf(whos)) {
      if (item.noteId !== noteId || (thread !== null && item.thread !== thread)) continue;
      store.commentEmail.rows.read(userId, item.noteId, item.thread, item.at);
      read += 1;
    }
    return { served: true, found: true, read };
  }
  return { served: false };
}

/** The reader's own email digest: turned on or off, or read back. Only a signed-in person, never a bot. */
function emailSetting(store, fields) {
  const userId = typeof fields.reader?.userId === "string" ? fields.reader.userId : null;
  if (!store.commentEmail || userId === null || !USER_ID.test(userId) || (typeof fields.reader?.bot === "string" && fields.reader.bot !== "")) return { served: true, ok: false };
  // Learned here too, so the digest finds this person's items by their handle.
  whosOf(store, fields.reader);
  const rows = store.commentEmail.rows;
  if (typeof fields.enabled !== "boolean") {
    const held = rows.person(userId);
    return { served: true, ok: true, enabled: held?.enabled === 1, timeZone: held?.tz ?? null };
  }
  const set = rows.set(userId, { enabled: fields.enabled, ...(typeof fields.timeZone === "string" ? { timeZone: fields.timeZone } : {}) });
  if (set === null) return { served: true, ok: false };
  if (set.enabled) store.commentEmail.arm();
  return { served: true, ok: true, ...set };
}

/** A digest's one-tap link, checked by its signature and for this workspace: email off, or one thread muted. */
export async function serveCommentLink(store, fields) {
  if (!store.commentEmail || !store.commentPings) return { served: false };
  const link = await store.commentEmail.verifyLink(fields.token);
  if (link === null) return { served: true, ok: false };
  if (link.a === "off") {
    store.commentEmail.rows.set(link.u, { enabled: false });
    return { served: true, ok: true, action: "off" };
  }
  let ok = false;
  for (const who of store.commentPings.handlesOf(link.u)) ok = store.commentPings.follow(who, link.n, { thread: link.t, mode: "mute" }) || ok;
  return { served: true, ok, action: "mute" };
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
 * A bot's comment items, for its check-in (`ws.bots.check`): unanswered ones in notes the reader may open, shaped as
 * the check-in's items were (`kind: "comment"`, with the comment's words), plus `via` and `overdue` for a delegate.
 */
export function botCommentItems(store, bot, sees) {
  if (!store.commentPings) return [];
  const { items } = commentInbox(store, store.commentPings, [bot], (row) => sees(row.path), { filter: "unread" });
  return items.map((item) => ({ kind: "comment", note: item.path, area: null, from: item.from, at: item.at, ask: true, thread: item.thread, text: item.text, ...(item.via ? { via: item.via } : {}), ...(item.overdue ? { overdue: true } : {}) }));
}
