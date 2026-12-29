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
 * does nothing otherwise. What it sends: the area, the note's path, the bot's name and who wrote, and the line's words,
 * which leave only where the bot reads the note at its own clearance (`hookClearance.js`, GB-276).
 */

import { linesOf } from "./mailRows/shapes.js";
import mail from "../../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../../packages/shared/src/texShared/mailThreads.cjs";
import projectMail from "../../../../packages/shared/src/projectMail.cjs";
import { projectIdNumber } from "../projects/projectPaths.js";
import { namesIn } from "./ownedProjects.js";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import fileKinds from "../../../../packages/shared/src/fileKinds.cjs";
import mailRoles from "../../../../packages/shared/src/mailRoles.cjs";
import { activateUrgency, closeUrgency } from "./mailUrgency.js";
import { mailRoute } from "./mailRoute.js";
import { botDirectory } from "./botDirectory.js";
import { askUntil } from "./askUntil.js";
import { deliveredKind } from "../mail/kinds.js";
import { isArchivedPath } from "../mail/archive.js";
import { fourMessagesHere } from "./mailRows/switch.js";
import { owesAfter, toldToStop } from "./mailStanding.js";
import { newJoins, owedTo } from "./mailRedeliver.js";

const { SILENT_KINDS } = mail;
const { isSettledNote } = mailThreads;
const { mailJoinName } = areaBots;
const { isNotePath } = fileKinds;
const { holderOfArea } = mailRoles;

const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
/** A line older than this, noticed only because its note's row landed or moved, is not news. */
const ROW_LANDED_FRESH_MS = 60 * 60 * 1000;
const SCHEMA = ["CREATE TABLE IF NOT EXISTS ws_bot_mail (note_id TEXT PRIMARY KEY, last TEXT NOT NULL)"];

/** Lines one save is noticed for at most, the newest kept: a pasted block of old mail wakes nobody for each line. */
export const MAX_LINES_PER_SAVE = 20;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
/** A line's mark in `ws_bot_mail`: its time and writer. */
const markOf = (line) => `${line.at}|${line.from}`;

/**
 * The mail lines after the one last told about (`seen`, its mark): every line a save brought, oldest first, at most
 * `MAX_LINES_PER_SAVE`. A note told about nothing yet tells its newest line and those within the hour before it, so a
 * note moved in or first watched does not replay its history; a mark no longer in the note tells the lines newer than it.
 */
export function newLinesSince(lines, seen) {
  const newest = lines[lines.length - 1];
  if (newest === undefined) return [];
  // A note told about nothing yet: its newest line, and those in the hour before it (one save with several lines).
  if (seen === null || seen === undefined) return lines.filter((line) => Date.parse(line.at) >= Date.parse(newest.at) - ROW_LANDED_FRESH_MS).slice(-MAX_LINES_PER_SAVE);
  let index = -1;
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    if (markOf(lines[at]) === seen) {
      index = at;
      break;
    }
  }
  let fresh;
  if (index >= 0) fresh = lines.slice(index + 1);
  else {
    const seenAt = Date.parse(String(seen).slice(0, String(seen).indexOf("|")));
    fresh = Number.isFinite(seenAt) ? lines.filter((line) => Date.parse(line.at) > seenAt) : [newest];
  }
  return fresh.slice(-MAX_LINES_PER_SAVE);
}

