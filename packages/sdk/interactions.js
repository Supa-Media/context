/** A single rule for who owes the next action. Only the gateway may authorize it. */
export function nextTurn(type, { from, to }) {
  if (type === "ask") return { next: "answer", who: to };
  if (type === "answer") return { next: "accept", who: from };
  if (type === "accept" || type === "update") return null;
  throw new TypeError("Unknown interaction");
}

/** One pending obligation, however it reached the inbox. Original records retain authority. */
export const messageTypes = Object.freeze(["ask", "answer", "accept", "update"]);
const kinds = ["response", "decision", "approval", "work"];
const text = value => typeof value === "string" ? value.trim() : "";
const first = (...values) => values.map(text).find(Boolean) ?? "";

/** Suggest wording only. This result never changes consent, permissions or routing. */
export function expectedResponse(row) {
  if (row.approval === true || row.source === "review") return "approval";
  if (kinds.includes(row.expects)) return row.expects;
  const words = first(row.request, row.body, row.topic, row.excerpt).slice(0, 2048).toLowerCase();
  // A direct request can be followed by explanatory questions or instructions.
  if (/\b(?:yes or no[,:]?\s+may\s+|may (?:your|our|the|[\w’'-]+['’]s) (?:bot|assistant|team)\b)/.test(words)) return "approval";
  if (/(?:^|[.!?:]\s+)(?:@[\w.-]+[,:]?\s+)?(?:can|could|would|will) you (?:please )?(?:press|click|run|try|verify|test|upload|send|build|fix|check|write|install|open|update)\b|^(?:please )?(?:press|click|tap)\b/.test(words)) return "work";
  if (/^(?:(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+) (?:checks|tests|tasks|steps)\b)[\s\S]*?\b1[.)]\s/.test(words)) return "work";
  if (/\b(?:may|can|could|shall) (?:i|we)\b|\b(?:do you approve|please approve|permission to|sign off on|authorize|allow us to)\b/.test(words)) return "approval";
  if (/\b(?:which|choose|pick|decide|whether|should we|should i)\b|\b(?:revive|reactivate|ship|launch|keep|enable|schedule)\b[^?\n]{0,100}\bor\b/.test(words)) return "decision";
  if (/\b(?:what|when|why|how|where|who|tell me)\b/.test(words)) return "response";
  if (/\b(?:test|run|press|fix|check|review|build|update|write|upload|design|deploy|implement|verify|send|prepare|create|install|remove|complete|try)\b/.test(words)) return "work";
  return "response";
}

export function interactionOf(row) {
  const id = first(row.ask, row.id);
  const key = first(row.key, row.by);
  const source = key.startsWith("lifecycle:") ? "lifecycle"
    : key === "finished" || key === "assignee" ? "project" : text(row.source) || "comment";
  const supplied = id && row.interaction?.id === id ? row.interaction : null;
  const answered = row.answer === "done" || row.answer === "cant" || key === "finished";
  const type = answered ? "answer" : "ask";
  const body = key === "finished" ? text(row.topic)
    : first(supplied?.body, row.request, row.body, row.topic, row.excerpt);
  return {
    id, source: first(supplied?.source, source), body,
    ...(type === "ask" && source !== "review" && !row.approval && !kinds.includes(row.expects) && (!supplied || supplied.inferred) ? { inferred: true } : {}),
    ...(source === "project" && key === "assignee" && (supplied?.stale === true || /^none(?:$|\s*[—–-]\s+)/i.test(body)) ? { stale: true } : {}),
    type, next: nextTurn(type, row).next,
    expects: expectedResponse({ source, approval: row.approval, expects: row.expects ?? supplied?.expects, body }),
    from: first(row.answered_by, row.from) || null,
    to: first(row.waiting_on, row.to) || null,
    thread: text(row.thread) || null, note: text(row.note) || null,
    key: first(supplied?.key, key) || null,
    created_at: row.since ?? null,
  };
}

/** /files/mail requests. The host supplies its signed-in transport and retry policy.
 * Only the gateway knows who is acting and what the current thread permits. */
export const interactionRequest = Object.freeze({
  pending: () => ({ ask: "asks" }),
  history: thread => ({ ask: "thread", thread }),
  ask: start => ({ start }),
  answer: input => "ask" in input ? { answerAsk: input } : { reply: input },
  update: reply => ({ reply: { ...reply, update: true } }),
  accept: ({ thread, text }) => ({ accept: { thread, ...(text === undefined ? {} : { text }) } }),
  close: thread => ({ close: thread }),
  settle: (asks, reason, cant = false) => ({ closeAsks: { asks, reason, ...(cant ? { cant } : {}) } }),
});
export function createInteractions(send) {
  return Object.freeze(Object.fromEntries(Object.entries(interactionRequest).map(([name, request]) =>
    [name, (...args) => send(request(...args))])));
}
