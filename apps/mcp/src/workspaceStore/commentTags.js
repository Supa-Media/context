/**
 * Every comment reaches someone (Seyi, 2026-12-02: "tagging a bot in a note comment should reach that bot";
 * projects/doc-collaboration, part 1, signed off 2026-12-03: people too). Comments live in the note's own text
 * (`packages/shared/src/comments.cjs`), however they were written: the app's margin through the live editor, an
 * agent's `write { action: "comment" }`, or by hand. Each lands here as a saved note, so this is the one place that
 * sees all of them, the way `botMail.js` sees every mail line.
 *
 * After each saved note it reads the note's comment threads and takes each comment it has not seen before. Who it is
 * for is decided in `commentRecipients.js` (a person or bot it tags, the note's owner on a new thread, the thread's
 * earlier writers, the note's subscribers), and each gets one item per thread in `ws_comment_pings`
 * (`commentPings.js`). A bot it tags (`packages/shared/src/commentTags.cjs`, by the mail name its card signs,
 * `botDirectory.js`) is also told through its webhook when one is saved: the control plane is told
 * (`POST /gateway/bots/mail`, type `comment`, with the comment's key so a retry is recognised) and calls it.
 *
 * A position it asks (`@role:pos-3`, `commentRoles.js`) gets one item and one obligation, held by the position, and the
 * bot working that position now is the one called.
 *
 * Where the four messages are on (`commentOwed.js`), a comment is read as what it does: a tag asks, a reply by whoever was
 * asked is the answer and reaches whoever asked, where it stays unread until they resolve the thread, thank them or ask
 * again, and any other comment is an update that calls no bot.
 *
 * Nothing kept carries the comment's words: items keep the note id, thread, who and when, and a reader's list reads
 * the words out of the note for a reader allowed to see that note (`commentInbox.js`).
 *
 * What it keeps: per note, the time of the newest comment it has taken and the comments at that time, so a later save
 * of the same note or an edit elsewhere in it tells nobody again; and per comment, the names it has told, so an edit
 * that adds a tag tells only the name added. A note it has never seen tells only of comments from the last hour, so a
 * note moved in or first saved here with old threads wakes nobody. A comment never tells its own author, Tex is never
 * told this way (it answers `@Tex` in the editor), and a sealed note says nothing.
 */

import comments from "../../../../packages/shared/src/comments.cjs";
import commentTagsModule from "../../../../packages/shared/src/commentTags.cjs";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import mockPins from "../../../../packages/shared/src/mockPins.cjs";
import htmlMocks from "../../../../packages/shared/src/htmlMocks.cjs";
import { dueOf } from "./docAskLines.js";
import { isRole } from "./commentRoleKeys.js";
import { isPerson } from "./commentPings.js";
import { authorKey, recipientsFor } from "./commentRecipients.js";
import { askReader, awaits, botOfTag as botNamed, owes, syncPeople } from "./commentOwed.js";
import { fourMessagesHere } from "./mailRows/switch.js";

const { parseComments } = comments;
const { commentTags, commentRoles } = commentTagsModule;
const { mailJoinName } = areaBots;