/** The area a mail note belongs to, or null: `areas/finance/mail/seyi.md` → `areas/finance`. */
export function areaOfMailNote(path) {
  // Archived mail (`mail/archive.js`) is a record: it wakes nobody, and nothing waits on it.
  if (typeof path !== "string" || !isNotePath(path) || isArchivedPath(path)) return null;
  const match = /^(.+)\/mail\/[^/]+$/.exec(path);
  // A project's own `mail.md` belongs to its project folder, whose `about.md` names its owner (`projectMail.cjs`).
  return match === null ? (projectMail.projectOfMailNote(path) ?? helperOfNote(path)) : match[1];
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

/**
 * The bot an area's `about.md` props say answers its mail: a bot owner, else a person owner's delegate seat (when
 * `bots.seatOf` answers, `botDirectory.js`), else the area's own delegate line; or null.
 */
export function botOfArea(propsJson, bots = null) {
  let properties;
  try {
    properties = JSON.parse(propsJson ?? "null")?.properties ?? {};
  } catch {
    return null;
  }
  const word = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
  // A project's folder (its front note holds a project id): the first bot with a card its `owner:` names. Its mail
  // addressed to the project went to the owner position when it was sent (`tools/notes/mailProject.js`); this is who
  // hears the rest. A person or a name with no bot card is nobody here.
  if (projectIdNumber(properties.id) !== null && properties.bot === undefined) return projectOwnerBot(properties.owner, bots);
  // A bot's own folder, `bots/<bot>/`, is mail to that bot outside any area: its card names it (the owner, 2026-11-25).
  if (word(properties.bot) !== null && word(properties.holder) !== null && word(properties.owner) === null) {
    const holder = word(properties.holder);
    return holder.startsWith("@") || holder.toLowerCase() === "tex" ? null : holder;
  }
  // The area's holder: one rule, shared with mail to a role (`mailRoles.cjs`, agent mail v2 change 8).
  return holderOfArea(properties, bots?.seatOf ?? null);
}

/** The first name in a project's `owner:` that is a bot with a card here, or null. */
export function projectOwnerBot(owner, bots) {
  if (typeof bots?.cardOfMail !== "function" || typeof bots?.mailOf !== "function") return null;
  for (const name of namesIn(owner)) {
    if (name.startsWith("@") || /^role\s*:/i.test(name) || name.toLowerCase() === "tex") continue;
    if (bots.cardOfMail(bots.mailOf(name)) != null) return name;
  }
  return null;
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
import {preparePositions, indexPositionLine} from "./positionMail.js";
import { takePersonLine } from "./personLines.js";
import { DIRECT_FOLDER, isConversation } from "./positionConversations.js";
import { isBotPair } from "../mail/botPairs.js";
import { TO_GROUP } from "./botInbox.js";
import { GROUP_FOLDER, groupMembersOf, isGroupNote, isPersonMember } from "../mail/botGroups.js";
import { obligations } from "./obligations.js";
import { answerBy } from "./asks/answerBy.js";
import { seatActorAt } from "./orgChart.js";
import { isPositionFolder, positionHolderBot } from "./positionRoutines.js";

/**
 * A direct conversation: two positions (SUPA-234), two bots (`mail/botPairs.js`) or a named group of three or more
 * (`mail/botGroups.js`), mail with no area of its own.
 */
const isDirect = (path) => isConversation(path) || isBotPair(path) || isGroupNote(path);
export function botMailWatch(sql, { rows, objects, facts, tell, unified = () => false, routines = null, seats = () => undefined, orgCore = () => false, findAreasRoot = () => routines?.areasRoot?.() ?? null, defer = (work) => queueMicrotask(work), now = Date.now }) {
  preparePositions(sql);
  for (const statement of SCHEMA) sql.exec(statement);
  // The seat each sender writes from, so a reply reaches whoever holds the asking seat now (`mailRoute.js`).
  // The bot cards, so a holder line reaches the mail name its card says (`botDirectory.js`).
  const bots = routines?.bots ?? botDirectory({ sql, rows, facts, areasRoot: findAreasRoot, seats, now });
  const route = mailRoute(sql, { rows, facts, areasRoot: findAreasRoot, holderOf: (props) => botOfArea(props, bots), mailOf: bots.mailOf, isBotMail: (name) => bots.cardOfMail(name) !== null });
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
    // A position's routine went to the bot holding the seat (its note's `actor:`, `positionRoutines.js`), which an
    // area's `owner:` rule never finds: read it the way the clock sent it, or its answer is never counted.
    const holder = isPositionFolder(area) ? positionHolderBot(about?.props, () => seatActorAt(sql, `${area}/about.md`)) : botOfArea(about?.props, bots);
    if (holder === null || about?.sealed) return;
    routines.recordMail(noteId, area, holder, path);
  }

  function check(noteId, onlyFresh) {
    const row = rows.byNoteId(noteId);
    // A direct conversation (`mail/direct/pos-A--pos-B.md`, SUPA-234, or `mail/direct/bot-a--bot-b.md`) is read as mail
    // with no area of its own.
    const area = areaOfMailNote(row?.path) ?? (isGroupNote(row?.path) ? GROUP_FOLDER : isDirect(row?.path) ? DIRECT_FOLDER : null);
    if (area === null) {
      if (typeof row?.path === "string" && row.path.includes("/routines/")) checkRoutine(noteId, row.path);
      if (typeof row?.path === "string") until.changed(row.path);
      return;
    }
    const object = objects.get(`notes/${noteId}.md`);
    if (!object?.body) return;
    const text = new TextDecoder().decode(object.body);
    const { events, ids } = linesOf(text);
    // A group's bots, from its front matter: who its lines reach. A person in it reads the page, and nothing wakes them.
    const members = isGroupNote(row.path) ? groupMembersOf(text).filter((each) => !isPersonMember(each)) : null;
    // A bot that just joined is handed the asks it was named in here before (`mailRedeliver.js`, Hermes t_yrxi).
    redeliver(noteId, row, area, events);
    const lines = events.filter((event) => event.kind === "mail");
    const newest = lines[lines.length - 1];
    // The thread the line is in and its opener's topic, for the bot's webhook (`projects/mail-threading`, draft 3 §1).
    const threadOf = (line) => ({ thread: line.thread, ...(() => {
      const topic = lines.find((event) => event.thread === line.thread && event.replyTo === null)?.topic;
      return typeof topic === "string" ? { topic } : {};
    })() });
    if (newest === undefined) return;
    const mark = markOf(newest);
    const seen = all(sql.exec("SELECT last FROM ws_bot_mail WHERE note_id = ?", noteId))[0]?.last ?? null;
    if (seen === mark) return;
    sql.exec("INSERT INTO ws_bot_mail (note_id, last) VALUES (?, ?) ON CONFLICT(note_id) DO UPDATE SET last = excluded.last", noteId, mark);
    // A save that took lines out (the mail archive, `mail/archive.js`, or an edit by hand) leaves an older line newest:
    // it was told about when it landed, so it is told again to nobody.
    const seenAt = seen === null ? Number.NaN : Date.parse(seen.slice(0, seen.indexOf("|")));
    if (Number.isFinite(seenAt) && Date.parse(newest.at) < seenAt) return;
    // Every line this save brought, not only the newest (agent mail v2 change 2): two replies in two threads saved
    // at once each answer, and each wake, in their own thread.
    let fresh = newLinesSince(lines, seen);
    if (onlyFresh) fresh = fresh.filter((line) => Date.parse(line.at) >= now() - ROW_LANDED_FRESH_MS);
    if (fresh.length === 0) return;
    const about = facts.props({ paths: [`${area}/about.md`] }, () => true).props?.[0];
    if (about?.sealed) return;
    const holder = botOfArea(about?.props, bots);
    const folderBot = holder === null ? null : cardFolderBot(area, about?.props);
    // A helper's note wakes only the bot whose own folder it is in, never an area's bot.
    if (folderBot === null && helperOfNote(row.path) !== null) return;
    // The bot that holds this folder, or null where a person holds it with no delegate bot.
    const bot = holder === null ? null : (folderBot ?? bots.mailOf(holder));
    // What the bot said it used, and the routines it answered (`areaRoutines.js`).
    if (bot !== null) routines?.recordMail(noteId, area, folderBot ?? holder);
    // One wake per bot and thread for a save, however many of its lines it brought.
    const told = new Map();
    const wake = (message) => {
      const key = `${message.bot}\n${message.thread ?? ""}`;
      const previous = told.get(key);
      if (!previous || message.urgent) told.set(key, message);
    };
    for (const line of fresh) {
      // The same opaque ID as the Mail row, carried only by the direct internal
      // handoff. A hook or an ordinary runner serializing this message never gets it.
      const person = takePersonLine(sql, noteId, line);
      const identify = message => {
        if (person && object.etag) Object.defineProperty(message, "mailProof", { value: { account: person, etag: object.etag } });
        wake(Object.defineProperty(message, "mailOriginId", { value: noteId + ":" + ids.get(line) }));
      };
      noticeLine({ noteId, row, area, events, lines, line, bot, folderBot, threadOf, wake: identify, members, person });
    }
    for (const message of told.values()) {
      // Its webhook's answer decides delivered (seen) or a retry with backoff (`askStates.js`, change 4).
      const reply = tell(message);
      routines?.inbox?.states?.track({ bot: message.bot, noteId, note: row.path, thread: message.thread ?? null }, message, reply);
    }
  }

  /** Each new join by a bot with a card: the lines still owed to it here go in its queue, as asks sent now. */
  function redeliver(noteId, row, area, events) {
    for (const { event, index } of newJoins(sql, noteId, events, now())) {
      const name = event.from;
      if (bots.cardOfMail(name) === null) continue;
      for (const line of owedTo(events, name, index, row.path)) {
        routines?.inbox?.add({ bot: name, noteId, note: row.path, kind: "mail", area, from: line.from, at: now(), ask: true, addressed: "one", thread: line.thread, text: line.text });
        try {
          Promise.resolve(tell({ bot: name, area, note: row.path, from: line.from, thread: line.thread })).catch(() => null);
        } catch {
          // A wake that fails leaves the ask in the queue for the bot's check-in.
        }
      }
    }
  }

  /** A line `recipient` has to act on or was waiting for: an ask, or anyone's answer in a thread after its own ask. */
  function awaited(lines, line, recipient, ask) {
    return ask || (Boolean(line.thread) && lines.slice(0, lines.indexOf(line)).some((each) =>
      each.thread === line.thread && String(each.from).toLowerCase() === recipient && deliveredKind(each.mailKind) === "ask"));
  }

  /** One mail line in a save: it answers its writer's asks in its thread, and is kept and told to whom it is for. */
  function noticeLine({ noteId, row, area, events, lines, line, bot, folderBot, threadOf, wake, members = null, person }) {
    // The bots its positions reach: one per position it is owed by (`[also: …]` names more than its `to`).
    const at = Date.parse(line.at);
    const due = answerBy(facts, line, at, person);
    // "Merged" on an answered thread: kept in the note, owed by nobody and waking nobody (SUPA-459).
    // A person's line signed with a mail name is a person's all the same (`personLines.js`): delivered as ever.
    const settled = person === null && isSettledNote(events, line, row.path);
    // An Answer leaves whoever asked something to do: accept it, or go on with the ask it was asked under.
    const owes = owesAfter(events, line, row.path);
    const expects = owes === "accept" ? owes : null;
    const recipients = indexPositionLine(sql, bots, noteId, line, { orgCore: orgCore(), now: now(), path: row.path, person, due, settled, owes });
    const writer = line.from.toLowerCase();
    // An interrupt is an ask that must be read now (`mail/kinds.js`).
    const ask = deliveredKind(line.mailKind) === "ask";
    // Whom the line went to, for Billy's request rule (`botEvents.js`): one named reader, or everyone.
    const addressed = typeof line.to === "string" && line.to !== "" && line.to !== mail.EVERYONE ? "one" : "everyone";
    // A line answers what waited for its writer in its own thread only (`botInbox.js` `clear`), wherever the note sits.
    // An `[ack]` accepts a v2 ask in its thread and leaves it waiting (`askStates.js`, agent mail v2 change 4).
    routines?.inbox?.clear(writer, { noteId, note: row.path }, at, { thread: line.thread, ack: line.mailKind === "ack" && line.accepted !== true });
    // A bot writing its own line is reached: it counts as checking in (`botInbox.js` `seen`).
    if (bot !== null && writer === bot) routines?.inbox?.seen?.(bot, at);
    // A close line drops the asks waiting in its thread, by the bot or anyone (`botInbox.js` `closeThread`).
    if (line.mailKind === "close") routines?.inbox?.closeThread?.({ noteId, note: row.path }, line.thread, at);
    if (line.mailKind === "close") closeUrgency(sql, row.path, line.thread);
    // An ack, a close or a new topic wakes nobody and is nobody's to answer (draft 3 §1): it only cleared the writer's.
    // A seat run's answer is an ack, so the ask stays waiting on the person (SUPA-254). It is still Tex's answer to the
    // bot that asked, so it reaches that bot and wakes it, as a plain reply would (Torvalds's review of #1796, 25d5a567).
    // Only a seat answer: Tex's ack replies to an ask (or interrupt) addressed to a position, back to that ask's writer.
    // Matched by thread, not by line: the writer stores a reply's `re` as the thread's first line (`mailThread.js`
    // `rootOf`), so an ask sent as a reply in a thread the person opened, or the asker opened with a plain note, is not
    // the line the ack names (Torvalds's review of #1796, 886f353f).
    const threadRoot = (each) => (typeof each.replyTo === "string" && each.replyTo !== "" ? each.replyTo : each.at);
    const answeredAsk =
      typeof line.replyTo === "string" && line.replyTo !== ""
        ? lines.find(
            (each) =>
              each !== line &&
              (each.thread === line.thread || threadRoot(each) === line.replyTo) &&
              Date.parse(each.at) < Date.parse(line.at) &&
              String(each.from).toLowerCase() === String(line.to ?? "").toLowerCase() &&
              deliveredKind(each.mailKind) === "ask" &&
              ((typeof each.to === "string" && each.to.startsWith("role:")) ||
                (Array.isArray(each.also) && each.also.some((name) => typeof name === "string" && name.startsWith("role:")))),
          )
        : undefined;
    const seatAnswer =
      line.mailKind === "ack" &&
      writer === "tex" &&
      answeredAsk !== undefined &&
      deliveredKind(answeredAsk.mailKind) === "ask" &&
      ((typeof answeredAsk.to === "string" && answeredAsk.to.startsWith("role:")) ||
        (Array.isArray(answeredAsk.also) && answeredAsk.also.some((name) => typeof name === "string" && name.startsWith("role:"))));
    const stopped = toldToStop(sql, events, line, row.path);
    if (stopped !== null && stopped !== writer) wake({ bot: stopped, area, note: row.path, from: line.from, ...threadOf(line), text: line.text, ...(unified(stopped) ? { version: line.at } : {}) });
    if (SILENT_KINDS.includes(line.mailKind) && !seatAnswer) return;
    // The seat this line was written from, kept so a reply later reaches whoever holds it then (`mailRoute.js`). A
    // bot's own folder is mail to that bot, not a seat: only its correspondents' seats are kept there.
    // Mail between two bots is the bots' own, never a seat's: it reaches the bot it names, whoever holds what.
    const pair = isBotPair(row.path);
    const group = members !== null;
    if (!pair && !group && (folderBot === null || writer !== bot)) route.record(noteId, writer, route.seatOf(writer, folderBot === null ? area : null, bot));
    if (settled) return;
    // An ask from one bot to the other is owed by that bot until it answers in the thread, or the thread is closed
    // (`obligations.js`: every line's receipt is written in `indexPositionLine` above), so it shows in the Owed view.
    if ((pair || (group && members.includes(line.to))) && (ask || owes !== null) && typeof line.to === "string" && line.to !== writer && !line.to.startsWith("role:") && line.to !== mail.EVERYONE && bots.cardOfMail(line.to) !== null && Number.isSafeInteger(at)) {
      obligations(sql).open({ source: "mail", noteId, thread: line.thread, owedBy: line.to, at, due, askedBy: line.from });
    }
    // A helper's note is never an ask: its lines reach the bot (`tell`), and the inbox refuses them (`isOwedAsk`).
    const helper = helperOfNote(row.path) !== null;
    const notify = (recipient) => {
      // The line's words ride along for the webhook; `hookClearance.js` drops them unless the bot reads this note.
      const message = { bot: recipient, area, note: row.path, from: line.from, ...threadOf(line), ...(typeof line.text === "string" && line.text.trim() !== "" ? { text: line.text } : {}) };
      // A person's urgent line ranks first in any bot's work list, a check-in bot's too (SUPA-267 rule 5), so it is
      // activated before the delivery path is picked. A bot the runner doesn't run is told as before.
      const urgent = activateUrgency(sql, row.path, line, recipient, now());
      // Its webhook call says a person's line is urgent, and that they typed it themselves in the app.
      if (!unified(recipient)) return wake(urgent?.human ? { ...message, urgent: true, ...(urgent.typed ? { typed: true } : {}) } : message);
      // Broadcast notes are informational. Direct notes can resolve dependencies.
      if (!helper && addressed === "everyone" && !writer.startsWith("@")) return;
      // A person's second line within a minute (`mailUrgency.js` `humanWake`) is held: no start of its own. One past the
      // day's 30 starts a run now, but without the `human` flag that would let it go past the bot's daily spend limit.
      const flags = urgent === null ? {} : urgent.wake === "coalesced" ? { hold: urgent.wake } : { urgent: true, ...(urgent.human && urgent.wake === "wake" ? { human: true } : {}) };
      wake({ ...message, version: line.at, ...flags, ...(!helper && awaited(lines, line, recipient, ask) ? { awaited: true } : {}) });
    };
    if (line.to?.startsWith("role:")) {
      for (const recipient of recipients) if (recipient !== writer) notify(recipient);
      return;
    }
    // A group's line reaches the member it names, or every member but its writer when it is to everyone.
    if (group) {
      // An ask on a person names them in its words and waits on them alone; a person's line that names nobody is an
      // Update, kept in the note for whoever reads it next (SUPA-493).
      if (line.asks !== undefined || (addressed === "everyone" && fourMessagesHere(sql))) return;
      const to = typeof line.to === "string" ? line.to : "";
      const reached = to === mail.EVERYONE ? members.filter((each) => each !== writer) : members.includes(to) && to !== writer ? [to] : [];
      // What a person says to all of them waits in each bot's check too; what a bot says to all is a note, as anywhere.
      const kept = addressed === "everyone" && writer.startsWith("@") ? TO_GROUP : addressed;
      for (const other of reached) {
        routines?.inbox?.add({ bot: other, noteId, note: row.path, kind: "mail", area, from: line.from, at, ask, addressed: kept, thread: line.thread, text: line.text, expects });
        if (ask) until.keep({ bot: other, noteId, note: row.path, text: line.text, at, thread: line.thread });
        notify(other);
      }
      return;
    }
    // The lines up to this one: who the conversation's other end is when this line was written.
    const upTo = lines.slice(0, lines.indexOf(line) + 1);
    // The other end of the conversation hears it too: the seat that asked, as whoever holds it now (Dev, 2026-11-28).
    for (const other of route.recipients(noteId, upTo, { from: writer, to: line.to }, bot)) {
      routines?.inbox?.add({ bot: other, noteId, note: row.path, kind: "mail", area, from: line.from, at, ask, addressed, thread: line.thread, text: line.text, expects });
      if (ask && !helper) until.keep({ bot: other, noteId, note: row.path, text: line.text, at, thread: line.thread });
      notify(other);
    }
    if (bot === null || writer === bot) return;
    // An area whose share of the bot's week is spent is held: the mail stays in the note, and the bot finds it there
    // (`docs/decisions/app-and-console/area-routines.md`).
    const found = routines?.budget(area) ?? null;
    if (found !== null && routines.spent(found)) return;
    // Kept for a bot that checks in, whether or not a webhook takes it; never the message.
    // The seat the holder was asked in, so a handover can see the seat was replaced (`botHandover.js`); a bot's own
    // folder is no seat.
    routines?.inbox?.add({ bot, noteId, note: row.path, kind: "mail", area, from: line.from, at, ask, addressed, thread: line.thread, text: line.text, seat: folderBot === null ? area : null, expects });
    if (ask && !helper) until.keep({ bot, noteId, note: row.path, text: line.text, at, thread: line.thread });
    notify(bot);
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
        if (areaOfMailNote(path) === null && !isDirect(path)) continue;
        const noteId = rows.byPath?.(path)?.noteId;
        if (typeof noteId === "string" && noteId !== "") queue(noteId, true);
      }
    },
    /** Wake `bot` once for a mail thread or page something was done in without a line to it (`askCloses.js`). */
    wake(bot, { noteId, note, from, thread = null, topic = null, version }) {
      if (bots.cardOfMail(bot) === null) return false;
      const area = areaOfMailNote(note) ?? (isGroupNote(note) ? GROUP_FOLDER : isDirect(note) ? DIRECT_FOLDER : null);
      const message = { bot, area, note, from, ...(thread === null ? {} : { thread }), ...(topic === null ? {} : { topic }), ...(unified(bot) ? { version } : {}) };
      try {
        Promise.resolve(tell(message)).catch(() => null);
      } catch {
        // The line is in the note either way: the bot finds it there.
      }
      return true;
    },
    drain,
  };
}
