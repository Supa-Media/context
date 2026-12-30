/**
 * `ws.bots.check`: a bot's check-in (`botInbox.js`), its time kept, and what waits for it in notes this reader may
 * read, with comments that tagged it carrying their words (`serveComments.js`). Agent mail v2's change 9 adds the
 * long-poll and the catch-up cursor (`botCursor.js`): `waitMs` holds a check-in until something new is owed, and
 * `after` (the cursor an earlier answer carried) adds what reached the bot since then and is no longer waiting.
 *
 * A first check-in, or one after `fullAfterMs` without one, is never held: the gateway answers it in full at once
 * (`orient/botCheck.js`).
 */

import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import { askedOnce } from "./askedOnce.js";
import { botCommentItems } from "./serveComments.js";
import { markUrgent } from "./mailUrgency.js";
import { botCursor, parseCursor } from "./botCursor.js";
import { obligationLog } from "./obligationLog.js";
import { listedOnce } from "./asks/forPerson.js";
import { sentNeedingLook } from "./asks/answerBy.js";
import { refusedFor } from "./projectHandoff.js";
import { finishedAsks } from "./asks/finishedAsks.js";
import { unansweredFrom } from "./asks/rules.js";

const { mailJoinName } = areaBots;

/** `ws.bots.told`: handover notices an answer has now shown, marked told for that bot alone (`botHandover.js` `told`, SUPA-380). */
export function serveBotsTold(store, objectHome, fields) {
  const handover = store.areaRoutines?.handover;
  if (handover === undefined || !objectHome) return { served: false };
  handover.told(typeof fields.bot === "string" ? fields.bot : "", fields.ids);
  return { served: true };
}

/** `answer` with when the call began here, so the gateway can tell its waiting from its work (`store/objectBots.js`). */
export const withArrival = (answer, { arrived }) => (Number.isFinite(arrived) ? { ...answer, arrived } : answer);

/**
 * @param {any} store the workspace object's store, with `areaRoutines.inbox`
 * @param {{bot?: unknown, after?: unknown, waitMs?: unknown, fullAfterMs?: unknown, work?: boolean, keepNotices?: boolean}} fields `keepNotices`: leave handover notices untold, for `ws.bots.told`
 * @param {(path: string) => boolean} sees this reader's clearance
 * @param {{judge?: any}} options `judge`: the same clearance over rows, for a person's asks their assistant goes through
 */
export async function serveBotCheck(store, fields, sees, { now = Date.now, wait, judge = null } = {}) {
  const inbox = store.areaRoutines.inbox;
  const bot = typeof fields.bot === "string" ? fields.bot.trim().slice(0, 80) : "";
  if (bot === "") return { served: true, items: [] };
  const name = mailJoinName(bot);
  const cursors = botCursor(store.sql, { rows: store.rows ?? null, now, ...(wait ? { wait } : {}) });
  const after = parseCursor(fields.after);
  const previousAt = inbox.lastCheck(bot);
  const waitMs = Number(fields.waitMs);
  const fullAfterMs = Number(fields.fullAfterMs);
  const fresh = previousAt === null || (Number.isFinite(fullAfterMs) && now() - previousAt > fullAfterMs);
  let held = 0;
  if (Number.isFinite(waitMs) && waitMs > 0 && !fresh) {
    const start = now();
    const base = after ?? cursors.cursor(name);
    const waiting = () => (inbox.counts(sees).find((each) => each.bot === name)?.count ?? 0) > 0 || botCommentItems(store, bot, sees).length > 0;
    // Without a cursor, anything already waiting answers at once; with one, only what came after it.
    const ready = after === null && waiting()
      ? () => true
      : () => cursors.newSince(name, base, sees) || botCommentItems(store, bot, sees).some((item) => Number(item.at) > start);
    ({ held } = await cursors.hold(ready, waitMs));
  }
  // From here nothing waits and no note changes, so where a note is and the org chart are each looked up once.
  return askedOnce(store.sql, () => answerNow(store, fields, sees, { now, judge, bot, name, cursors, after, previousAt, held }));
}

