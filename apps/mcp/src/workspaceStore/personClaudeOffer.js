/** A person's own Claude offer history. Not exposed as a person operation until
 * the authenticated Tex door can establish the source of each event. */
import { recordClaudeOfferEvent } from "../tools/claudeOfferPolicy.js";

export function personClaudeOffer(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS claude_offer (id INTEGER PRIMARY KEY CHECK (id = 1), record TEXT NOT NULL)`);
  function get() {
    const row = sql.exec(`SELECT record FROM claude_offer WHERE id = 1`).toArray()[0];
    return row ? JSON.parse(row.record) : null;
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
