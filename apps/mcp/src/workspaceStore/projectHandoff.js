/**
 * The next one to act holds the project (SUPA-473; Seyi, 2026-12-25: "every single project should have an assignee on the
 * hook for moving it forward", and "Is there a way we can have it so that a project must Always stay in someones inbox").
 *
 *   - **Waiting on another bot is a handoff, not a block.** A holder that recorded a block on a project it held took it
 *     off its own list for up to a day and put it on nobody else's, so nobody moved it. That block is refused, with who
 *     to hand the project to (`refusedFor`). Waiting on a person, a date or a check is still a block: no bot could go on.
 *   - **The one it is passed to is looked at now,** not at its next hourly look (`workWake.js` `soon`).
 *
 * One that nobody moves goes to its holder's manager after a while (`projectLimits.js`).
 * An active project with no `assignee:` line is its builder's, else its owner's (`ownedProjects.js` `actingHolder`).
 * On by default; `CONTEXT_PROJECT_HANDOFF=off` (or `0`, `false`, `no`) turns all of these but the acting holder off. Longer form:
 * `docs/decisions/app-and-console/project-handoff.md`.
 */

import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { seatsFromNotes } from "./orgChart.js";
import { namesIn } from "./ownedProjects.js";

const { mailJoinName } = areaBots;
const { cardMailName } = botFolders;

/** Whether the switch is on: everything but an explicit `off` (or `0`, `false`, `no`). */
export function projectHandoffOn(env) {
  const value = typeof env?.CONTEXT_PROJECT_HANDOFF === "string" ? env.CONTEXT_PROJECT_HANDOFF.trim().toLowerCase() : "";
  return !["off", "0", "false", "no"].includes(value);
}

/** The mail name of the first bot `words` name, by its own name or a position it holds ("Linus (review)", "pos-1"), or null. */
export function botNamed(words, { bots, seats = () => [] }) {
  const mailOf = (name) => {
    const card = bots?.cardOfMail?.(mailJoinName(name)) ?? bots?.cardOf?.(name) ?? null;
    const mail = card === null ? null : cardMailName(card);
    return typeof mail === "string" && mail !== "" && mail !== "tex" ? mail : null;
  };
  for (const name of namesIn(words)) {
    // A person is never read as the bot that shares a position's name.
    if (String(words).trim().startsWith("@")) return null;
    const own = mailOf(name);
    if (own !== null) return own;
    const wanted = mailJoinName(name);
    const seat = seats().find((each) => each.kind === "bot" && each.actor && [each.id, each.name, each.title].some((said) => typeof said === "string" && mailJoinName(said) === wanted));
    const held = seat ? mailOf(seat.actor) : null;
    if (held !== null) return held;
  }
  return null;
}

/** The other bot a holder's block on its own project waits on, or null when the block may stand. */
export function refusedFor(store, bot, on) {
  if (store.projectHandoff !== true) return null;
  const next = botNamed(on, { bots: store.areaRoutines?.bots, seats: () => seatsFromNotes(store.sql) });
  return next === null || next === mailJoinName(bot) ? null : next;
}

/** What a refused block answers. The runner knows it by its first words (`infra/bot-runner/src/work.mjs`). */
export function handOverLine(next) {
  return `Hand it over: a project you hold can't be blocked on another bot. In its about.md set assignee: ${next} and ask: with what ${next} is to do next, then settle this row as done.`;
}
