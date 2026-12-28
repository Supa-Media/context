/**
 * The next one to act holds the project (SUPA-473; Seyi, 2026-12-25: "every single project should have an assignee on the
 * hook for moving it forward", and "Is there a way we can have it so that a project must Always stay in someones inbox").
 *
 *   - **A project never waits on another bot, and never moves to one** (Seyi, 2026-12-27: "most bots should be able to
 *     complete their work even if other bots are paused"). A block on another bot is refused: its holder keeps the
 *     project and has a fresh subagent stand in for that bot's seat (`tools/notes/seatCheck.js`). Waiting on a date or a
 *     check is still a block: nobody could go on.
 *   - **Waiting on a person who has a mailbox is a handoff** (Seyi, 2026-12-26: "if its a person, why isnt the person the assignee
 *     and therefore in that persons mail"). The project is given to them, which asks them (`assigneeRoutes.js`), and it
 *     comes back to the bot that passed it once they answer, or after a quiet day (`projectLimits.js`).
 *   - **The one it is passed to is looked at now,** not at its next hourly look (`workWake.js` `soon`).
 *
 * One that nobody moves goes up to its owner after a while (`projectLimits.js`).
 * An active project with no `assignee:` line is its builder's, else its owner's (`ownedProjects.js` `actingHolder`).
 * On by default; `CONTEXT_PROJECT_HANDOFF=off` (or `0`, `false`, `no`) turns all of these but the acting holder off. Longer form:
 * `docs/decisions/app-and-console/project-handoff.md`.
 */

import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { seatsFromNotes } from "./orgChart.js";
import { namesIn } from "./ownedProjects.js";
import { personNamed } from "./personNamed.js";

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

/**
 * The bot a handle names when no person here has that name ("@steve-jobs"), or null. Without this, a bot refused a block on
 * another bot wrote it as a person and the block stood (2026-12-26). Null too when the people here can't be read.
 */
function botByHandle(store, words) {
  const [name] = namesIn(words);
  if (!String(words).trim().startsWith("@") || name === undefined || typeof store.areasRootNow !== "function" || !store.areasRootNow()) return null;
  if (personNamed({ facts: store.facts, rows: store.rows, areasRoot: store.areasRootNow }, name) !== null) return null;
  return botNamed(name, { bots: store.areaRoutines?.bots });
}

/** The person with a mailbox `words` name, by handle, card or the position they hold, as `@handle`, or null. */
export function reachedPerson(store, words, seats) {
  const [name] = namesIn(words);
  if (name === undefined || typeof store.areasRootNow !== "function") return null;
  const wanted = mailJoinName(name);
  const seat = seats().find((each) => each.kind === "human" && each.handle && [each.id, each.name, each.title].some((said) => typeof said === "string" && mailJoinName(said) === wanted));
  const person = personNamed({ facts: store.facts, rows: store.rows, areasRoot: store.areasRootNow }, seat?.handle ?? name);
  return person !== null && store.lifecycleAsks?.unreached?.([person]).length === 0 ? person : null;
}

/** Who a holder's block on its own project waits on, another bot or a person (`@handle`), or null when the block may stand. */
export function refusedFor(store, bot, on) {
  if (store.projectHandoff !== true) return null;
  const seats = () => seatsFromNotes(store.sql);
  const next = botNamed(on, { bots: store.areaRoutines?.bots, seats }) ?? botByHandle(store, on);
  if (next === null) return reachedPerson(store, on, seats);
  return next === mailJoinName(bot) ? null : next;
}

/** What a refused block answers. The runner knows it by its first words (`infra/bot-runner/src/work.mjs`). */
export function handOverLine(next) {
  if (next.startsWith("@")) {
    const handle = next.slice(1);
    return `Hand it over: a project you hold can't be blocked on a person with a mailbox. In its about.md set assignee: ${handle} and ask: with the one thing ${handle} is to answer or do, in plain words, then settle this row as done. It reaches them as an ask, and comes back to you when they answer, or after a day so you can follow up.`;
  }
  return `Keep it: a project you hold can't be blocked on another bot, and it stays yours. Have a fresh subagent do what you need from ${next}, as the seat ${next} holds (a lifecycle step of type subagent approval: write action seat_check), put a question no policy answers to write action ask_lead, or go on with the next step that doesn't need it. If a pull request or another project has to land first, name that and a date instead.`;
}
