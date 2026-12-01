/**
 * `answer_report` (`send` action `answer_report`): the team answers one bug report, by its reference, and Tex texts
 * the reply to the person who filed it on their own line (Billy, 2026-12-01; Architect, 2026-12-01, option B).
 *
 * Staff only (`STAFF_ONLY_TOOLS`), and the control plane decides again who is staff. It always waits for a person's
 * yes first (`irreversible.js`): a text cannot be unsent. The hold shows the report's reference, never a number,
 * because the person is the report's own account, which the control plane finds; nothing here names them.
 *
 * Nothing is texted here. The control plane keeps the reply on the report until the reporter's own check-in collects
 * it, appends it to their `tex/attention/` log as a waiting ping, and texts it with any other (`lib/feedback/answers.ts`).
 * The report is stamped answered then, once. The reply is never logged here.
 */

import { toolError, toolText } from "./results.js";

export const ANSWER_REPORT_TOOL = "answer_report";
/** Kept equal to `MAX_ANSWER_CHARS` in `apps/convex/functions/lib/feedback/answers.ts`. */
export const MAX_ANSWER_CHARS = 600;
export const REFERENCE = /^[0-9a-f]{32}$/;

const SAID = {
  queued: "Queued: Tex will text the reply to the person who filed it at their next check-in, and the report is marked answered once it is delivered.",
  not_found: "Not sent: no bug report has that reference (or it was a report about content).",
  already_answered: "Not sent: that report has already been answered, or a reply to it is already waiting.",
  not_texting: "Not sent: the person who filed it has no linked phone, or texting is paused for them.",
  invalid: `Not sent: pass reference (the report's 32-character reference) and message (1 to ${MAX_ANSWER_CHARS} characters).`,
};

/** `{ reference, message }` as the call gave them, checked, or null. */
export function answerArgsOf(args) {
  const reference = typeof args?.reference === "string" ? args.reference.trim().toLowerCase() : "";
  const message = typeof args?.message === "string" ? args.message.replace(/\s+/g, " ").trim() : "";
  if (!REFERENCE.test(reference) || message === "" || message.length > MAX_ANSWER_CHARS) return null;
  return { reference, message };
}

export async function toolAnswerReport(store, args) {
  const given = answerArgsOf(args);
  if (given === null) return toolError(SAID.invalid);
  if (typeof store?.answerReport !== "function") return toolError("Not sent: this deployment cannot answer reports.");
  let answer;
  try {
    answer = await store.answerReport(given.reference, given.message);
  } catch {
    return toolError("Not sent: the control plane could not be reached. Try again later.");
  }
  if (answer === null || answer === undefined) return toolError("Not sent: only Context's staff may answer a report.");
  return answer.status === "queued" ? toolText(SAID.queued) : toolError(SAID[answer.status] ?? SAID.invalid);
}
