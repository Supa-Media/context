/**
 * Bots' half of the workspace object's routines watch (`routinesWatch.js`): the bots' cards, what waits for each and its
 * state, hand-overs, kudos and critiques, and how much of its week each bot said it used. The clock and the routines are
 * Areas' (`routineClock.js`); this half works with no routine and no area here
 * (`docs/decisions/app-and-console/areas-apart.md`).
 *
 * What it keeps: names, paths, times and percentages. Never a message's words.
 */

import areaBotsLib from "../../../../packages/shared/src/areaBots.cjs";
import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import mail from "../../../../packages/shared/src/mail.cjs";
import { askStates, withAskStates } from "./askStates.js";
import { botDirectory } from "./botDirectory.js";
import { botFeedback } from "./botFeedback.js";
import { botHandover } from "./botHandover.js";
import { botInbox } from "./botInbox.js";
import { areaOfMailNote, botOfArea } from "./botMail.js";
import { botScorecards } from "./botScorecard.js";
import { membersOf } from "./mailRedeliver.js";
import { texSitsFor } from "./texAssistant.js";

const { cardMailName } = botFolders;
const { mailJoinName } = areaBotsLib;
const { DEFAULT_ROUTINE_ZONE, botCapIn, botCardPaths, parseWorksIn, weekOf } = areaRoutines;
const { parseMail } = mail;

