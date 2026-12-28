/** write_note's `seat_check` argument (`tools/notes/seatCheck.js`). */
export const SEAT_CHECK = {
  type: "object",
  description:
    "write action seat_check: a project step of type 'subagent approval' is checked by a fresh subagent for the seat (position) its lifecycle.csv row names. " +
    "start { project, step, version } opens a check and answers a short brief with a one-time ticket to give a new subagent; open { project, step, ticket } tells that subagent what to check; " +
    "verdict { project, step, ticket, result, reasons } records pass (done) or fail (failed) in the row and mails the verdict to whoever ran it, in the project's mail. Nothing else marks such a step done.",
  properties: {
    op: { type: "string", enum: ["start", "open", "verdict"] },
    project: { type: "string", description: "The project's folder, e.g. projects/x." },
    step: { type: "string", description: "The step's id in lifecycle.csv, e.g. code-check." },
    version: { type: "string", description: "start: the one exact version to check: a pull request link and its commit, or a note's path." },
    ticket: { type: "string", description: "open and verdict: the ticket the brief carries." },
    result: { type: "string", enum: ["pass", "fail"], description: "verdict: pass or fail." },
    reasons: { type: "string", description: "verdict: what decided it, at most 3,000 characters." },
  },
  required: ["op", "project", "step"],
  additionalProperties: false,
};
