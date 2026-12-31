/**
 * What an app reads ahead of a bot's check-in (`apps/notes.js` `beforeCheckIn`) may finish behind the answer, on by
 * default (`store.sweepBehind`): the check-in then waits only briefly for it.
 */
export const CHECK_SWEEP_BEHIND_FLAG = "mcp.check-sweep-behind";