/** The check-in's answer, once anything it was held for is there. Never waits (`askedOnce.js`). */
function answerNow(store, fields, sees, { now, judge, bot, name, cursors, after, previousAt, held }) {
  const inbox = store.areaRoutines.inbox;
  // Asks whose bot is offline or was replaced move to a same-owner bot before this check reads them (`botHandover.js`).
  try {
    store.areaRoutines.handover?.sweep();
  } catch {
    // A sweep never fails a check-in.
  }
  // The bot records a blocker on one of its asks, named by the work key the gateway resolved (`askBlockers.js`).
  const block = fields.work === true && fields.block && typeof fields.block === "object" ? fields.block : null;
  // A project it holds is never parked on another bot or a person with a mailbox (`projectHandoff.js`, SUPA-473).
  const handTo = block?.project === true ? refusedFor(store, bot, block.on) : null;
  const blocked = block === null || handTo !== null ? null : inbox.block(bot, { workKey: block.workKey ?? null, task: block.task, version: block.version, on: block.on, until: Number(block.until) }, now()) === true;
  const blocks = fields.work === true ? inbox.taskBlocks?.(bot, now()) ?? [] : [];
  const queued = inbox.check(bot, sees, undefined, fields.work === true);
  // A lifecycle step's row says its project, step, role and since when (`lifecycleAsks.js`).
  let items = [...botCommentItems(store, bot, sees), ...(store.lifecycleAsks?.describe(bot, queued) ?? queued)];
  // A step of a project with one holder (`assignee:`) is this bot's to act on only while it holds the project.
  if (fields.work === true) markHolders(store, name, items, sees);
  // This bot's asks that were handed on to another bot, told once (`botHandover.js` `noticesFor`).
  const handovers = store.areaRoutines.handover?.noticesFor(bot, sees, { keep: fields.keepNotices === true }) ?? [];
  const cursor = cursors.cursor(name);
  const missed = after === null ? null : cursors.missed(name, after, sees, new Set(items.map((item) => item.note)));
  // What it holds for others (escalations to it as a delegate, dead letters it owns) and where its own asks stand,
  // each only in notes this reader may read (`askStates.js`, agent mail v2 changes 4-5).
  const states = inbox.states;
  const holding = states?.heldBy(bot, sees) ?? [];
  const sent = sentNeedingLook(store, name, sees, now());
  // Every unfinished project it owns or builds, in every check-in, mail or none (`ownedProjects.js`, Seyi 2026-12-09).
  let projects = [];
  try {
    projects = store.projectStalls?.owned?.(name, sees, now()) ?? [];
  } catch (error) {
    if (fields.work === true) throw error;
    // A project list never fails a check-in; the failure is a code, never a path.
    console.log(JSON.stringify({ event: "owned_projects_failed", reason: String(error?.name ?? "Error"), message: String(error?.message ?? "").slice(0, 120) }));
  }
  // Its own last 24 hours of obligations, one line in the check-in (`obligationLog.js`, SUPA-255); never fails a check.
  let fulfillment = null;
  try {
    const read = obligationLog(store.sql).summary({ window: "24h", bot: name, at: now(), sees, pathOf: (noteId) => store.rows?.byNoteId?.(noteId)?.path ?? null });
    if (read.served === true) {
      const mine = read.bots.find((each) => each.bot === name);
      fulfillment = { opened: mine?.opened ?? 0, fulfilled: mine?.fulfilled ?? 0, open: mine?.open_backlog ?? 0, flags: mine?.flags ?? [] };
    }
  } catch {
    console.log(JSON.stringify({ event: "obligation_log_check_failed" }));
  }
  // The asks waiting on whoever this bot is the assistant of, until it closes one or leaves it for them (`asks/forPerson.js`).
  let forPeople = [];
  try {
    if (judge !== null) ({ forPeople, items } = listedOnce(store, name, judge, items, { now: now() }));
  } catch (error) {
    // Somebody else's list never fails a bot's own check-in.
    console.log(JSON.stringify({ event: "asks_for_person_failed", reason: String(error?.name ?? "Error") }));
  }
  // What this bot asked a person and nobody answered for days, for the gateway to close behind this answer (`asks/rules.js`).
  let unanswered = null;
  try {
    unanswered = unansweredFrom(store, name, judge, { now: now() });
  } catch (error) {
    console.log(JSON.stringify({ event: "asks_unanswered_failed", reason: String(error?.name ?? "Error") }));
  }
  // Asks about projects that are finished, for the gateway to close behind this answer (`asks/finishedAsks.js`).
  let finished = [];
  try {
    finished = finishedAsks(store, name, judge);
  } catch (error) {
    console.log(JSON.stringify({ event: "asks_finished_failed", reason: String(error?.name ?? "Error") }));
  }
  // Whose an item is, by account, was for the line above only.
  items = items.map(({ owedBy, ...item }) => item);
  return { served: true, previousAt, ...(forPeople.length > 0 ? { forPeople } : {}), ...(unanswered === null ? {} : { unanswered }), ...(finished.length > 0 ? { finished } : {}), ...(fulfillment ? { fulfillment } : {}), ...(blocked !== null ? { blocked } : {}), ...(handTo !== null ? { handTo } : {}), ...(blocks.length > 0 ? { taskBlocks: blocks } : {}), items: fields.work === true ? markUrgent(store.sql, name, items, now()) : items, cursor, ...(projects.length > 0 ? { projects } : {}), ...(missed ? { missed } : {}), ...(held > 0 ? { held } : {}), ...(handovers.length > 0 ? { handovers } : {}), ...(holding.length > 0 ? { asksHeld: holding } : {}), ...(sent.length > 0 ? { sent } : {}) };
}

/** Marks each lifecycle step with its project's one holder, when the project names one (`ownedProjects.js`). */
export function markHolders(store, name, items, sees = () => false) {
  const holder = store.projectStalls?.holder;
  // Executing a step can require seeing only the sheet. Inherit priority solely from a visible front note.
  const priorities = new Map();
  for (const item of items) {
    if (!item?.lifecycle || typeof item.note !== "string") continue;
    const front = item.note.replace(/([/.])lifecycle\.csv$/, (_, sep) => sep === "/" ? "/about.md" : ".md");
    if (front !== item.note && !priorities.has(front)) {
      priorities.set(front, null);
      try {
        if (sees(front) === true) {
          const row = store.facts?.props?.({ paths: [front] }, sees)?.props?.[0];
          const value = row?.path === front && !row.sealed && JSON.parse(row.props)?.properties?.priority;
          if (typeof value === "string" && /^p[0-4]$/i.test(value.trim())) priorities.set(front, value.trim().toUpperCase());
        }
      } catch {
        // Missing metadata must never hide the task.
      }
    }
    if (priorities.get(front)) item.lifecycle.priority = priorities.get(front);
    // A graph step can have its own executor. The project itself stays with the builder.
    if (item.lifecycle.stepAssigned || typeof holder !== "function") continue;
    try {
      const found = holder(name, item.note);
      if (found !== null) Object.assign(item, { assignee: found.assignee, holds: found.holds });
    } catch {
      // A holder that can't be read leaves the step as it was.
    }
  }
}
