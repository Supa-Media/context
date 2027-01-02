/**
 * The person object's answers (`workspaceStore/access.js` has the contract): the `person.*` calls, served by the
 * personal workspace's own object over `workspaceStore/personRows.js`. Each call names the personal workspace it is
 * meant for, and the object pins the first workspace it sees (`rows.pinWorkspace`), as every `ws.*` call does, so a
 * call meant for one person can never land in another's object.
 */

import { ACCESS_OPS, AccessRowRefused } from "./access.js";
import { neverRefreshed, sessionFor, withoutHashes } from "./personRows.js";
import { BOUND_OPS, BOUND_PREFIX } from "./personBound.js";
import { TEXTING_OPS } from "./personTexting.js";
import { FLAGS_OPS } from "./personFlags.js";
import { PHONES_OPS } from "./personPhones.js";
import { servePhones } from "./phoneSend.js";

const TABLE_OF = { reach: "reach", shared: "shared", connections: "connections" };

/** `person.<table>.<verb>` for the five calls every table answers, else null. */
function tableCall(op) {
  const match = /^person\.(reach|shared|connections)\.(put|remove|list|snapshot|digest)$/.exec(op);
  return match === null ? null : { table: TABLE_OF[match[1]], verb: match[2] };
}

/**
 * `{userId, emails}` → `{workspaces: [{workspaceId, at, grants}]}`: where rows were shared with this person by name, from
 * the inboxes of their account and of each address the control plane says they have confirmed (`grantInbox.js`). One
 * entry a workspace and inbox, only a suggestion: each workspace's own object judges its rows (`ws.grants.list`).
 */
export const SHARED_FIND = "person.shared.find";
const MAX_ADDRESSES = 20;

async function sharedFound(store, { userId, emails }) {
  if (typeof userId !== "string" || userId === "" || (store.person.person() ?? userId) !== userId) throw new AccessRowRefused("this object is another person's");
  if (!Array.isArray(emails) || emails.length > MAX_ADDRESSES || !emails.every((email) => typeof email === "string" && email !== "")) throw new AccessRowRefused("a person's confirmed addresses");
  const inboxes = store.inboxes ?? null;
  if (inboxes === null) return { workspaces: [] };
  const found = await Promise.all([{ kind: "user", id: userId }, ...emails.map((id) => ({ kind: "email", id }))].map((who) => inboxes.list(who)));
  return { workspaces: found.flat() };
}

export const isPersonCall = (op) => typeof op === "string" && op.startsWith("person.");

/**
 * One `person.*` call. `store.person` is `personRows(sql)`; `store.rows` the workspace rows, whose pin names the
 * object's workspace. Answers JSON; a refused row is `422 refused`, as tree rows are.
 */
