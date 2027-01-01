/**
 * An area's routines, for the clock the workspace object keeps (`workspaceStore/routineClock.js`): which notes are one, who
 * holds the area, and how much of that bot's week it may spend there. What a source answers is said there. Decided by the owner, 2026-11-25
 * (`docs/decisions/app-and-console/area-routines.md`).
 *
 * `work` is Bots' half (`workspaceStore/botWork.js`): who a seat's lines name, a bot's mail name, its cap and its use.
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";

const { areaRoutineOf } = areaRoutines;

export const areaRoutineSource = ({ areasRoot, work }) => ({
  /** The folder doing the Areas job, or null. */
  root: areasRoot,
  covers(path) {
    const root = areasRoot();
    return root !== null && (path === root || path.startsWith(`${root}/`));
  },
  routineOf: (path) => (areasRoot() === null ? null : areaRoutineOf(path, areasRoot())),
  /** Any folder but a position's, which is asked for first: an area's own mail is held by the same share. */
  owns: () => true,
  /** Looked through again every few hours while there is an Areas folder, even with nothing waiting. */
  rescans: () => areasRoot() !== null,
  /** The bot an area sends work to, and its cap there: its bot owner, or a person owner's one delegate; null for none. */
  holderOf(props, said, area) {
    const bot = work.holderOf(props);
    if (bot === null) return null;
    // A bot's own folder (`bots/<bot>/`, its card the folder's about.md) is mail to the bot, not work in an area: no
    // area's share is spent there, so it is never held.
    if (typeof said.owner !== "string" || said.owner.trim() === "") return null;
    const root = areasRoot();
    return { bot, name: work.bots.mailOf(bot), cap: root === null ? null : work.capIn(bot, area, root) };
  },
});
