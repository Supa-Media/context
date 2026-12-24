/**
 * Whose phone an alert address is now (SUPA-376): one small object per address, `phone:<sha256>`, holding the personal
 * workspace of the last person who turned alerts on there. A phone handed to somebody else keeps its address, and the
 * first person's object may never hear they left it (the app deleted without signing out), so a person's object asks
 * here before each alert and drops a phone that is somebody else's.
 *
 * The hash is the "one-way code" of the privacy policy. It outlives the phone, and goes with the account it names
 * (`phoneSend.js` `forgetPerson`), never with one it no longer names.
 */

import { objectByName } from "../objectPlace.js";
import { callTexStore } from "../texStore/wire.js";

export const PHONE_INDEX_OPS = Object.freeze({ SET: "phone.index.set", GET: "phone.index.get", CLEAR: "phone.index.clear" });
export const isPhoneIndexCall = (op) => Object.values(PHONE_INDEX_OPS).includes(op);

const HASH = /^[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** An address's one-way code. */
export async function phoneCode(address) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(address)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** `set(code, personalWorkspaceId)`, `get(address)` → the id or null, `clear(code, personalWorkspaceId)`. `null` without the binding. */
export function phoneIndexClient(env) {
  const namespace = env?.WORKSPACE_STORE;
  if (!namespace || typeof namespace.idFromName !== "function") return null;
  const ask = async (op, hash, fields = {}) => {
    const stub = objectByName(namespace, `phone:${hash}`);
    return await (await callTexStore(stub, op, {}, new TextEncoder().encode(JSON.stringify({ ...fields, hash })))).json();
  };
  return {
    set: async (code, personalWorkspaceId) => (await ask(PHONE_INDEX_OPS.SET, code, { personalWorkspaceId })).personalWorkspaceId,
    get: async (address) => (await ask(PHONE_INDEX_OPS.GET, await phoneCode(address))).personalWorkspaceId ?? null,
    clear: async (code, personalWorkspaceId) => void (await ask(PHONE_INDEX_OPS.CLEAR, code, { personalWorkspaceId })),
  };
}

/** The index object's side. The last person to turn alerts on there has it. */
export function servePhoneIndex(sql, op, { hash, personalWorkspaceId }) {
  const refused = (message) => Response.json({ error: "refused", message }, { status: 422 });
  if (typeof hash !== "string" || !HASH.test(hash)) return refused("an index is named by an address's sha256");
  sql.exec(`CREATE TABLE IF NOT EXISTS phone_index (id INTEGER PRIMARY KEY CHECK (id = 1), person TEXT NOT NULL)`);
  if (op !== PHONE_INDEX_OPS.GET) {
    if (typeof personalWorkspaceId !== "string" || !ID.test(personalWorkspaceId)) return refused("an index names one person object");
    // Only while it still names the account that is going: a phone somebody else has since stays theirs.
    if (op === PHONE_INDEX_OPS.CLEAR) sql.exec(`DELETE FROM phone_index WHERE id = 1 AND person = ?`, personalWorkspaceId);
    else sql.exec(`INSERT INTO phone_index (id, person) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET person = excluded.person`, personalWorkspaceId);
  }
  return Response.json({ personalWorkspaceId: sql.exec(`SELECT person FROM phone_index WHERE id = 1`).toArray()[0]?.person ?? null });
}
