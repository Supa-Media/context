/**
 * What the app's access socket (`accessSockets.js`) reads and writes in a person's own object (the personal
 * workspace's object, `workspace:<personalWorkspaceId>`): the workspaces they are in, what is shared with them by name,
 * and their connected AI clients (thread F of access-in-objects, decided by the owner, 2026-11-01;
 * `docs/decisions/identity-and-access/access-in-objects.md`). Thread B's tables (`personRows.js`) hold the rows.
 *
 * Nothing is served before the object decides for its person (`person.home()` is `object`); until then the app reads
 * Convex. Every read and write checks the reader is the person this object is pinned to (`admit`), so the gateway
 * picking the wrong object could never show one person another's rows.
 *
 * Connections are private to the person who added them, including in workspaces with other owners.
 *
 * The Shared read marker is local to this person and uses only the object clock, and so are the marks of when they last
 * caught up with each workspace's activity (`activity_seen`). When each last had news (`activity_news`) is asked of
 * those workspaces as the app subscribes, and kept nowhere (`activityNews.js`). The app's socket opens again every few
 * minutes (`ACCESS_SOCKET_MAX_MS`), which is how often it is asked again.
 * Taking a connection back (`revoke_connection`): this object is the authority for a connection
 * (`access.js`, writes across objects), so it is revoked here first and the control plane's copy written behind it,
 * asked again with the same clock; still failing, the write answers `copy_behind` though the revocation stands.
 */

import { ACCESS_HOMES } from "./access.js";
import { TEXTS_GROUP_CLIENT_ID } from "./chatConnection.js";
import { newsOf } from "./activityNews.js";
import { CONSOLE_CLIENT_ID, CONTROL_PLANE_CLIENTS, SCHEDULED_CLIENTS, withoutHashes } from "./personRows.js";

/** As `MAX_GRANTS_RETURNED` and the session's workspace cap in the control plane. */
const MAX_RETURNED = 200;
const MIRROR_TRIES = 3;

const refused = (code) => Object.assign(new Error(code), { code });

/**
 * @param {{person: ReturnType<import("./personRows.js").personRows>}} store
 * @param {{mirror?: (personalWorkspaceId: string, change: object) => Promise<void>, now?: () => number, reach?: (workspaceId: string) => {call: Function} | null}} deps
 */
