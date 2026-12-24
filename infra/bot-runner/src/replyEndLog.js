/** The runner's side of `replyEnds.mjs`: reads how each quick reply ended from the box and logs each once. */

import { HUMAN_STATS } from "./humanReplyPlan.mjs";
import { fromPerson } from "./personFirst.mjs";
import { MAX_ENDS, OUTCOMES, REASON } from "./replyEnds.mjs";
import { within } from "./within.js";

const READ_MS = 10_000;

/** The ends after `last` in `human-stats.json`'s text, checked, since the box is untrusted: anything unexpected is dropped. */
export function newEnds(text, last = 0) {
  let raw = null;
  try { raw = JSON.parse(text); } catch { return []; }
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  return (Array.isArray(raw?.ends) ? raw.ends : []).slice(-MAX_ENDS)
    .filter((end) => count(end?.n) > last && OUTCOMES.includes(end.outcome) && REASON.test(end.reason))
    .map((end) => ({ n: end.n, outcome: end.outcome, reason: end.reason, sent: end.sent === true, toInbox: end.toInbox === true, mode: ["forked", "coordinator"].includes(end.mode) ? end.mode : "fresh", durationMs: count(end.durationMs), waitMs: count(end.waitMs), ...(end.mode === "coordinator" ? { turns: Math.min(99, count(end.turns) ?? 0) } : {}) }));
}

/**
 * Logs the ends a run has not logged yet. Only for a run a person wrote to, or a coordinator's, whose people arrive
 * during the run (`replyEnds.mjs` `coordinatorEnds`); a failed read is left for the next one.
 */
export async function logReplyEnds({ container, storage, run, log }) {
  if (!run.coordinator && !(run.asks ?? []).some(fromPerson)) return;
  try {
    const seen = await storage.get("replyEnds");
    const last = seen?.run === run.startedAt ? seen.n : 0;
    const out = await within(container.exec(["head", "-c", "65536", HUMAN_STATS], { stderr: "ignore" }).then((p) => p.output()), READ_MS, "reply ends");
    const ends = newEnds(new TextDecoder().decode(out.stdout), last);
    if (!ends.length) return;
    await storage.put("replyEnds", { run: run.startedAt, n: Math.max(...ends.map((end) => end.n)) });
    for (const { n: _n, ...end } of ends) log({ event: "human_reply_end", ...end });
  } catch {
    // Logs only: they never hold up a run.
  }
}
