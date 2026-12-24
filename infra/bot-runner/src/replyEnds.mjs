/**
 * How each quick reply to a person ended (`humanReply.mjs`), in the runner's logs: `human_reply_end` with the outcome, how
 * long the message waited for the slot and how long the reply took. Before this the logs said only that a message
 * reached the slot, so a reply that came eight minutes later could not be explained (2026-12-23). Never what anyone
 * wrote, nor who or where. The reply slot runs in the box, which has no log of its own, so it keeps the ends in
 * `human-stats.json` and the runner reads and logs them (`replyEndLog.js`). Used on both sides: no Node built-ins, and
 * no import, since the box holds only what its image copies.
 */

/** The box keeps this many of the newest ends. */
export const MAX_ENDS = 20;

/**
 * `answered`: the session ended well and sent mail. `no_reply`: it ended well and sent none, which is right when the
 * message was already answered. The others hand the message back to the main session's inbox.
 */
export const OUTCOMES = ["answered", "no_reply", "timed_out", "model_error"];
export const REASON = /^(?:ok|(?:fork-)?(?:timeout|spawn|is-error|no-result|turn-failed|not-run|exit-(?:null|\d{1,3})))$/;

/** Whether a mail with text was sent, from a reply's JSONL output: Claude's tool calls and their results, or Codex's. */
export function sentReply(stdout) {
  const asked = new Set();
  const isMail = (name, input) => /(?:^|_)write(?:_note)?$/.test(name ?? "") && (input?.action === "mail" ? typeof input.args?.text === "string" : typeof input?.mail?.text === "string");
  for (const line of String(stdout ?? "").split(/\r?\n/)) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    const item = event?.type === "item.completed" ? event.item : null;
    if (item?.type === "mcp_tool_call") {
      let input = item.arguments;
      if (typeof input === "string") try { input = JSON.parse(input); } catch { input = null; }
      if (isMail(item.tool, input) && item.status === "completed" && !item.error && item.result?.is_error !== true && item.result?.isError !== true) return true;
    }
    for (const part of Array.isArray(event?.message?.content) ? event.message.content : []) {
      if (part?.type === "tool_use" && isMail(part.name, part.input)) asked.add(part.id);
      if (part?.type === "tool_result" && asked.has(part.tool_use_id) && part.is_error !== true) return true;
    }
  }
  return false;
}

/** One end as the box keeps it. `n` counts the run's replies from 1, so the runner logs each once. */
export function replyEndOf({ n, outcome, sent, mode, durationMs, waitMs }) {
  const how = outcome.ok ? (sent ? "answered" : "no_reply") : outcome.reason.endsWith("timeout") ? "timed_out" : "model_error";
  return { n, outcome: how, reason: outcome.reason, sent, toInbox: !outcome.ok, mode, durationMs: Math.round(durationMs), waitMs: Math.round(waitMs) };
}

/**
 * A coordinator has no reply slot (`coordinator.mjs`): its own turns answer people. So its ends are the people a turn
 * was shown who are no longer waiting after it: how long each had waited since the loop first saw them, how long that
 * turn took and how many turns had shown them. `stats` is `human-stats.json` as read (or null) and `first` maps a
 * person's key to when the loop first saw it; answers the file to write, or null when nobody was answered. Keys stay
 * in the box: an end never says who or where.
 */
export function coordinatorEnds({ stats, before, after, first, asked, at, durationMs }) {
  const waiting = new Set((after?.people ?? []).map((p) => p.key));
  const done = (before?.people ?? []).filter((p) => typeof p?.key === "string" && !waiting.has(p.key));
  if (!done.length) return null;
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
  const next = { ...(stats && typeof stats === "object" && !Array.isArray(stats) ? stats : {}) };
  next.ends = Array.isArray(next.ends) ? [...next.ends] : [];
  next.started = count(next.started);
  for (const p of done) {
    next.started += 1;
    next.ends.push({ n: next.started, outcome: "answered", reason: "ok", sent: true, toInbox: false, mode: "coordinator",
      durationMs: Math.round(durationMs), waitMs: Math.max(0, Math.round(at - (first.get(p.key) ?? at))), turns: Math.min(99, count(asked.get(p.key))) });
    first.delete(p.key);
  }
  next.ends = next.ends.slice(-MAX_ENDS);
  return next;
}