export function personAccessTopics(store, deps = {}) {
  const person = store.person;
  const now = deps.now ?? (() => Date.now());
  const decides = () => person.home() === ACCESS_HOMES.OBJECT && person.person() !== null;
  const mine = (reader) => reader.side === "person" && person.person() === reader.userId;

  const mirrored = async (workspaceId, change) => {
    for (let attempt = 0; attempt < MIRROR_TRIES; attempt += 1) {
      try {
        return await deps.mirror(workspaceId, change);
      } catch {
        // Asked again below.
      }
    }
    throw refused("copy_behind");
  };

  /** Why a connection list is partial, in counts alone: the app asks Convex again for each workspace left out. Said once per cause while this object is awake. */
  const saidPartial = new Set();
  const sayPartial = (counts) => {
    const line = JSON.stringify({ event: "grant_list_partial", ...counts });
    if (saidPartial.size >= 20 || saidPartial.has(line)) return;
    saidPartial.add(line);
    console.log(line);
  };

  /** The workspaces they are in: not a group chat's key, nor the pinned workspace a texting session adds. */
  const mineNow = () => person.live("reach").filter((row) => row.workspaceId !== undefined && !row.pinned).slice(0, MAX_RETURNED);

  const topics = {
    reach: {
      served: decides,
      rows: () =>
        mineNow().map((row) => ({ workspaceId: row.workspaceId, slug: row.slug, kind: row.kind, role: row.role, groups: row.groups, at: row.at })),
    },
    shared_seen: {
      served: decides,
      rows: (reader) => {
        if (!mine(reader)) throw refused("forbidden");
        return { workspaceId: reader.workspaceId, seenAt: person.sharedSeenAt() };
      },
    },
    activity_seen: {
      served: decides,
      rows: (reader) => {
        if (!mine(reader)) throw refused("forbidden");
        return person.activitySeen(now());
      },
    },
    activity_news: {
      served: () => decides() && typeof deps.reach === "function",
      slow: true,
      rows: async (reader) => {
        if (!mine(reader)) throw refused("forbidden");
        return await newsOf(deps.reach, mineNow().map((row) => row.workspaceId), reader.userId);
      },
    },
    shared_to_me: {
      served: decides,
      rows: () =>
        person
          .live("shared")
          .sort((a, b) => b.at - a.at)
          .slice(0, MAX_RETURNED),
    },
    grant_list: {
      served: decides,
      // Only the caller's active app connections. A partial answer must never look like a full management list.
      rows: (reader) => {
        if (!decides()) throw refused("not_served");
        if (!mine(reader)) throw refused("forbidden");
        const time = now();
        const active = person.live("connections").filter((row) =>
          row.status === "active" && !CONTROL_PLANE_CLIENTS.has(row.clientId) &&
          (row.clientId !== CONSOLE_CLIENT_ID || row.expiresAt > time)
        );
        // Older copies lack the trusted desktop classification. Never infer it from a client's display name.
        // An old connection only makes its own workspace incomplete. Older
        // apps see complete:false and keep their original management view.
        const missing = new Set(active.filter(row => row.clientId !== CONSOLE_CLIENT_ID &&
          typeof row.machine !== "boolean").map(row => row.workspaceId));
        const unmarked = missing.size;
        const botRuns = active.filter((row) => row.clientId.startsWith("context_bot_runner_")).length;
        // Fit whole workspaces, smallest first. Never truncate one person's
        // list midway or let a large workspace force every other one to poll.
        if (active.length > MAX_RETURNED) {
          const counts = new Map();
          for (const { workspaceId } of active) {
            if (missing.has(workspaceId)) continue;
            counts.set(workspaceId, (counts.get(workspaceId) ?? 0) + 1);
            if (counts.size + missing.size > 2 * MAX_RETURNED) {
              sayPartial({ active: active.length, botRuns, unmarked, all: true });
              return { complete: false, grants: [] };
            }
          }
          let left = MAX_RETURNED;
          for (const [workspaceId, count] of [...counts].sort((a, b) => a[1] - b[1])) {
            if (count > left) missing.add(workspaceId);
            else left -= count;
          }
        }
        // `unmarked`: workspaces left out for a connection with no desktop mark. `tooMany`: for not fitting the cap.
        if (missing.size) sayPartial({ active: active.length, botRuns, unmarked, tooMany: missing.size - unmarked });
        if (missing.size > MAX_RETURNED) return { complete: false, grants: [] };
        const grants = active
          .filter(row => !missing.has(row.workspaceId))
          .sort((a, b) => (b.createdAt ?? b.at) - (a.createdAt ?? a.at))
          .map((row) => ({
            grantId: row.grantId,
            workspaceId: row.workspaceId,
            clientId: row.clientId,
            clientName: row.clientName ?? undefined,
            scopes: row.scopes,
            status: row.status,
            isMine: true,
            isMachine: row.machine ?? false,
            lastUsedAt: row.lastUsedAt ?? undefined,
            createdAt: row.createdAt ?? undefined,
          }));
        if (missing.size) return { complete: false, missingWorkspaces: [...missing], grants };
        return { complete: true, grants };
      },
    },
    connections: {
      served: decides,
      // Live connections, newest first: what the app's always-open subscriptions read (`listGrants`, `activeOnly`).
      rows: () =>
        person
          .live("connections")
          .filter((row) => row.status === "active" && !SCHEDULED_CLIENTS.has(row.clientId) && row.clientId !== TEXTS_GROUP_CLIENT_ID && !(row.clientId === CONSOLE_CLIENT_ID && row.expiresAt <= now()))
          .sort((a, b) => b.at - a.at)
          .slice(0, MAX_RETURNED)
          .map(({ previousRefreshHash, expiresAt, ...row }) => withoutHashes(row)),
    },
  };

  const ops = {
    async mark_shared_seen(reader) {
      if (!decides()) throw refused("not_served");
      if (!mine(reader)) throw refused("forbidden");
      person.markSharedSeen(now());
      return null;
    },
    /** `agoMs`: how long ago they pressed, for a press kept while the socket was down. An age, so no clock but this one counts. */
    async mark_activity_seen(reader, { workspaceId, agoMs = 0 }) {
      if (!decides()) throw refused("not_served");
      if (!mine(reader)) throw refused("forbidden");
      if (!mineNow().some((row) => row.workspaceId === workspaceId)) throw refused("forbidden");
      if (!Number.isSafeInteger(agoMs) || agoMs < 0) throw refused("bad_time");
      person.markActivitySeen(workspaceId, now(), agoMs);
      return null;
    },
    async revoke_connection(reader, { grantId }) {
      if (!decides()) throw refused("not_served");
      if (!mine(reader)) throw refused("forbidden");
      if (typeof grantId !== "string" || grantId === "") throw refused("bad_grant");
      const held = person.live("connections").find((row) => row.grantId === grantId);
      if (held === undefined || held.status !== "active") return { revoked: false };
      if (typeof deps.mirror !== "function") throw refused("not_served");
      const at = Math.max(now(), held.at + 1);
      const { revoked } = person.revoke(grantId, at);
      await mirrored(reader.workspaceId, { op: "revoke_connection", grantId, at, by: reader.userId });
      return { revoked };
    },
  };

  return {
    topics,
    ops,
    // The person side is only ever its own person's; the workspace side is decided by the member tables.
    admit: (reader) => reader.side !== "person" || !decides() || mine(reader),
  };
}
