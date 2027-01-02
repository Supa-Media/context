/**
 * Joins a workspace object's member tables to the app's access socket
 * (`accessSockets.js`, `accessTopics.js`): registers what the socket serves,
 * and tells it whenever members, invitations or the access home change,
 * through any door (the socket's own writes, the control plane's, a copy).
 *
 * A member removed has every socket they hold here closed at once, so they
 * reconnect through the gateway and this object refuses them (`admit`).
 *
 * `deps.judgedAgain` is told too whenever members or the access home change: a group somebody leaves may be what let
 * them read a note, and their device hears of nothing else (`treeHead.js`; SUPA-203).
 */

import { createControlPlane } from "../controlPlane.js";
import { workspaceAccessTopics } from "./accessTopics.js";
import { personAccessTopics } from "./personTopics.js";
import { entryRowOf } from "./shareLinks.js";

const TOPICS = { members: ["members"], invites: ["invites"] };

/** What a change did, by its kind (`shareLinks.js` `CHANGES`), or null where it left the link as it was. */
const DID = {
  make: ({ made, changed, link }) => (made ? "made" : DID.collect({ changed, link })),
  end: () => "ended",
  name: ({ was, link }) => (link.slug === was ? null : link.slug === null ? "unnamed" : "named"),
  collect: ({ changed, link }) => (!changed ? null : link.collect === true ? "collecting" : "closed"),
};

/** One line of the workspace's history for a link's change, which the control plane keeps. The link's own change stands without it. */
function linkToldTo(mirror) {
  if (typeof mirror !== "function") return null;
  return async (store, { by, kind, answer }) => {
    const did = DID[kind](answer);
    if (did === null) return;
    const { slug, audience, entryKind, entryId, entryPath, recipient, legacyHash, collect, createdAt } = answer.link;
    const change = {
      op: "share_link", did, by, at: Date.now(), path: entryRowOf(store.rows, answer.link)?.path ?? entryPath, audience, entryKind, collect: collect === true, madeAt: createdAt,
      // So a page shared for the first time has its cover drawn (`functions/accessMirror.ts`).
      ...(entryId === null ? {} : { entryId }),
      ...(recipient === null ? {} : { recipient }),
      ...(legacyHash === null ? {} : { legacyHash }),
      ...(did === "named" ? { slug } : did === "unnamed" ? { slug: answer.was } : {}),
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return void (await mirror(store.rows.workspaceId(), change));
      } catch {
        // Asked once more, then said in the log.
      }
    }
    store.log?.("share_link_not_recorded", { did });
  };
}

export function watchMembers(store, access, env, deps = {}) {
  const members = store.members;
  if (!members) return;
  const profilesFor =
    deps.profilesFor ??
    (() => {
      try {
        const controlPlane = createControlPlane(env);
        return typeof controlPlane.profilesFor === "function" ? (people) => controlPlane.profilesFor(people) : undefined;
      } catch {
        // A deployment without a control plane serves no names, so the members topic stays on Convex.
        return undefined;
      }
    })();
  access.provide(workspaceAccessTopics(store, { profilesFor, mirror: deps.mirror }));

  // Every change to a share link, whoever made it, is shown to its owners at once and put in the workspace's history.
  store.shareTold = async (change) => {
    access.changed(["share_links"]);
    await (deps.linkTold ?? linkToldTo(deps.mirror))?.(store, change);
  };

  const put = members.put.bind(members);
  const remove = members.remove.bind(members);
  const snapshot = members.snapshot.bind(members);
  const setHome = members.setHome.bind(members);
  members.put = (name, rows) => {
    const kept = put(name, rows);
    access.changed(TOPICS[name] ?? null);
    if (name === "members" && kept.length > 0) deps.judgedAgain?.();
    return kept;
  };
  members.remove = (name, keys, at) => {
    const removed = remove(name, keys, at);
    if (name === "members") for (const userId of removed) access.lockOut(userId);
    access.changed(TOPICS[name] ?? null);
    if (name === "members" && removed.length > 0) deps.judgedAgain?.();
    return removed;
  };
  members.snapshot = (name, fields) => {
    const result = snapshot(name, fields);
    // A whole copy can drop anyone: every socket is decided again by `admit` on its next frame, and re-sent now.
    if (result?.swapped && name === "members") {
      for (const userId of access.readers()) if (members.member(userId) === null) access.lockOut(userId);
    }
    access.changed(TOPICS[name] ?? null);
    if (name === "members" && result?.swapped) deps.judgedAgain?.();
    return result;
  };
  members.setHome = (home) => {
    const held = setHome(home);
    access.changed();
    deps.judgedAgain?.();
    return held;
  };
}

const PERSON_TOPICS = { reach: ["reach"], shared: ["shared_to_me"], connections: ["connections", "grant_list"] };

/**
 * The same for a person's own object (`personRows.js`, `personTopics.js`): every write through any door re-sends
 * what changed, and a socket opened on a grant that is now revoked (by the app, the control plane, or a replayed
 * refresh token) is closed at once, so its next frame goes back through the gateway, which refuses the grant.
 */
export function watchPerson(store, access, deps = {}) {
  const person = store.person;
  if (!person) return;
  access.provide(personAccessTopics(store, { mirror: deps.mirror, reach: store.reach }));
  const revokedOut = () => {
    const revoked = new Set(person.live("connections").filter((row) => row.status === "revoked").map((row) => row.grantId));
    if (revoked.size === 0) return;
    access.lockOutWhere((reader) => revoked.has(reader.grantId));
    // The person's Mac answers on its app's own connection, so taking that back closes it too (`macSockets.js`).
    deps.macs?.lockOut(revoked);
  };
  const after = (name, topicsOf) => {
    const write = person[name].bind(person);
    person[name] = (...args) => {
      const result = write(...args);
      const topics = topicsOf(...args);
      if (topics === null || topics.includes("connections")) revokedOut();
      access.changed(topics);
      return result;
    };
  };
  const byTable = (tbl) => PERSON_TOPICS[tbl] ?? null;
  after("put", byTable);
  after("remove", byTable);
  after("snapshot", byTable);
  after("markSharedSeen", () => ["shared_seen"]);
  after("revoke", () => PERSON_TOPICS.connections);
  after("rotate", () => PERSON_TOPICS.connections);
  after("revokeToken", () => PERSON_TOPICS.connections);
  after("keepTexting", () => PERSON_TOPICS.connections);
  after("dropTexting", () => PERSON_TOPICS.connections);
  after("pin", () => null);
  after("setHome", () => null);
}
