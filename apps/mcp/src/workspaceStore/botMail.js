/**
 * Mail for a bot that holds an area, noticed where the note is saved (`docs/decisions/app-and-console/area-bots.md`,
 * decided by Dev2 2026-11-25: "A, plus the workspace noticing mail itself").
 *
 * An area's mail is one note per sender under `<area>/mail/`. However a line lands there (the app's mail box, an AI
 * client's `write { action: "mail" }`, typed by hand), the note is saved in this object, so this is the one place
 * that sees all of them. After each saved note it checks:
 *
 *   - the note sits in an area's `mail/` folder;
 *   - its newest mail line is one it has not told about before (kept per note in `ws_bot_mail`, so an edit
 *     elsewhere in the note, or the same text saved again, tells nobody);
 *   - the area's `about.md` names a bot to tell: its owner when that is not a person (`@handle`), or else its one
 *     delegate (the owner, 2026-11-25: "1 delegate per area"; `helper` is the delegate's old name), never Tex,
 *     who reads its mail another way;
 *   - or the note sits in a bot's own `bots/<bot>/mail/`, whose card (`bots/<bot>/about.md`) names the bot;
 *   - the line is not the bot's own reply.
 *
 * A bot's answer in a routine's own note (`<area>/routines/…`) is counted too, and tells nobody: it marks that
 * routine answered and adds what the bot used (`checkRoutine`).
 *
 * And the bot's person lets it work here, with this area's share of its week not yet spent (`areaRoutines.js`); the
 * `[used N%]` its own lines say are counted on the way.
 *
 * A new note's bytes land before its row (`createNote.js` puts them, then adopts the row; a deferred create gets its
 * row from the control plane later), so a note with no row yet is checked again when its row lands (`treeChanged`):
 * the first line of a new mail note, a new sender's or Refresh's, is told like any other (Dev2, 2026-11-25: "the
 * refresh didnt work"). Only a line from the last hour is told that way, so a move that brings old mail along
 * wakes nobody.
 *
 * Then it tells the control plane (`POST /gateway/bots/mail`), which calls the bot's webhook if one is saved and
 * does nothing otherwise. What it sends: the area, the note's path, the bot's name and who wrote. Never the message;
 * the bot reads that through its own connection, at its own clearance.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import fileKinds from "../../../../packages/shared/src/fileKinds.cjs";
import { mailRoute } from "./mailRoute.js";
import { botDirectory } from "./botDirectory.js";
import { askUntil } from "./askUntil.js";
import { deliveredKind } from "../mail/kinds.js";
import { isArchivedPath } from "../mail/archive.js";

const { parseMail, SILENT_KINDS } = mail;
const { mailJoinName } = areaBots;
const { isNotePath } = fileKinds;

const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
/** A line older than this, noticed only because its note's row landed or moved, is not news. */
const ROW_LANDED_FRESH_MS = 60 * 60 * 1000;
const SCHEMA = ["CREATE TABLE IF NOT EXISTS ws_bot_mail (note_id TEXT PRIMARY KEY, last TEXT NOT NULL)"];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The area a mail note belongs to, or null: `areas/finance/mail/seyi.md` → `areas/finance`. */
export function areaOfMailNote(path) {
  // Archived mail (`mail/archive.js`) is a record: it wakes nobody, and nothing waits on it.
  if (typeof path !== "string" || !isNotePath(path) || isArchivedPath(path)) return null;
  const match = /^(.+)\/mail\/[^/]+$/.exec(path);
  return match === null ? helperOfNote(path) : match[1];
}

/**
 * The bot folder a helper's note reports to, or null: `bots/grok-bot/helpers/2026-11-27-search.md` → `bots/grok-bot`.
 * A helper a bot started (`tools/notes/botHelpers.js`) writes its progress and its mail with its bot there, so its
 * lines wake the bot like any mail in `bots/<bot>/mail/`. Only a bot's own folder: an area's `helpers/` is not mail.
 */
