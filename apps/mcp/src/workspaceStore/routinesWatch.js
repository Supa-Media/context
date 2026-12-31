/**
 * The routines watch the workspace object keeps: Areas' clock (`areaRoutines.js`) and Bots' work (`botWork.js`), made
 * together and answered as one, because one alarm and one answer serve both. Neither imports the other, nor Organization:
 * this file hands each what it needs of the rest (`docs/decisions/app-and-console/areas-apart.md`).
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import { areaRoutinesOf } from "./areaRoutines.js";
import { botWork } from "./botWork.js";
import { cutOverOf } from "./cutOver.js";
import { seatActorAt } from "./orgChart.js";
import { POSITIONS_ROOT, isPositionFolder, positionHolderBot, positionRoutineOf } from "./positionRoutines.js";

const { DEFAULT_ROUTINE_ZONE, weekOf } = areaRoutines;

/** Marks kept by name: the routines' own, and the one-time jobs of `docAsks.js` and `bootstrapDocs.js`. */
const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_area_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)";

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
  const positions = {
    root: POSITIONS_ROOT,
    routineOf: positionRoutineOf,
    isSeat: isPositionFolder,
    holderOf: (props, folder) => positionHolderBot(props, () => seatActorAt(sql, `${folder}/about.md`)),
  };
  const work = botWork(sql, { rows, objects, facts, tell, managed, signal, waiting, areasRoot, seats, orgCore, cutOver, arm, now });
  const areas = areaRoutinesOf(sql, { rows, objects, facts, tell, work, positions, areasRoot, arm, defer, now });

  return {
    bots: work.bots,
    feedback: work.feedback,
    giveFeedback: work.giveFeedback,
    inbox: work.inbox,
    handover: work.handover,
    /** A folder's mail note was saved (`botMail.js`): each bot's use counted, and the routines it answered marked. */
    recordMail: (noteId, area, bot, routine = null) => work.recordMail(noteId, area, bot, routine, areas.answered),
    noted: areas.noted,
    /** A move, a rename or a trash in the tree under the Areas folder (`paths: null` is anywhere): the next alarm rebuilds the list. */
    treeChanged(change) {
      knownRoot = undefined;
      work.bots.forget();
      areas.treeChanged(change);
    },
    /** When the alarm should next run for the routines or the bots' asks, or null when nothing is waiting. */
    wake() {
      if (areas.stale()) return now();
      const [asks, routine] = [work.wakeAt(), areas.wake()];
      return asks === null || routine === null ? (asks ?? routine) : Math.min(routine, asks);
    },
    /** The alarm's turn: the bots' asks, which never hold a routine back, then every routine due, each sent once. */
    run() {
      const at = now();
      work.runAsks(at);
      return areas.run(at);
    },
    runNow: areas.runNow,
    happened: areas.happened,
    budget: areas.budget,
    spent: areas.spent,
    /** The folder doing the Areas job, or null (`mailRoute.js` reads which areas a bot holds under it). */
    areasRoot,
    areaOfRoutine: areas.areaOfRoutine,
    /**
     * What a reader is shown: each routine and each bot's week, judged path by path with `sees`. Paths, times,
     * outcomes and percentages only.
     */
    state(sees = () => true, at = now(), asked = {}) {
      const week = weekOf(at, DEFAULT_ROUTINE_ZONE);
      return { week, routines: areas.state(sees, at), usage: work.usage(week, sees), ...work.state(sees, at, asked) };
    },
  };
}
