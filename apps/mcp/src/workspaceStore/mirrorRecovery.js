/**
 * Inventory for a stopped tree copy. The door supplies the old copy, never the answer.
 * Everything here runs synchronously in the workspace object: no other request can
 * change its tree between the row, access, and outbox reads. Never call put, apply,
 * or refusedAccess.lay here. Even a matching inventory is not permission to switch.
 */
import { checkAccessSet } from "./accessRows.js";
import { digestLine } from "./rows.js";

const LIMIT = 500;
const index = (rows, key) => {
  const found = new Map();
  for (const row of rows) {
    const id = key(row);
    if (!id || found.has(id)) throw new Error("ambiguous recovery entry");
    found.set(id, row);
  }
  return found;
};
const token = (row) => JSON.stringify([row.kind, row.token]);
const grants = (set) => index(set.rows.flatMap(row => row.grantees.map(grant => ({ on: token(row), grant }))),
  ({ on, grant }) => JSON.stringify([on, grant.kind, grant.id]));
const pending = (set) => index(set.pending, entry => JSON.stringify([entry.kind, entry.path]));

function differences(before, current, value) {
  let missing = 0;
  let changed = 0;
  for (const [id, row] of current) {
    if (!before.has(id)) missing++;
    else if (value(row) !== value(before.get(id))) changed++;
  }
  return { missing, changed, extra: before.size - current.size + missing };
}

function checkHeader(raw) {
  if (typeof raw.accounts !== "boolean" || typeof raw.sealsChats !== "boolean" || raw.moving !== 0 ||
      !Number.isSafeInteger(raw.version) || raw.version < 0 || !Array.isArray(raw.pending) ||
      typeof raw.granters !== "boolean" || typeof raw.dated !== "boolean" || (raw.sealsChats && raw.chatHomes == null)) {
    throw new Error("unverified access set");
  }
}

function verified(raw) {
  checkHeader(raw);
  if (raw.granters !== true || raw.dated !== true) throw new Error("unverified grant metadata");
  return checkAccessSet(raw);
}

// A map's insertion order is not part of the policy. Check both the words
// and their keys and never put either in the answer.
const homes = set => JSON.stringify(Object.entries(set.chatHomes ?? {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));

/** Counts relative to the object. Refuse a truncated, moving or unavailable snapshot. */
export function mirrorInventory(store, copy) {
  // Only fixed categories cross the door. Never include an exception or row.
  const refuse = reason => copy?.explain === true ? { served: false, reason } : { served: false };
  let failure = "invalidSnapshot";
  try {
    const { rows, mirror, marks, access, sql } = store;
    if (rows.home() !== "object") return refuse("otherHome");
    if (!marks || marks.behind()) return refuse("behind");
    if (mirror.pending(1).length !== 0) return refuse("outbox");
    const live = rows.list({ limit: LIMIT });
    if (live.after != null || copy.rows.length > LIMIT || copy.access.rows.length > LIMIT) return refuse("sizeLimit");
    // Bound every walk, including tombstones and the overlay tables. If the sentinel
    // is present the inventory would be partial and must not be used.
    const count = query => {
      const size = sql.exec(query, LIMIT + 1).toArray().length;
      if (size > LIMIT) {
        failure = "sizeLimit";
        throw new Error("oversized inventory");
      }
      return size;
    };
    count("SELECT 1 FROM ws_access WHERE token >= '' LIMIT ?");
    const total = count("SELECT 1 FROM ws_rows WHERE id >= '' LIMIT ?");
    const refused = count("SELECT 1 FROM ws_refused_access WHERE part >= '' LIMIT ?");
    const moves = count("SELECT 1 FROM ws_apart WHERE id >= '' LIMIT ?");
    const raw = access.set();
    if (raw == null) return refuse("noAccessSet");
    failure = "objectAccess";
    const current = { ...raw, chatHomes: access.chatHomes() };
    // These reasons explain refusals only. Keep strict validation for both
    // snapshots, even if the legacy metadata flags appear unnecessary.
    if (copy?.explain === true) {
      if (typeof current.accounts !== "boolean" || typeof current.sealsChats !== "boolean" ||
          !Number.isSafeInteger(current.version) || current.version < 0 || !Array.isArray(current.pending)) return refuse("objectHeader");
      if (current.moving !== 0) return refuse("objectMoving");
      if (current.sealsChats && current.chatHomes == null) return refuse("objectChatHomes");
      if (current.granters !== true || current.dated !== true) {
        // Distinguish the case where neither snapshot has grants, without
        // assuming anything about incomplete rows or a malformed copy.
        const normalized = checkAccessSet(current);
        failure = "copyAccess";
        const old = checkAccessSet(copy.access);
        const noGrants = [normalized, old].every(set => set.rows.every(row => row.grantees.length === 0));
        const missing = current.granters === true ? "dates" : current.dated === true ? "grantors" : "both";
        const refusal = refuse(missing + (noGrants ? "Empty" : "WithGrants"));
        if (!noGrants || copy.structure !== true) return refusal;
        // A diagnostic comparison stays a refusal, even if every count is zero.
        // Check raw headers before relying on checkAccessSet's normalized defaults.
        failure = "objectAccess";
        checkHeader(current);
        failure = "copyAccess";
        checkHeader(copy.access);
        failure = "invalidSnapshot";
        return { ...refusal, structure: compare(normalized, old).structure };
      }
    }
    const held = verified(current);
    failure = "copyAccess";
    const old = verified(copy.access);
    failure = "invalidSnapshot";
    const { seq, structure } = compare(held, old);
    return { served: true, verified: true, seq, version: held.version, copyVersion: old.version, ...structure };

    function compare(held, old) {
      const seq = Number(sql.exec("SELECT seq FROM sqlite_sequence WHERE name = 'ws_mirror'").toArray()[0]?.seq ?? 0);
      if (!Number.isSafeInteger(seq) || seq < 0) throw new Error("invalid mirror sequence");
      const byId = row => {
        if (typeof row.id !== "string" || !row.path || !["file", "folder"].includes(row.kind)) throw new Error("invalid recovery row");
        return row.id;
      };
      if (!Array.isArray(copy.rows)) throw new Error("invalid copy rows");
      const heldRows = index(live.rows, byId);
      const copyRows = index(copy.rows, byId);
      const setting = row => JSON.stringify([row.path, row.base]);
      const given = ({ grant }) => JSON.stringify([grant.role, grant.grantedBy, grant.grantedAt]);
      const waiting = entry => JSON.stringify([entry.base, entry.at]);
      const leftOut = access.leftOut();
      if (!Array.isArray(leftOut)) throw new Error("invalid access overlay");
      const structure = {
        rows: differences(copyRows, heldRows, digestLine),
        settings: differences(index(old.rows, token), index(held.rows, token), setting),
        grants: differences(grants(old), grants(held), given),
        pending: differences(pending(old), pending(held), waiting),
        tombstones: total - live.rows.length,
        refused,
        moves,
        leftOut: leftOut.length,
        policyChanged: held.accounts !== old.accounts || held.sealsChats !== old.sealsChats || homes(held) !== homes(old),
      };
      return { seq, structure };
    }
  } catch {
    return refuse(failure);
  }
}
