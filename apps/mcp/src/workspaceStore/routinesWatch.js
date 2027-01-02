/**
 * The routines watch the workspace object keeps: the clock (`routineClock.js`) and Bots' work (`botWork.js`), made
 * together and answered as one, because one alarm and one answer serve both. The clock imports neither Bots, nor
 * Organization, nor the apps whose routines it sends: this file hands it what it needs of each (`docs/decisions/app-and-console/areas-apart.md`).
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import { routineSources } from "../apps/bindings/routines.js";
import { appsOff, BOTS } from "./appsOff.js";
import { botWork } from "./botWork.js";
import { cutOverOf } from "./cutOver.js";
import { seatActorAt } from "./orgChart.js";
import { routineClock } from "./routineClock.js";

const { DEFAULT_ROUTINE_ZONE, weekOf } = areaRoutines;

/** Marks kept by name: the routines' own, and the one-time jobs of `docAsks.js` and `bootstrapDocs.js`. */
const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_area_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)";

/** Bots carry out every app's routines, so all of them stop with Bots. */
const withBots = (stops) => {
  const all = Object.values(stops).reduce((sum, each) => sum + each, 0);
  return all === 0 ? stops : { ...stops, [BOTS]: all };
};

/**
 * `{noted, treeChanged, wake, run, budget, recordMail, state}` over the object's SQL. `tell(message)` hands a due
 * routine to the control plane, `{type: "routine", bot, area, note, from}`; `arm()` re-arms the object's one alarm.
 *
 * @param {any} sql
 * @param {{rows: any, objects: any, facts: any, tell: (message: object) => void, managed?: (bot: string) => boolean, signal?: (message: object) => any, waiting?: (bot?: string) => string[], findAreasRoot: () => string|null, seats?: () => any, orgCore?: () => any, arm?: () => void, defer?: (work: () => void) => void, now?: () => number}} deps
 */
export function areaRoutinesWatch(sql, { rows, objects, facts, tell, managed, signal, waiting, findAreasRoot, seats = () => undefined, orgCore = () => false, arm = () => {}, defer = (work) => queueMicrotask(work), now = Date.now }) {
  sql.exec(SCHEMA);
  // The folder doing the Areas job, by its role or its name (`jobsAnswer.js`), kept until the tree changes.
  let knownRoot = undefined;
  const areasRoot = () => {
    if (knownRoot === undefined) knownRoot = findAreasRoot() ?? null;
    return knownRoot;
  };
  const cutOver = (handle, bots) => cutOverOf(sql, orgCore(), handle, bots, now());
  const switches = appsOff(sql, { now });
  const botsOn = () => switches.isOn(BOTS);
  const work = botWork(sql, { rows, objects, facts, tell, managed, signal, waiting, areasRoot, seats, orgCore, cutOver, botsOn, arm, now });
  const given = { areasRoot, work, seatActorAt: (path) => seatActorAt(sql, path) };
  const sources = routineSources.map(({ app, source }) => ({ ...source(given), app, isOn: () => botsOn() && (app === undefined || switches.isOn(app)), onSince: () => Math.max(switches.onSince(BOTS), app === undefined ? 0 : switches.onSince(app)) }));
  const clock = routineClock(sql, { rows, objects, facts, tell, work, sources, arm, defer, now });

  return {
    bots: work.bots,
    feedback: work.feedback,
    giveFeedback: work.giveFeedback,
    inbox: work.inbox,
    handover: work.handover,
    /** A folder's mail note was saved (`botMail.js`): each bot's use counted, and the routines it answered marked. */
    recordMail: (noteId, area, bot, routine = null) => work.recordMail(noteId, area, bot, routine, clock.answered),
    noted: clock.noted,
    /** A move, a rename or a trash in the tree under the Areas folder (`paths: null` is anywhere): the next alarm rebuilds the list. */
    treeChanged(change) {
      knownRoot = undefined;
      work.bots.forget();
      clock.treeChanged(change);
    },
    /** When the alarm should next run for the routines or the bots' asks, or null when nothing is waiting. */
    wake() {
      if (clock.stale()) return now();
      const [asks, routine] = [work.wakeAt(), clock.wake()];
      return asks === null || routine === null ? (asks ?? routine) : Math.min(routine, asks);
    },
    /** The alarm's turn: the bots' asks, which never hold a routine back, then every routine due, each sent once. */
    run() {
      const at = now();
      work.runAsks(at);
      return clock.run(at);
    },
    switched: clock.switched,
    runNow: clock.runNow,
    happened: clock.happened,
    budget: clock.budget,
    spent: clock.spent,
    /** The folder doing the Areas job, or null (`mailRoute.js` reads which areas a bot holds under it). */
    areasRoot,
    areaOfRoutine: clock.areaOfRoutine,
    /**
     * What a reader is shown: each routine and each bot's week, judged path by path with `sees`. Paths, times,
     * outcomes and percentages only.
     */
    state(sees = () => true, at = now(), asked = {}) {
      const week = weekOf(at, DEFAULT_ROUTINE_ZONE);
      return { week, ...(asked.stops === true ? { stops: withBots(clock.stops(sees, at)) } : {}), routines: clock.state(sees, at), usage: work.usage(week, sees), ...work.state(sees, at, asked) };
    },
  };
}