export function helperOfNote(path) {
  // `bots/<bot>/helpers/` or, in an owner's folder, `bots/<owner>/<bot>/helpers/` (bots grouped by owner, 2026-11-28).
  const match = typeof path === "string" && !isArchivedPath(path) ? /^((?:.+\/)?bots\/(?:[a-z0-9][a-z0-9_.-]{0,39}\/)?[a-z0-9][a-z0-9-]{0,39})\/helpers\/[^/]+$/.exec(path) : null;
  return match === null || !isNotePath(path) ? null : match[1];
}

/** The bot an area's `about.md` props say answers its mail: a bot owner, else a person owner's delegate; or null. */
export function botOfArea(propsJson) {
  let properties;
  try {
    properties = JSON.parse(propsJson ?? "null")?.properties ?? {};
  } catch {
    return null;
  }
  const word = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
  // A bot's own folder, `bots/<bot>/`, is mail to that bot outside any area: its card names it (the owner, 2026-11-25).
  if (word(properties.bot) !== null && word(properties.holder) !== null && word(properties.owner) === null) {
    const holder = word(properties.holder);
    return holder.startsWith("@") || holder.toLowerCase() === "tex" ? null : holder;
  }
  const owner = word(properties.owner);
  if (owner === null) return null;
  const bot = owner.startsWith("@") ? word(properties.delegate) ?? word(properties.helper) : owner;
  if (bot === null || bot.startsWith("@") || bot.toLowerCase() === "tex") return null;
  return bot;
}

/**
 * A bot's own folder (`bots/<bot>/`) names the bot by the folder, not by its card's `holder:` words: a card may say
 * "Tex Quality · Tex reply quality", and its webhook is saved under `tex-quality`, so the words' name would reach no
 * webhook (Dev2, 2026-11-26: "whenever I send the refresh message its like the bot never gets it"). Null for an area.
 */
export function cardFolderBot(area, propsJson) {
  let properties;
  try {
    properties = JSON.parse(propsJson ?? "null")?.properties ?? {};
  } catch {
    return null;
  }
  const said = (value) => typeof value === "string" && value.trim() !== "";
  if (!said(properties.bot) || !said(properties.holder) || said(properties.owner)) return null;
  // Its card's `mail_name:` where it has one (Shyoh's Muse, `bots/shyoh/muse/`, signs `muse-shyoh`), else its folder's.
  const slug = mailJoinName(said(properties.mail_name) ? properties.mail_name : area.slice(area.lastIndexOf("/") + 1));
  return /[a-z0-9]/.test(slug) ? slug : null;
}

/**
 * `{noted(key, change), drain()}`. `noted` is the object's `onPut` and only remembers which notes changed, since it
 * runs inside the write; `drain` reads them once the write has landed and hands each new line to `tell`.
 *
 * @param {any} sql
 * @param {{rows: any, objects: any, facts: any, tell: (message: {bot: string, area: string, note: string, from: string}) => void, defer?: (work: () => void) => void}} deps
 */
