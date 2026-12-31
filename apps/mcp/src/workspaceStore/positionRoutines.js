/**
 * A position's routines (Dev, 2026-12-21: "since we moved to org charts now they should be position routines", and
 * "remove hard coded routines entirely"). A routine is a note in the position's own folder,
 * `organization/positions/<slug>/routines/<how often>/<name>.md`, in the format an area's routines use
 * (`packages/shared/src/areaRoutines.cjs`). It goes to whichever bot holds the seat when it comes due: the position
 * note's `actor:` (its mail name), else its `holder:`. A person's seat, or one nobody holds, is sent nothing. So a
 * seat that changes hands takes its routines with it, and nothing names a bot ahead of time.
 *
 * The clock, the one-at-a-time rule and the run record are the object's own (`routineClock.js`): this module
 * only says which notes are position routines and who holds the seat.
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import { POSITIONS_ROOT } from "../organization/positionPaths.js";
import { isLinkedActor } from "../organization/positionsFromNotes.js";

const { areaRoutineOf } = areaRoutines;

export { POSITIONS_ROOT };

const SEAT = /^organization\/positions\/[a-z0-9][a-z0-9-]{0,62}$/;

/** The routine a note at `path` is, when it is a position's (`{area, folder, name, cadence}`, `area` the seat's folder), or null. */
export function positionRoutineOf(path) {
  const routine = areaRoutineOf(path, POSITIONS_ROOT);
  return routine !== null && SEAT.test(routine.area) ? routine : null;
}

/** Whether `area` is a position's folder rather than an area. */
export function isPositionFolder(area) {
  return typeof area === "string" && SEAT.test(area);
}

/**
 * The bot that holds a position, from its note's properties (the facts' JSON): its `actor:`, else `holder:`. Null for a
 * person's seat (`kind: human`, or a holder written `@name`), Tex, or nobody. `linked()` answers an `actor:` written as
 * a link to the bot's card (`orgChart.js` `seatActorAt`); one that names no bot is nobody's, whatever `holder:` says.
 */
export function positionHolderBot(propsJson, linked = () => null) {
  let properties;
  try {
    properties = JSON.parse(propsJson ?? "null")?.properties ?? {};
  } catch {
    return null;
  }
  const word = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
  if (String(properties.kind ?? "").trim().toLowerCase() === "human") return null;
  const bot = isLinkedActor("bot", properties.actor) ? word(linked()) : word(properties.actor) ?? word(properties.holder);
  if (bot === null || bot.startsWith("@") || bot.toLowerCase() === "tex") return null;
  return bot;
}

/**
 * Positions' routines, for the clock (`routineClock.js`, which says what a source answers). Each goes to whoever holds the
 * seat now, and a seat has no share of a week to spend. `actorAt(path)` answers a seat's linked actor.
 */
export const positionRoutineSource = ({ actorAt, work }) => ({
  root: () => POSITIONS_ROOT,
  covers: (path) => path.startsWith(`${POSITIONS_ROOT}/`),
  routineOf: positionRoutineOf,
  owns: isPositionFolder,
  rescans: () => false,
  holderOf(props, _said, folder) {
    const bot = positionHolderBot(props, () => actorAt(`${folder}/about.md`));
    return bot === null ? null : { bot, name: work.mailName(bot), cap: null };
  },
});
