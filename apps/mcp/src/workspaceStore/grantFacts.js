/**
 * Who each group and address named on this workspace's rows is, as the control plane resolves them
 * (`apps/convex/functions/lib/accessObjects/grantFacts.ts`): a group's id to its name, an address to the account that
 * holds it. Kept apart from the member rows, and answered by no read: only `rowNames.js` asks.
 *
 * Sent whole, at the time the control plane read them; an older send is ignored. What is not named here is not known.
 */

import { WorkspaceRowRefused } from "./rows.js";

const SCHEMA = [`CREATE TABLE IF NOT EXISTS ws_grant_facts (kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT, PRIMARY KEY (kind, id))`];
const AT = "grantFacts:at";
/** The most groups and addresses one workspace's rows name here (`GRANT_FACTS_CAP` in the control plane). */
export const MAX_GRANT_FACTS = 1000;
export const GRANT_FACTS_PUT = "ws.grantFacts.put";
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const text = (value, max) => typeof value === "string" && value !== "" && value.length <= max;
const folded = (kind, id) => (kind === "email" ? id.trim().toLowerCase() : id);

function checkFact(row) {
  if (!row || typeof row !== "object" || (row.kind !== "group" && row.kind !== "email") || !text(row.id, 320)) throw new WorkspaceRowRefused("a grant fact names a group or an address");
  if (row.value !== null && !text(row.value, 128)) throw new WorkspaceRowRefused("a grant fact says who it is, or nobody");
  return { kind: row.kind, id: folded(row.kind, row.id), value: row.kind === "group" && row.value !== null ? row.value.trim().replace(/^@/, "").toLowerCase() : row.value };
}

export function grantFacts(sql) {
  for (const statement of SCHEMA) sql.exec(statement);
  const heldAt = () => Number(all(sql.exec("SELECT value FROM ws_meta WHERE name = ?", AT))[0]?.value ?? -1);
  return {
    /** The addresses named here that are `userId`'s account. */
    addressesOf(userId) {
      return all(sql.exec("SELECT id FROM ws_grant_facts WHERE kind = 'email' AND value = ?", userId)).map((row) => row.id);
    },
    /** Replace them all, unless those held were read later. Inside the caller's transaction. */
    put(rows, at) {
      if (!Array.isArray(rows) || rows.length > MAX_GRANT_FACTS || !Number.isFinite(at) || at < 0) throw new WorkspaceRowRefused("grant facts come as a list and a clock");
      const checked = rows.map(checkFact);
      if (heldAt() > at) return { kept: false };
      sql.exec("DELETE FROM ws_grant_facts");
      for (const row of checked) sql.exec("INSERT INTO ws_grant_facts (kind, id, value) VALUES (?, ?, ?) ON CONFLICT(kind, id) DO UPDATE SET value = excluded.value", row.kind, row.id, row.value);
      sql.exec("INSERT INTO ws_meta (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", AT, String(at));
      return { kept: true };
    },
    /** The group's name or the address's account; `null` for nobody, `undefined` when not known. */
    of(kind, id) {
      const row = all(sql.exec("SELECT value FROM ws_grant_facts WHERE kind = ? AND id = ?", kind, folded(kind, id)))[0];
      return row === undefined ? undefined : row.value ?? null;
    },
  };
}