export async function servePersonCall(store, op, fields, now = Date.now()) {
  const person = store.person;
  try {
    store.rows.pinWorkspace(fields.personalWorkspaceId);
    const call = tableCall(op);
    if (call !== null) {
      switch (call.verb) {
        case "put": {
          const answer = person.put(call.table, fields.rows);
          if (call.table === "connections") await indexConnections(store, fields.rows, fields.personalWorkspaceId);
          return Response.json(answer);
        }
        case "remove":
          return Response.json(person.remove(call.table, fields.keys, fields.at));
        case "list":
          return Response.json(person.list(call.table, fields));
        case "snapshot": {
          const answer = person.snapshot(call.table, fields);
          if (call.table === "connections") await indexConnections(store, fields.rows, fields.personalWorkspaceId);
          return Response.json(answer);
        }
        case "digest":
          return Response.json(await person.digest(call.table));
      }
    }
    switch (op) {
      case ACCESS_OPS.SESSION:
        return Response.json({ session: sessionFor(person, fields.tokenHash, now) });
      case ACCESS_OPS.TOUCH:
        return Response.json(touch(person, fields, now));
      case ACCESS_OPS.CONNECTIONS_REVOKE:
        if (String(fields.grantId).startsWith(BOUND_PREFIX)) return Response.json(person.bound.end(fields.grantId, now));
        return Response.json(person.revoke(fields.grantId, fields.at));
      case ACCESS_OPS.CONNECTIONS_ROTATE:
        return Response.json(person.rotate(fields, now));
      case ACCESS_OPS.CONNECTIONS_REVOKE_TOKEN:
        return Response.json(person.revokeToken(fields, now));
      case ACCESS_OPS.CONNECTIONS_ENDED:
        return Response.json(person.ended(fields.grantIds, now));
      case ACCESS_OPS.PERSON_PIN:
        return Response.json(person.pin(fields.userId));
      case ACCESS_OPS.PERSON_HOME:
        return Response.json({ home: person.setHome(fields.home) });
      case TEXTING_OPS.PUT:
        return Response.json(person.texting.put(fields.record));
      case TEXTING_OPS.GET:
        return Response.json({ record: person.texting.get() });
      case TEXTING_OPS.OPEN:
        return Response.json(person.texting.open(fields, now));
      case TEXTING_OPS.OPEN_FOR:
        return Response.json(person.texting.openFor(fields, now));
      case BOUND_OPS.KEEP:
        return Response.json(person.bound.keep(fields.row, now));
      case FLAGS_OPS.PUT:
        return Response.json(person.flags.put(fields.record));
      case FLAGS_OPS.GET:
        return Response.json({ record: person.flags.get() });
      case PHONES_OPS.SAVE:
      case PHONES_OPS.REMOVE:
      case PHONES_OPS.STATE:
      case PHONES_OPS.OPEN:
      case PHONES_OPS.SIGNED_OUT:
      case PHONES_OPS.ALERT:
        // The account goes: every Tex session it still has, as its connections do, and the person's own choices.
        if (op === PHONES_OPS.SIGNED_OUT && fields.all === true) {
          person.texting.revokeAll(now);
          person.choices.clear();
        }
        return Response.json(await servePhones(store, op, fields, now, PHONES_OPS));
      case SHARED_FIND:
        return Response.json(await sharedFound(store, fields));
      case ACCESS_OPS.PERSON_STATE:
        return Response.json({ home: person.home(), person: person.person() });
      default:
        return Response.json({ error: "unknown_op" }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof AccessRowRefused || error?.name === "WorkspaceRowRefused") return Response.json({ error: "refused", message: error.message }, { status: 422 });
    throw error;
  }
}

/**
 * Write the index for every refresh hash a kept connection carries, before answering, so a copy that reported done
 * is findable from its old refresh token. A failed index fails the call, and the copy is sent again.
 *
 * The app's own connection has none, nor has a bot run's or a scheduled turn's: its refresh hash is of a value nobody was given (`apps/convex/functions/
 * agentGrant.ts`), so no token can ever ask for it. Indexing it made a new object on every mint, for good, and every
 * read in the app waited for that (2026-12-23).
 */
async function indexConnections(store, rows, personalWorkspaceId) {
  if (typeof store.indexRefresh !== "function" || !Array.isArray(rows)) return;
  const hashes = new Set();
  for (const row of rows) if (!neverRefreshed(row?.clientId ?? "")) for (const hash of [row?.refreshHash, row?.previousRefreshHash]) if (typeof hash === "string") hashes.add(hash);
  for (const hash of hashes) await store.indexRefresh(hash, personalWorkspaceId);
}

/** When a live connection was last used, at most once a minute so a busy client does not write on every call. */
function touch(person, { tokenHash }, now) {
  const row = person.connectionByToken(tokenHash);
  if (row === null || row.status !== "active") return { touched: false };
  if (Number.isFinite(row.lastUsedAt) && now - row.lastUsedAt < 60_000) return { touched: false };
  person.put("connections", [{ ...row, lastUsedAt: now, at: Math.max(now, row.at) }]);
  return { touched: true, connection: withoutHashes({ ...row, lastUsedAt: now }) };
}