export function botMailWatch(sql, { rows, objects, facts, tell, routines = null, findAreasRoot = () => routines?.areasRoot?.() ?? null, defer = (work) => queueMicrotask(work), now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  // The seat each sender writes from, so a reply reaches whoever holds the asking seat now (`mailRoute.js`).
  // The bot cards, so a holder line reaches the mail name its card says (`botDirectory.js`).
  const bots = routines?.bots ?? botDirectory({ rows, facts, areasRoot: findAreasRoot, now });
  const route = mailRoute(sql, { rows, facts, areasRoot: findAreasRoot, holderOf: botOfArea, mailOf: bots.mailOf, isBotMail: (name) => bots.cardOfMail(name) !== null });
  // An ask that links a task note closes when that note is saved finished (`askUntil.js`).
  const until = askUntil(sql, { facts, inbox: () => routines?.inbox ?? null, now });
  const pending = new Map(); // noteId → whether only a fresh line may be told (its row landed, its bytes did not change)
  let scheduled = false;

  /**
   * A routine's own note, where a bot answers the routine it was sent ("read the note it names"): its lines mark that
   * routine answered and count what the bot used, and tell nobody, since the routine went to that bot.
   */
  function checkRoutine(noteId, path) {
    const area = routines?.areaOfRoutine?.(path) ?? null;
    if (area === null) return;
    const about = facts.props({ paths: [`${area}/about.md`] }, () => true).props?.[0];
    const holder = botOfArea(about?.props);
    if (holder === null || about?.sealed) return;
    routines.recordMail(noteId, area, holder, path);
  }

  function check(noteId, onlyFresh) {
    const row = rows.byNoteId(noteId);
    const area = areaOfMailNote(row?.path);
    if (area === null) {
      if (typeof row?.path === "string" && row.path.includes("/routines/")) checkRoutine(noteId, row.path);
      if (typeof row?.path === "string") until.changed(row.path);
      return;
    }
    const object = objects.get(`notes/${noteId}.md`);
    if (!object?.body) return;
    const text = new TextDecoder().decode(object.body);
    const lines = parseMail(text).events.filter((event) => event.kind === "mail");
    const newest = lines[lines.length - 1];
    // The thread the line is in and its opener's topic, for the bot's webhook (`projects/mail-threading`, draft 3 §1).
    const threadOf = (line) => ({ thread: line.thread, ...(() => {
      const topic = lines.find((event) => event.thread === line.thread && event.replyTo === null)?.topic;
      return typeof topic === "string" ? { topic } : {};
    })() });
    if (newest === undefined) return;
    const mark = `${newest.at}|${newest.from}`;
    const seen = all(sql.exec("SELECT last FROM ws_bot_mail WHERE note_id = ?", noteId))[0]?.last ?? null;
    if (seen === mark) return;
    sql.exec("INSERT INTO ws_bot_mail (note_id, last) VALUES (?, ?) ON CONFLICT(note_id) DO UPDATE SET last = excluded.last", noteId, mark);
    // A save that took lines out (the mail archive, `mail/archive.js`, or an edit by hand) leaves an older line newest:
    // it was told about when it landed, so it is told again to nobody.
    const seenAt = seen === null ? Number.NaN : Date.parse(seen.slice(0, seen.indexOf("|")));
    if (Number.isFinite(seenAt) && Date.parse(newest.at) < seenAt) return;
    if (onlyFresh && !(Date.parse(newest.at) >= now() - ROW_LANDED_FRESH_MS)) return;
    const about = facts.props({ paths: [`${area}/about.md`] }, () => true).props?.[0];
    if (about?.sealed) return;
    const holder = botOfArea(about?.props);
    const folderBot = holder === null ? null : cardFolderBot(area, about?.props);
    // A helper's note wakes only the bot whose own folder it is in, never an area's bot.
    if (folderBot === null && helperOfNote(row.path) !== null) return;
    // The bot that holds this folder, or null where a person holds it with no delegate bot.
    const bot = holder === null ? null : (folderBot ?? bots.mailOf(holder));
    const writer = newest.from.toLowerCase();
    const at = Date.parse(newest.at);
    // An interrupt is an ask that must be read now (`mail/kinds.js`).
    const ask = deliveredKind(newest.mailKind) === "ask";
    // Whom the line went to, for Billy's request rule (`botEvents.js`): one named reader, or everyone.
    const addressed = typeof newest.to === "string" && newest.to !== "" && newest.to !== mail.EVERYONE ? "one" : "everyone";
    if (bot !== null) {
      // What the bot said it used, and the routines it answered (`areaRoutines.js`).
      routines?.recordMail(noteId, area, folderBot ?? holder);
      // Its own newest line here answers what waited for it in this note (`botInbox.js`).
      const answered = lines.filter((event) => event.from.toLowerCase() === bot).pop();
      if (answered !== undefined) {
        routines?.inbox?.clear(bot, { noteId, note: row.path }, Date.parse(answered.at));
        // A bot writing its own line is reached: it counts as checking in (`botInbox.js` `seen`).
        routines?.inbox?.seen?.(bot, Date.parse(answered.at));
      }
    }
    // Any writer's line answers what waited for it here, wherever the note sits (a reply in another seat's mail).
    if (writer !== bot) routines?.inbox?.clear(writer, { noteId, note: row.path }, at);
    // A close line drops the asks waiting in its thread, by the bot or anyone (`botInbox.js` `closeThread`).
    if (newest.mailKind === "close") routines?.inbox?.closeThread?.({ noteId, note: row.path }, newest.thread, at);
    // An ack, a close or a new topic wakes nobody and is nobody's to answer (draft 3 §1): it only cleared the writer's.
    if (SILENT_KINDS.includes(newest.mailKind)) return;
    // The seat this line was written from, kept so a reply later reaches whoever holds it then (`mailRoute.js`). A
    // bot's own folder is mail to that bot, not a seat: only its correspondents' seats are kept there.
    if (folderBot === null || writer !== bot) route.record(noteId, writer, route.seatOf(writer, folderBot === null ? area : null, bot));
    // A helper's note is never an ask: its lines reach the bot (`tell`), and the inbox refuses them (`isOwedAsk`).
    const helper = helperOfNote(row.path) !== null;
    // The other end of the conversation hears it too: the seat that asked, as whoever holds it now (Dev, 2026-11-28).
    for (const other of route.recipients(noteId, lines, { from: writer, to: newest.to }, bot)) {
      routines?.inbox?.add({ bot: other, noteId, note: row.path, kind: "mail", area, from: newest.from, at, ask, addressed, thread: newest.thread });
      if (ask && !helper) until.keep({ bot: other, noteId, note: row.path, text: newest.text, at });
      tell({ bot: other, area, note: row.path, from: newest.from, ...threadOf(newest) });
    }
    if (bot === null || writer === bot) return;
    // An area whose share of the bot's week is spent is held: the mail stays in the note, and the bot finds it there
    // (`docs/decisions/app-and-console/area-routines.md`).
    const found = routines?.budget(area) ?? null;
    if (found !== null && routines.spent(found)) return;
    // Kept for a bot that checks in, whether or not a webhook takes it; never the message.
    routines?.inbox?.add({ bot, noteId, note: row.path, kind: "mail", area, from: newest.from, at, ask, addressed, thread: newest.thread });
    if (ask && !helper) until.keep({ bot, noteId, note: row.path, text: newest.text, at });
    tell({ bot, area, note: row.path, from: newest.from, ...threadOf(newest) });
  }

  function drain() {
    scheduled = false;
    const ids = [...pending];
    pending.clear();
    for (const [noteId, onlyFresh] of ids) {
      try {
        check(noteId, onlyFresh);
      } catch {
        // Telling a bot never fails a save.
      }
    }
  }

  function queue(noteId, onlyFresh) {
    pending.set(noteId, (pending.get(noteId) ?? true) && onlyFresh);
    if (!scheduled) {
      scheduled = true;
      defer(drain);
    }
  }

  return {
    /**
     * The one area `bot` holds, or null when it holds none or several: the seat its mail is kept under. `sees` is the
     * asking reader's clearance, so an area it may not see counts as none.
     */
    seatOf(bot, sees) {
      const held = route.seatsOf(bot, sees);
      return held.length === 1 ? held[0] : null;
    },
    noted(key, change) {
      const match = typeof key === "string" ? NOTE_KEY.exec(key) : null;
      if (match === null || change?.changed !== true) return;
      queue(match[1], false);
    },
    /** The object's `onTreeChange`: a mail note whose row just landed (or moved) is checked again. */
    treeChanged(change) {
      if (!Array.isArray(change?.paths)) return;
      for (const path of change.paths) {
        if (areaOfMailNote(path) === null) continue;
        const noteId = rows.byPath?.(path)?.noteId;
        if (typeof noteId === "string" && noteId !== "") queue(noteId, true);
      }
    },
    drain,
  };
}
