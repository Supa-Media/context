import type { AccessTableDoor } from "./door";
import type { AccessHome } from "./home";

/** Only switched objects own local text sessions. Never used for switch eligibility. */
export function isLocalTextDifference(home: AccessHome, copiedMatches: boolean, skipped: number) {
  return home === "object" && copiedMatches && skipped === 0;
}

/** Diagnostics only. A person object's list omits credentials. Never copy from
 * this projection or use it to decide access or a switch. Return counts only. */
export function emptyDifferences() {
  return { missingActive: 0, missingRevoked: 0, extraActive: 0, extraRevoked: 0, policy: 0, revokedInObject: 0, revokedInCopy: 0, target: 0, scopes: 0, machineMissing: 0, machineChanged: 0, expiry: 0, display: 0, noVisibleDifference: 0, incomplete: 0, unclassified: 0 };
}

type Listing = { grantId: string; clientId: string; workspaceId: string; status: string; scopes: string[]; machine: boolean | null; expiresAt: number; clientName: string | null; createdAt: number | null };

function index(rows: unknown[]) {
  const result = new Map<string, Listing>();
  for (const value of rows) {
    const row = value as Listing;
    if (!row?.grantId || result.has(row.grantId) || !Array.isArray(row.scopes)) throw new Error("Invalid connection listing");
    if (row.clientId === "context_texts" && row.grantId.startsWith("texts_")) continue;
    result.set(row.grantId, row);
  }
  return result;
}

export async function explainConnections(table: AccessTableDoor, expected: unknown[], count: number) {
  const delta = emptyDifferences();
  try {
    if (!table.list) throw new Error("No listing");
    const rows: unknown[] = [];
    let after: string | null = null;
    for (let page = 0; page < 16; page++) {
      const result = await table.list({ after, limit: 250 });
      rows.push(...result.rows);
      after = result.next;
      if (after === null) break;
    }
    if (after !== null || rows.length !== count) throw new Error("Listing changed");
    const actual = index(rows);
    for (const [key, row] of index(expected)) {
      const found = actual.get(key);
      if (!found) {
        delta[row.status === "revoked" ? "missingRevoked" : "missingActive"]++;
        continue;
      }
      actual.delete(key);
      const status = found.status !== row.status;
      const target = found.workspaceId !== row.workspaceId || found.clientId !== row.clientId;
      const scopes = JSON.stringify([...found.scopes].sort()) !== JSON.stringify([...row.scopes].sort());
      const machine = found.machine !== row.machine;
      if (status) delta[found.status === "revoked" ? "revokedInObject" : "revokedInCopy"]++;
      if (target) delta.target++;
      if (scopes) delta.scopes++;
      if (machine) delta[found.machine == null ? "machineMissing" : "machineChanged"]++;
      if (status || target || scopes || machine) delta.policy++;
      else if (found.expiresAt !== row.expiresAt) delta.expiry++;
      else if (found.clientName !== row.clientName || found.createdAt !== row.createdAt) delta.display++;
    }
    for (const row of actual.values()) delta[row.status === "revoked" ? "extraRevoked" : "extraActive"]++;
    if (Object.values(delta).every((value) => value === 0)) delta.noVisibleDifference++;
    return delta;
  } catch {
    return { ...emptyDifferences(), unclassified: 1 };
  }
}
