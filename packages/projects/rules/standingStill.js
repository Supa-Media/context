/**
 * How long a project may stand still before it goes up its ladder, and what whoever it reaches is asked
 * (`apps/mcp/src/projects/object/projectLimits.js` keeps count, `projectFinished.js` keeps what waits to be accepted).
 */
import { shortWords } from "../../shared/src/plainWords.cjs";

/** How long a holder may be offline, or leave a project as it was. */
export const LIMIT_MS = 2 * 60 * 60 * 1000;
/** How long nothing may be saved in a project whose holder never checks in here. */
export const AWAY_MS = 24 * 60 * 60 * 1000;
/** Passes between the same two bots within `BOUNCE_MS`: three times there and back. */
export const BOUNCES = 6;
export const BOUNCE_MS = 24 * 60 * 60 * 1000;

/** What the manager is asked, in place of the project's own `ask:`. */
export function raisedAsk({ holder, why }, reason = null) {
  if (why === "cant") return `${holder} can't do this${reason === null ? "" : `: "${reason}"`}. Set assignee to the bot that will carry it to the end and ask to its first step, or drop the project, and take the cant line out.`;
  if (why === "answered") return `${holder} settled what this waited on${reason === null ? "" : `: "${reason}"`}. Take it on: set assignee to yourself, or to the bot that will carry it to the end, and ask to the next step.`;
  const what = {
    offline: `${holder} holds this and has not checked in for over 2 hours.`,
    left: `${holder} holds this, was started for it twice and left it as it was.`,
    away: `${holder} holds this, does not check in here, and nothing in its folder was saved for a day.`,
    bounced: `This went back and forth ${BOUNCES / 2} times today, last to ${holder}.`,
  }[why];
  if (why === "away") return `${what} Find out if they are still on it. If so, save its about.md, which gives it back. If not, set assignee to the bot that will carry it to the end and ask to what it does first.`;
  return `${what} Get it moving: set assignee to the bot that will carry it to the end, or yourself, and ask to what it does first.`;
}

/** What the bot that asked for it is told. */
export const finishedAsk = (by, status) =>
  `${by} marked this ${shortWords(status, 60)}, and you asked for it. Look at what was made. If it is what you asked for, add accepted: with your name to its about.md. If not, set status back to in progress, assignee to ${by} and ask to what is missing.`;
