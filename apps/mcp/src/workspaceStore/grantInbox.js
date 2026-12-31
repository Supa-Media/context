/**
 * What was shared with one person, by whoever shared it: one small object per account and per address, `inbox:<code>`,
 * told by each workspace's own object which of its rows name them (`grantNews.js`). It is how "Shared with me" finds a
 * grant in a workspace the reader is not in (`docs/decisions/storage-and-credentials/privacy-from-the-object.md`,
 * "A workspace object tells people about their grants itself").
 *
 * **An entry only suggests.** It names a workspace and its rows' tokens, never a path, a title or a rule, and opens
 * nothing: every one is judged again by the workspace's object when the list is read (`grantView.js`).
 *
 * The code is keyed by a secret only the gateway holds, so the name of an address's inbox does not give the address
 * away to someone who guesses it, and the object itself keeps neither. Each workspace's entry is the whole of what it
 * grants this person, replaced in one step by a later one: a send that came late can never bring a grant back.
 */

import { objectByName } from "../objectPlace.js";
import { callTexStore } from "../texStore/wire.js";

export const GRANT_INBOX_OPS = Object.freeze({ PUT: "grant.inbox.put", LIST: "grant.inbox.list" });
export const isGrantInboxCall = (op) => Object.values(GRANT_INBOX_OPS).includes(op);

/** The most rows one workspace's entry names, and one list answers: newest first, as the list shows them. */
export const MAX_GRANTS_TOLD = 200;
/** The most workspaces one list reads. */
const MAX_WORKSPACES = 200;
const LABEL = "context grant inbox v1";
const CODE = /^[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const TOKEN = /^[A-Za-z0-9_-]{1,128}$/;

const hex = (bytes) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * The gateway's client, or `null` without the binding or the secret the codes are keyed by. `key` names that secret
 * without giving it: when it changes every inbox is a new object, so what was told under the old one is told again.
 */
export function grantInboxes(env) {
  const namespace = env?.WORKSPACE_STORE;
  const secret = env?.GATEWAY_SECRET;
  if (!namespace || typeof namespace.idFromName !== "function" || typeof secret !== "string" || secret.length < 16) return null;
  const signing = crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const code = async (words) => hex(await crypto.subtle.sign("HMAC", await signing, new TextEncoder().encode(`${LABEL}\0${words}`)));
  const ask = async (op, who, fields) => {
    const name = await code(recipientKey(who));
    return await (await callTexStore(objectByName(namespace, `inbox:${name}`), op, {}, new TextEncoder().encode(JSON.stringify({ ...fields, code: name })))).json();
  };
  return {
    key: async () => (await code("key")).slice(0, 16),
    put: async (who, { workspaceId, seq, grants }) => await ask(GRANT_INBOX_OPS.PUT, who, { workspaceId, seq, grants }),
    list: async (who) => (await ask(GRANT_INBOX_OPS.LIST, who, {})).workspaces,
  };
}

/** One recipient's key: `{kind: "user" | "email", id}`, an address with its case and outer spaces folded. */
export function recipientKey({ kind, id }) {
  return `${kind}:${kind === "email" ? id.trim().toLowerCase() : id}`;
}

/** The inbox object's side. */
export function serveGrantInbox(sql, op, fields) {
  const refused = (message) => Response.json({ error: "refused", message }, { status: 422 });
  if (typeof fields.code !== "string" || !CODE.test(fields.code)) return refused("an inbox is named by its code");
  sql.exec("CREATE TABLE IF NOT EXISTS grant_inbox (workspace TEXT PRIMARY KEY, seq INTEGER NOT NULL, grants TEXT NOT NULL)");
  sql.exec("CREATE INDEX IF NOT EXISTS grant_inbox_latest ON grant_inbox (seq) WHERE grants <> '[]'");
  if (op === GRANT_INBOX_OPS.LIST) {
    const rows = all(sql.exec("SELECT workspace, seq, grants FROM grant_inbox WHERE grants <> '[]' ORDER BY seq DESC LIMIT ?", MAX_WORKSPACES));
    return Response.json({ workspaces: rows.map((row) => ({ workspaceId: row.workspace, at: Number(row.seq), grants: JSON.parse(row.grants) })) });
  }
  const { workspaceId, seq, grants } = fields;
  if (typeof workspaceId !== "string" || !ID.test(workspaceId)) return refused("an entry names its workspace");
  if (!Number.isSafeInteger(seq) || seq <= 0) return refused("an entry has its order");
  if (!Array.isArray(grants) || grants.length > MAX_GRANTS_TOLD || !grants.every(isGrant)) return refused("an entry names its rows");
  // An empty entry stays as a marker, so an older one that comes late is still refused.
  const kept = all(sql.exec("SELECT seq FROM grant_inbox WHERE workspace = ?", workspaceId))[0];
  if (kept !== undefined && Number(kept.seq) >= seq) return Response.json({ kept: false });
  sql.exec(
    "INSERT INTO grant_inbox (workspace, seq, grants) VALUES (?, ?, ?) ON CONFLICT(workspace) DO UPDATE SET seq = excluded.seq, grants = excluded.grants",
    workspaceId, seq, JSON.stringify(grants.map(({ token, kind }) => ({ token, kind }))),
  );
  return Response.json({ kept: true });
}

function isGrant(grant) {
  return grant !== null && typeof grant === "object" && typeof grant.token === "string" && TOKEN.test(grant.token) && (grant.kind === "file" || grant.kind === "folder");
}