const WHO = /^@?[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/;
const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
/** A comment older than this, in a note seen here for the first time, is not news. */
export const FIRST_SEEN_FRESH_MS = 60 * 60 * 1000;
/** Items made from one save at most: a pasted block of old threads tells a few, not hundreds. */
const MAX_TOLD_PER_SAVE = 20;
/** Paths of one tree change looked at: a move of thousands of notes is not read through for comments. */
const MAX_TREE_PATHS = 200;
/** Comments of one note read per save, newest last: a note with thousands of comments is read for its newest. */
const MAX_COMMENTS_READ = 300;
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_comment_tags (note_id TEXT PRIMARY KEY, last_at TEXT NOT NULL, at_last TEXT NOT NULL)",
  // The tags each comment has told, by its key, so an edit that adds a name tells only that name.
  "CREATE TABLE IF NOT EXISTS ws_comment_told (note_id TEXT NOT NULL, comment_key TEXT NOT NULL, names TEXT NOT NULL, PRIMARY KEY (note_id, comment_key))",
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
/** Who an ask is of (`@ada`, `grok-bot`, `role:pos-3`), as a comment tags them. */
const tagOf = (who) => who.replace(/^@/, "");
/** A comment's key, `<thread>|<author>|<at>`: what a webhook retry and an edit are recognised by. */
export const keyOf = (thread, event) => `${thread}|${event.author}|${event.at}`;

/**
 * `{noted(key, change), treeChanged(change), drain()}`, like `botMailWatch`: `noted` is the object's `onPut` and only
 * remembers which notes changed; `drain` reads them once the write has landed.
 *
 * `reach` answers whether a person may open a path (`commentReach.js`; null is no), a note's owner (a person, or a bot
 * its `owner:` names, found with the `botOf` it is handed) and a person's delegate; without it no person is told, only bots.
 *
 * `roles` (`commentRoles.js`) is who works each position; without it a comment asks none.
 *
 * `alert` hears of each person told, and whether they had written in the thread (`phoneAlertWatch.js`).
 *
 * @param {any} sql
 * `makers` (`mockMakers.js`) says who made a mock, so a comment pinned on one reaches its maker too.
 *
 * @param {{rows: any, objects: any, bots: () => any, pings: any, roles?: any, makers?: {of: (noteId: string, embed: string) => string | null} | null, reach?: {sees: (who: string, path: string) => boolean | null, owner: (path: string, botOf: (tag: string) => string | null) => string[] | string | null, delegateOf: (who: string) => string | null} | null, tell: (message: {type: "comment", bot: string, area: string, note: string, from: string, thread: string, comment: string}) => void, defer?: (work: () => void) => void, now?: () => number}} deps
 */
export function commentTagWatch(sql, { rows, objects, bots, pings, roles = null, makers = null, reach = null, tell, alert = () => {}, defer = (work) => queueMicrotask(work), now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  const pending = new Set();
  let scheduled = false;

  const botOfTag = (tag) => botNamed(bots(), tag);

  function toldOf(noteId, key) {
    const row = all(sql.exec("SELECT names FROM ws_comment_told WHERE note_id = ? AND comment_key = ?", noteId, key))[0];
    if (row === undefined) return null;
    try {
      const names = JSON.parse(row.names);
      return Array.isArray(names) ? names : [];
    } catch {
      return [];
    }
  }
  const keepTold = (noteId, key, names) =>
    sql.exec(
      "INSERT INTO ws_comment_told (note_id, comment_key, names) VALUES (?, ?, ?) ON CONFLICT(note_id, comment_key) DO UPDATE SET names = excluded.names",
      noteId,
      key,
      JSON.stringify([...new Set(names)].slice(0, 40)),
    );

  /** One item kept for `who`; a bot is also told of a mention by its webhook, unless `called` has it for this comment. */
  function deliver(who, { reason, via }, { noteId, path, thread, key, event, called, writers = [] }) {
    const parsed = Date.parse(event.at);
    const at = Number.isFinite(parsed) ? parsed : now();
    const wrote = String(event.author ?? "");
    pings.ping({ who, noteId, thread, commentKey: key, from: wrote.slice(0, 80), at, reason, via });
    if (isPerson(who)) return void alert({ who, noteId, thread, at, reason, wrote: writers.includes(who) });
    if (isRole(who) && reason === "mention") roles.asked(who, { noteId, thread, at: Math.min(at, now()), due: dueOf(event.text, now()) });
    // An answer calls the bot that asked as a tag does: it is theirs to accept.
    if (reason !== "mention" && reason !== "answer") return;
    const bot = isRole(who) ? roles.botFor(who) : who;
    if (bot === null || called.has(bot) || (isRole(who) && botOfTag(bot) === null)) return;
    called.add(bot);
    // Who, as the control plane takes a sender (`@seyi`, `Claude`); an agent's longer name as its mail name.
    const from = WHO.test(wrote) ? wrote : mailJoinName(wrote);
    // The comment's words ride along; `hookClearance.js` drops them unless the bot reads the note (GB-276).
    const words = typeof event.text === "string" && event.text.trim() !== "" ? { text: event.text } : {};
    tell({ type: "comment", bot, area: "", note: path, from, thread, comment: key, ...words });
  }

  /**
   * Who made the mock a pin is on, as its signer was recorded: an inline mock by the hash of the HTML the pin was made
   * on (a pin keeps its `inline:N` when mocks are renumbered, its hash never changes), an attached `.html` artifact by
   * that file's own note. Null where nothing was recorded.
   */
  function makerOf(noteId, notePath, pin) {
    if (makers === null) return null;
    if (/^inline:\d+$/.test(pin.embed)) return makers.of(noteId, `html:${pin.hash}`);
    const target = htmlMocks.embedPath(notePath, pin.embed);
    const fileId = target === null ? null : rows.byPath?.(target)?.noteId;
    return typeof fileId === "string" && fileId !== "" ? makers.of(fileId, "file") : null;
  }

  function check(noteId) {
    const row = rows.byNoteId(noteId);
    if (typeof row?.path !== "string") return;
    const object = objects.get(`notes/${noteId}.md`);
    if (!object?.body) return;
    const text = new TextDecoder().decode(object.body);
    const threads = text.includes("```comments") ? parseComments(text).threads : [];
    // A thread taken out of the note asks nobody any more.
    for (const gone of roles?.openIn(noteId) ?? []) {
      if (threads.some((thread) => thread.id === gone)) continue;
      roles.resolved(noteId, gone, now());
      pings.resolved(noteId, gone, now());
    }
    if (threads.length === 0) return;
    const four = fourMessagesHere(sql);
    const said = [];
    for (const thread of threads) {
      thread.events.forEach((event, index) => {
        if (typeof event.at !== "string") return;
        if (event.kind === "comment") said.push({ thread, event, index, key: keyOf(thread.id, event) });
        else if (event.kind === "resolved" || (four && event.kind === "reopened")) said.push({ thread, event, index, key: `${keyOf(thread.id, event)}|${event.kind}` });
      });
    }
    if (said.length === 0) return;
    said.sort((a, b) => (a.event.at < b.event.at ? -1 : a.event.at > b.event.at ? 1 : 0));
    // A comment dated later than now (a clock running fast, a typed future date) never moves the stored time past now:
    // every real comment after it would read as old and tell nobody.
    const newestRaw = said[said.length - 1].event.at;
    const newestAt = Date.parse(newestRaw) > now() ? new Date(now()).toISOString() : newestRaw;
    const seen = all(sql.exec("SELECT last_at, at_last FROM ws_comment_tags WHERE note_id = ?", noteId))[0] ?? null;
    let toldAtLast = [];
    try {
      toldAtLast = seen === null ? [] : JSON.parse(seen.at_last);
    } catch {
      toldAtLast = [];
    }
    const isFresh = ({ event, key }) => {
      const parsed = Date.parse(event.at);
      const recent = parsed >= now() - FIRST_SEEN_FRESH_MS;
      if (seen === null) return recent;
      // A comment this note has not told before, dated within the hour or later than now, is news whatever the stored time
      // says: a clock running fast, or an offline edit synced after a later save.
      if (recent && toldOf(noteId, key) === null) return true;
      if (event.at > seen.last_at) return !(parsed > now());
      return event.at === seen.last_at && !toldAtLast.includes(key);
    };
    const freshness = new Map(said.map((item) => [item.key, isFresh(item)]));
    const atLast = said.filter(({ event }) => event.at === newestAt).map(({ key }) => key);
    if (seen === null || newestAt >= seen.last_at) {
      const keep = seen !== null && newestAt === seen.last_at ? [...new Set([...toldAtLast, ...atLast])] : atLast;
      sql.exec(
        "INSERT INTO ws_comment_tags (note_id, last_at, at_last) VALUES (?, ?, ?) ON CONFLICT(note_id) DO UPDATE SET last_at = excluded.last_at, at_last = excluded.at_last",
        noteId,
        newestAt,
        JSON.stringify(keep.slice(-50)),
      );
    }
    // Pinned threads, by id, with the mock each is on.
    const pinned = text.includes("@ pin ") ? new Map(mockPins.parsePins(text).map((pin) => [pin.thread.id, pin])) : new Map();
    const follows = pings.followsOf(noteId);
    const sees = (who) => (reach === null ? null : reach.sees(who, row.path));
    const delegateOf = (who) => (reach === null ? null : reach.delegateOf(who));
    const route = (fields) => recipientsFor({ ...fields, own: roles?.ownOf(authorKey(fields.author, botOfTag)), follows, botOf: botOfTag, sees, delegateOf }).to;
    const asksAfter = askReader({ botOf: botOfTag, roles });
    // "Needs you" follows the thread as it stands now, whichever of its lines is being taken.
    const synced = new Set();
    const sync = (thread) => {
      if (!four || synced.has(thread.id)) return;
      synced.add(thread.id);
      syncPeople(sql, { noteId, thread: thread.id, state: asksAfter(thread), opens: sees, delegateOf, now: now() });
    };
    let told = 0;
    const send = (to, where) => {
      for (const [who, why] of to) {
        if (told >= MAX_TOLD_PER_SAVE) {
          // The rest of this save tells nobody, and the note's last_at has already moved past them: said, by note id only.
          console.log(JSON.stringify({ event: "comment_items_capped", noteId, told }));
          return false;
        }
        deliver(who, why, where);
        told += 1;
      }
      return true;
    };
    for (const item of said.slice(-MAX_COMMENTS_READ)) {
      const { thread, event, index, key } = item;
      const fresh = freshness.get(key) === true;
      const at = Date.parse(event.at) || now();
      if (event.kind === "resolved") {
        // Recorded as seen, so the answer for it is news once, like a comment's.
        if (fresh) {
          pings.resolved(noteId, thread.id, at);
          roles?.resolved(noteId, thread.id, Math.min(at, now()));
        }
        keepTold(noteId, key, []);
        if (fresh) sync(thread);
        continue;
      }
      const where = { noteId, path: row.path, thread: thread.id, key, event, called: new Set([authorKey(event.author, botOfTag)]) };
      const state = four && fresh ? asksAfter(thread, index) : null;
      if (event.kind === "reopened") {
        keepTold(noteId, key, []);
        if (!fresh) continue;
        sync(thread);
        if (!send(route({ author: event.author, first: false, tags: state.last.again.map(tagOf), earlier: [], holders: [], owner: null, thread: thread.id }), where)) return;
        continue;
      }
      // A position nobody here has is no tag, so the comment still reaches the note's owner.
      const asked = roles === null ? [] : commentRoles(event.text).map((tag) => roles.whoOf(tag)).filter((who) => who !== null);
      const tags = [...new Set([...commentTags(event.text), ...asked])];
      const before = toldOf(noteId, key);
      if (!fresh) {
        // An old comment tells nobody again; one seen before that now tags somebody new (edited in) tells only them.
        if (before === null) {
          keepTold(noteId, key, tags);
          continue;
        }
        const added = tags.filter((tag) => !before.includes(tag));
        if (added.length === 0) continue;
        keepTold(noteId, key, [...before, ...added]);
        sync(thread);
        if (!send(route({ author: event.author, first: false, tags: added, earlier: [], holders: [], owner: null, thread: thread.id }), where)) return;
        continue;
      }
      keepTold(noteId, key, tags);
      sync(thread);
      // Writing in the thread answers the writer's own item there: not what they still owe, having only asked somebody
      // else, nor an answer they have yet to accept.
      const self = authorKey(event.author, botOfTag);
      if (self !== null) {
        const kept = state === null ? null : (roles?.whileOff() ?? null);
        const works = state === null ? [] : [...((kept ?? roles)?.ownOf(self).works ?? [])];
        const standing = kept === null ? state : askReader({ botOf: botOfTag, roles: kept })(thread, index);
        if (state === null || !(owes(state, [self]) || awaits(state, [self]))) pings.answer(self, noteId, thread.id, at);
        if (standing === null || !owes(standing, works)) for (const who of roles?.answered(self, { noteId, thread: thread.id, at }) ?? []) pings.answer(who, noteId, thread.id, at);
      }
      // The writer's own comment is listed for them, already answered (never unread, emailed or sent to a webhook), so
      // the person who pinned a comment on a mock can see in Agent Mail that it arrived (Seyi, 2026-12-05).
      // Only where that person may open the note: the author line is note text, written by whoever may save the note,
      // and `own` is the one path here that makes an item rather than updating one, so it is filtered exactly as
      // `recipientsFor` filters every other recipient. An item its person never sees would still count against the
      // few hundred their list keeps.
      if (self !== null && (!isPerson(self) || sees(self) === true)) {
        pings.own({ who: self, noteId, thread: thread.id, commentKey: key, from: String(event.author ?? "").slice(0, 80), at });
      }
      const prior = thread.events.slice(0, index).filter((each) => each.kind === "comment");
      const earlier = prior.map((each) => authorKey(each.author, botOfTag)).filter((who) => who !== null);
      const first = prior.length === 0;
      // An answer goes to whoever asked, tagged or not; plain thanks ask nobody; and whoever asked, writing again with no
      // tag, asks the same ones again.
      const answered = state?.last.answers ?? [];
      const asks = state === null ? tags : state.last.thanks ? [] : [...tags.filter((tag) => !answered.includes(botOfTag(tag) ?? `@${tag}`)), ...state.last.again.map(tagOf)];
      // The owner hears of a new thread, and of every comment that tags nobody (agent mail v2 change 6: "Untagged
      // comments on a note reach its owner"), unless they muted the thread or unsubscribed from the note.
      const owner = (first || asks.length === 0) && reach !== null ? reach.owner(row.path, botOfTag) : null;
      // A comment pinned on a mock reaches who made it, on the owner's terms (projects/mock-comments-in-mail).
      const maker = (first || asks.length === 0) && pinned.has(thread.id) ? makerOf(noteId, row.path, pinned.get(thread.id)) : null;
      const to = route({ author: event.author, first, tags: asks, earlier, holders: pings.holders(noteId, thread.id), owner, maker, thread: thread.id });
      for (const who of answered) if (who !== self && (!isPerson(who) || sees(who) === true)) to.set(who, { reason: "answer", via: null });
      if (!send(to, { ...where, writers: earlier })) return;
    }
  }

  function drain() {
    scheduled = false;
    const ids = [...pending];
    pending.clear();
    for (const noteId of ids) {
      try {
        check(noteId);
      } catch {
        // Telling someone never fails a save. Logged by note id only: no words, no error text.
        console.log(JSON.stringify({ event: "comment_watch_failed", noteId }));
      }
    }
  }

  function queue(noteId) {
    pending.add(noteId);
    if (!scheduled) {
      scheduled = true;
      defer(drain);
    }
  }

  return {
    noted(key, change) {
      const match = typeof key === "string" ? NOTE_KEY.exec(key) : null;
      if (match === null || change?.changed !== true) return;
      queue(match[1]);
    },
    /**
     * The object's `onTreeChange`: a new note's bytes land before its row (`createNote.js`), so a note with no row when
     * it was saved is checked again when its row lands. Only notes not seen here yet: a note that moved is no news.
     */
    treeChanged(change) {
      if (!Array.isArray(change?.paths)) return;
      for (const path of change.paths.slice(0, MAX_TREE_PATHS)) {
        const noteId = rows.byPath?.(path)?.noteId;
        if (typeof noteId !== "string" || noteId === "") continue;
        if (all(sql.exec("SELECT 1 AS seen FROM ws_comment_tags WHERE note_id = ?", noteId)).length > 0) continue;
        queue(noteId);
      }
    },
    drain,
  };
}

/**
 * Comment items the bots' queue held before comments had their own (context#183 kept them in `ws_bot_inbox`, now `ws_bot_asks`, kind
 * `comment`), moved once into `ws_comment_pings` and taken out of the bots' queue, so no tag is listed twice. Marked
 * done in the pings' own meta; a second run moves nothing.
 */
export function moveBotCommentItems(sql, pings) {
  if (pings.getMeta("bot_items_moved") !== null) return 0;
  let moved = 0;
  // The queue was one row per note (`ws_bot_inbox`) and is one per thread since agent mail v2 (`ws_bot_asks`): both.
  for (const table of ["ws_bot_inbox", "ws_bot_asks"]) {
    try {
      const held = all(sql.exec(`SELECT * FROM ${table} WHERE kind = 'comment'`));
      for (const row of held) {
        if (typeof row.note_id === "string" && row.note_id !== "" && typeof row.thread === "string" && row.thread !== "") {
          if (pings.ping({ who: row.bot, noteId: row.note_id, thread: row.thread, commentKey: `${row.thread}|${row.sender ?? ""}|moved`, from: row.sender ?? null, at: Number(row.at), reason: "mention" })) moved += 1;
        }
      }
      sql.exec(`DELETE FROM ${table} WHERE kind = 'comment'`);
    } catch {
      // No bots' queue here yet: nothing to move.
    }
  }
  pings.setMeta("bot_items_moved", String(moved));
  return moved;
}

/** Words of a comment a list shows at most; the reader opens the whole thread in the note (`commentInbox.js`). */
export const TAG_WORDS_SHOWN = 500;