/** How far back the app's bot panel is shown kudos and critiques. */
const FEEDBACK_SHOWN_MS = 30 * 24 * 60 * 60 * 1000;
/** Usage kept for this long: a few weeks back is all a page draws. */
const USAGE_KEPT_MS = 60 * 24 * 60 * 60 * 1000;
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_bot_usage (mark TEXT PRIMARY KEY, bot TEXT NOT NULL, area TEXT NOT NULL, week TEXT NOT NULL, used INTEGER NOT NULL, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_bot_usage_week ON ws_bot_usage (week, bot, area)",
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

function propsOf(json) {
  try {
    return JSON.parse(json ?? "null")?.properties ?? {};
  } catch {
    return {};
  }
}

/**
 * The bots' side over the object's SQL. `areasRoot()` is the folder doing the Areas job, or null; `cutOver(handle, bots)` is
 * the mail name of a person's assistant in the org chart, or null, and is Organization's to answer.
 *
 * @param {any} sql
 * @param {{rows: any, objects: any, facts: any, tell: (message: object) => any, managed?: (bot: string) => boolean, signal?: (message: object) => any, waiting?: (bot?: string) => string[], areasRoot: () => string|null, seats: () => any, orgCore: () => any, cutOver: (handle: string, bots: any) => string|null, arm: () => void, now: () => number}} deps
 */
export function botWork(sql, { rows, objects, facts, tell, managed, signal, waiting, areasRoot, seats, orgCore, cutOver, botsOn = () => true, arm, now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  // What waits for each bot, webhook or none, and when each last checked in (`botInbox.js`).
  // Each mail ask's state, and the alarm's escalations and dead letters (`askStates.js`, agent mail v2 changes 4-5).
  let directory = null;
  const states = askStates(sql, { bots: () => directory, facts, areasRoot: () => areasRoot(), tell, managed, signal, waiting, rows, objects, arm, now, isMember: (row) => memberOfNote(row) });
  const inbox = withAskStates(botInbox(sql, { rows, objects, now, directory: () => directory, orgCore }), states, sql, { rows, arm, now });
  const textOf = (noteId) => {
    const object = noteId ? objects.get(`notes/${noteId}.md`) : null;
    return object?.body ? new TextDecoder().decode(object.body) : null;
  };
  const propsAt = (path) => facts.props({ paths: [path] }, () => true).props?.[0] ?? null;
  // Whether an ask's bot can see it at all: joined in the note's mail, or the holder of the area it is in (who reads
  // that mail without joining). Unreadable note or area: yes, so a doubt never dead-letters an ask (Hermes t_yrxi).
  function memberOfNote(row) {
    const text = textOf(row.note_id);
    if (text === null) return true;
    const name = mailJoinName(row.bot ?? "");
    // A person, or a name with no bot card, is no member of anything: only a bot is held to the note's mail.
    if (!name || directory?.cardOfMail?.(name) == null) return true;
    if (membersOf(parseMail(text).events).some((member) => mailJoinName(member) === name)) return true;
    const area = typeof row.note === "string" ? areaOfMailNote(row.note) : null;
    const about = area === null ? null : propsAt(`${area}/about.md`);
    if (!about || about.sealed) return true;
    const holder = botOfArea(about.props, directory);
    return holder === null || mailJoinName(holder) === name;
  }

  // The bot cards, so a holder line reaches the card and the mail name it names (`botDirectory.js`; bots grouped by
  // owner, Dev2 2026-11-28).
  const bots = botDirectory({ sql, rows, facts, areasRoot, seats, now, cutOver, botsOn, texSits: (handle) => texSitsFor(sql, handle) });
  directory = bots;
  // Open asks handed to a same-owner bot when their bot is offline or its seat was replaced (`botHandover.js`).
  const handover = botHandover(sql, { inbox, bots, facts, tell, now });
  // Peer kudos and critiques (`botFeedback.js`), kept beside the bots' mail history and read only by the app.
  const feedback = botFeedback(sql, { now });

  /** The bot's card, as its person wrote it: `{works}`, its caps (null when it lists nothing). */
  function cardOf(bot, root) {
    const card = bots.cardOf(bot);
    if (card !== null) return { path: card.path, works: parseWorksIn(card.props.works_in) };
    for (const path of botCardPaths(root, bot)) {
      const found = propsAt(path);
      if (found?.props) return { path, works: parseWorksIn(propsOf(found.props).works_in) };
    }
    return { path: null, works: null };
  }

  function usedIn(name, area, week) {
    return Number(all(sql.exec("SELECT COALESCE(SUM(used), 0) AS used FROM ws_bot_usage WHERE week = ? AND bot = ? AND area = ?", week, name, area))[0]?.used ?? 0);
  }

  /**
   * An area's mail note was saved: count the `[used N%]` its bot said on each line, once per line, and mark the
   * routines it answered. Called from the mail watch (`botMail.js`), which has already found the note's area.
   * `routine` is set when the mail is in a routine's own note: a bot told "read the note it names" answers there
   * (Dev, 2026-11-27: "i fear that these routines may not be working"), and that answers that routine alone.
   * `answered` is told of each, as `{routine(path, name, at), area(area, name, at)}`: who keeps the routines marks them.
   */
  function recordMail(noteId, area, bot, routine, answered) {
    const text = textOf(noteId);
    if (text === null) return;
    const name = bots.mailOf(bot);
    for (const event of parseMail(text).events) {
      if (event.kind !== "mail" || event.from.toLowerCase() !== name) continue;
      const at = Date.parse(event.at);
      if (!Number.isFinite(at)) continue;
      // Its own line, wherever it answers, counts as it checking in (`botInbox.js` `seen`).
      inbox.seen(name, at);
      if (typeof event.used === "number") {
        sql.exec(
          "INSERT OR IGNORE INTO ws_bot_usage (mark, bot, area, week, used, at) VALUES (?, ?, ?, ?, ?, ?)",
          `${noteId}|${event.at}|${event.from}`,
          name,
          area,
          weekOf(at, DEFAULT_ROUTINE_ZONE),
          event.used,
          at,
        );
      }
      // Its answer to a routine sent to it before: the routine shows when it was answered. Only the bot the routine
      // went to answers it, in the area's mail or the routine's own note. Bots answer in the mail note they were
      // already writing in as often as in their own (`answer_in`), and a bot has one routine out at a time, so its
      // next line in the area's mail is that routine's answer (the 12 PM round, 2026-11-27: Beth and Capabilities).
      if (routine !== null) {
        answered.routine(routine, name, at);
        inbox.clear(name, { noteId, note: routine }, at);
      } else {
        answered.area(area, name, at);
        inbox.clearRoutines(name, area, at);
      }
    }
  }

  return {
    /** The bot cards, read as `botDirectory.js` reads them. */
    bots,
    inbox,
    /** Hand-overs of open asks, swept before each check-in (`botHandover.js`). */
    handover,
    /** Peer kudos and critiques (`botFeedback.js`). */
    feedback,
    /**
     * One bot's kudos or critique for another, named as its card or mail name: `{given, why?}`. The recipient must be a
     * bot with a card here ("no_bot" otherwise); both are kept by mail name.
     */
    giveFeedback({ giver, to, kind, reason, evidence, link = null }) {
      const card = typeof to === "string" && to.trim() !== "" ? bots.cardOf(to.trim()) : null;
      if (card === null) return { given: false, why: "no_bot" };
      return feedback.give({ giver: typeof giver === "string" ? mailJoinName(giver) : "", recipient: cardMailName(card), kind, reason, evidence, link });
    },
    recordMail,
    /** The bot that holds an area, from its front matter (`botMail.js` `botOfArea`), or null. */
    holderOf: (props) => botOfArea(props, bots),
    /** The name a bot's mail is under, with a card here or none. */
    mailName: (bot) => bots.mailOf(bot) ?? mailJoinName(bot),
    /** Whether a note is a folder's mail. */
    isMailNote: (path) => Boolean(areaOfMailNote(path)),
    /** The share of its week the bot's person lets it spend in `area`, or null for no cap. */
    capIn: (bot, area, root) => botCapIn(cardOf(bot, root).works, area),
    /** The percent of the week `at` is in that the bot (a mail name) said its work in `area` took. */
    usedAt: (name, area, at) => usedIn(name, area, weekOf(at, DEFAULT_ROUTINE_ZONE)),
    /** Usage past its keeping dropped. */
    dropOldUse(at) {
      // Whole weeks, which are indexed: by time it read every line of usage kept, at each scan.
      sql.exec("DELETE FROM ws_bot_usage WHERE week < ?", weekOf(at - USAGE_KEPT_MS, DEFAULT_ROUTINE_ZONE));
    },
    /** When the asks next need the alarm, or null. */
    wakeAt: () => (botsOn() ? states.wake() : null),
    /** The alarm's turn for the asks. */
    runAsks(at) {
      // No bot can answer while Bots is off, so no ask is late (`botsSwitch.js`).
      if (!botsOn()) return;
      // Webhook retries, escalations and dead letters for unseen asks (`askStates.js`); never holds a routine back.
      try {
        // Asks whose thread was archived or moved go or follow it first, so no state reads as dropped (`botInbox.js`).
        inbox.tidy(null, at);
        const asks = states.run(at);
        if (asks.retried.length + asks.escalated.length + asks.dead.length > 0) {
          // Each dead letter by bot, note id, thread and reason (never a path or words), so a log read can count them.
          const deadLetters = asks.dead.slice(0, 20).map(({ bot, noteId, thread, reason, self }) => ({ bot, noteId, thread, reason, self }));
          const selfAddressed = asks.dead.filter(({ self }) => self === true).length;
          console.log(JSON.stringify({ event: "ask_states_run", retried: asks.retried.length, escalated: asks.escalated.length, dead: asks.dead.length, selfAddressed, deadLetters }));
        }
      } catch (error) {
        console.log(JSON.stringify({ event: "ask_states_failed", reason: String(error?.name ?? "Error") }));
      }
    },
    /** What each bot used of the week, by area, for a reader `sees` judges. */
    usage: (week, sees) =>
      all(sql.exec("SELECT bot, area, SUM(used) AS used FROM ws_bot_usage WHERE week = ? GROUP BY bot, area ORDER BY bot, area", week))
        .filter((row) => sees(`${row.area}/about.md`))
        .map((row) => ({ bot: row.bot, area: row.area, used: Number(row.used) })),
    /**
     * When each bot last checked in, and how many items wait for it here (`botInbox.js`). Its scorecard
     * (`botScorecard.js`) and feedback are only for the app's bot page, which asks for them.
     */
    state: (sees, at, { scorecards = false, feedback: withFeedback = false } = {}) => ({
      checks: inbox.checks(),
      inbox: inbox.counts(sees),
      ...(scorecards ? { scorecards: botScorecards(sql, { sees, at }) } : {}),
      ...(withFeedback ? { feedback: feedback.list({ since: at - FEEDBACK_SHOWN_MS, sees }) } : {}),
    }),
  };
}
