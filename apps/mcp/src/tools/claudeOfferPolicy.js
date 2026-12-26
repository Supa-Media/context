/**
 * The decision at the Claude offer boundary. Unknown inputs fail closed: the
 * caller must obtain these facts for the authenticated person, not from the
 * model. In particular an empty or partial connection read is not "none".
 * See projects/context-first-connection/brief.md (SUPA-349).
 */
export function mayOfferClaude({ rollout, team, textConnectionProved, ownChat, aiConnection, offered } = {}) {
  const permitted = rollout === "team" ? team === true : rollout === "everyone" && textConnectionProved === true;
  return permitted && ownChat === true && aiConnection === "none" && offered === false;
}

/**
 * A single person's offer facts. Events are monotonic and idempotent. Callers
 * must persist the transition atomically and only record an offer after the
 * message is actually sent; reading eligibility must never consume the offer.
 */
export function recordClaudeOfferEvent(record, event, at) {
  if (!Number.isFinite(at) || at < 0) throw new TypeError("event time must be a non-negative timestamp");
  const current = record ?? {};
  if (event === "offered") return current.offeredAt === undefined ? { ...current, offeredAt: at } : current;
  if (event === "yes") {
    if (current.offeredAt === undefined || at < current.offeredAt) return current;
    return current.yesAt === undefined ? { ...current, yesAt: at } : current;
  }
  if (event === "connected") {
    if (current.offeredAt === undefined || at < current.offeredAt) return current;
    return current.connectedAt === undefined ? { ...current, connectedAt: at } : current;
  }
  throw new TypeError("unknown Claude offer event");
}

/** Counts distinct people; connection counts use the brief's seven-day window. */
export function countClaudeOffers(records) {
  let offers = 0;
  let yeses = 0;
  let connections = 0;
  for (const record of records) {
    if (!Number.isFinite(record?.offeredAt)) continue;
    offers += 1;
    if (Number.isFinite(record.yesAt) && record.yesAt >= record.offeredAt) yeses += 1;
    if (Number.isFinite(record.connectedAt) && record.connectedAt >= record.offeredAt && record.connectedAt <= record.offeredAt + 7 * 24 * 60 * 60 * 1000) connections += 1;
  }
  return { offers, yeses, connections };
}
