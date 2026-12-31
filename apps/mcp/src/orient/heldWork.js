/**
 * What a check-in says of work that has one holder (`apps/objectApps.js` `holder`, `refused`): who it waits on until
 * then, and why its holder can't block it on somebody else.
 */

/** What work somebody else holds waits for: its end, or its coming back from a person who answered or a manager. */
export const HELD_UNTIL = "the assignee finishes it or gives it back";

/** What a refused block answers. The runner knows it by its first words (`infra/bot-runner/src/work.mjs`). */
export function handOverLine(next) {
  if (next.startsWith("@")) {
    const handle = next.slice(1);
    return `Hand it over: a project you hold can't be blocked on a person with a mailbox. In its about.md set assignee: ${handle} and ask: with the one thing ${handle} is to answer or do, in plain words, then settle this row as done. It reaches them as an ask, and comes back to you when they answer, or after a day so you can follow up.`;
  }
  return `Keep it: a project you hold can't be blocked on another bot, and it stays yours. Have a fresh subagent do what you need from ${next}, as the seat ${next} holds (a lifecycle step of type subagent approval: write action seat_check), put a question no policy answers to write action ask_lead, or go on with the next step that doesn't need it. If a pull request or another project has to land first, name that and a date instead.`;
}
