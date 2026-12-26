/** A person's own Claude offer history. Internal object operations are not a
 * Tex action; event provenance must be established before they are called. */
import { recordClaudeOfferEvent } from "../tools/claudeOfferPolicy.js";
import { ACCESS_HOMES } from "./access.js";

// Internal person-object calls only. A caller must establish event provenance
// before invoking RECORD; these operations are not a model or Tex action.
export const CLAUDE_OFFER_OPS = Object.freeze({ GET: "person.claudeOffer.get", RECORD: "person.claudeOffer.record", CONNECTION: "person.claudeOffer.connection" });

/** Only the person's authoritative, complete table can prove there is no AI grant.
 * Context's own clients are excluded, as in the first-day connection export.
 * Return no client names or grant details to the caller. */
export function claudeOfferConnection(person) {
  const userId = person.person();
  if (person.home() !== ACCESS_HOMES.OBJECT || typeof userId !== "string" || !userId.trim()) return "unknown";
  const rows = person.live("connections");
  if (!Array.isArray(rows)) return "unknown";
  for (const row of rows) {
    if (!row || typeof row.clientId !== "string" || row.clientId === "" || !["active", "revoked"].includes(row.status)) return "unknown";
    if (row.status === "active" && !row.clientId.startsWith("context_")) return "connected";
  }
  return "none";
}

export function personClaudeOffer(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS claude_offer (id INTEGER PRIMARY KEY CHECK (id = 1), record TEXT NOT NULL)`);
  function get() {
    const row = sql.exec(`SELECT record FROM claude_offer WHERE id = 1`).toArray()[0];
    if (!row) return null;
    const record = JSON.parse(row.record);
    const validTime = (value) => Number.isFinite(value) && value >= 0;
    if (!record || typeof record !== "object" || Array.isArray(record) || !validTime(record.offeredAt)
      || (record.yesAt !== undefined && (!validTime(record.yesAt) || record.yesAt < record.offeredAt))
      || (record.connectedAt !== undefined && (!validTime(record.connectedAt) || record.connectedAt < record.offeredAt))) {
      throw new TypeError("invalid persisted Claude offer history");
    }
    return record;
  }
  // This synchronous read/transition/write is performed within the person
  // object's event, with no await between the read and write.
  function record(event, at) {
    const before = get();
    const next = recordClaudeOfferEvent(before, event, at);
    if (before === null && Object.keys(next).length === 0) return null;
    sql.exec(`INSERT INTO claude_offer (id, record) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET record = excluded.record`, JSON.stringify(next));
    return next;
  }
  return { get, record };
}
