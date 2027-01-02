/**
 * A connection's note mailboxes, in the one place they are asked for. An ordinary AI client's and a managed bot's live
 * in the note's own workspace object (`workspaceStore/mailJoins.js`); Tex's own, a job's, a machine's, a seat's, a
 * chat's and a bot helper's are still the control plane's (`controlPlane/mail.js`), which alone can say they are live.
 *
 * A name on a note is one connection's, so both are asked before a name is given out. A mailbox joined before the
 * move is carried over the first time its connection uses it: the object keeps it under the same id, and only then
 * does the control plane mark its row moved, so a carry cut short is still a join there and is done again.
 *
 * A mailbox is passed on any call, in any workspace (`mail/footer.js`), so an id says which workspace it is in: in
 * itself (`mb_<random>_<workspace>`), or for an older one by its row in the control plane. It is then asked of that
 * workspace's object, for a workspace this session reaches.
 *
 * After a carry the control plane's row is only the older id's workspace: it holds no name and is never joined again.
 *
 * `store.mail` in `http/routing.js` is this. A workspace whose notes are not in an object, and a control plane from
 * before this, answer as they always did.
 */

import { objectReader } from "../store/objectLookup.js";
import { MACHINE_RUN_CLIENT_ID } from "../tools/machineRun.js";
import { isTexOwnClient } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { workspaceClient } from "../workspaceStore/api.js";

/** Whether this session's own joins live in the object: an AI client's or a managed bot's, signed in as itself. */
export function joinsInObject(session) {
  return (
    typeof session.grantId === "string" && session.grantId !== "" && typeof session.actorClientId === "string" &&
    !isTexOwnClient(session.actorClientId) && session.actorClientId !== MACHINE_RUN_CLIENT_ID &&
    !session.helper && !session.seatRun && !session.texChatId
  );
}

const newMailboxId = (workspaceId) => `mb_${[...crypto.getRandomValues(new Uint8Array(8))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}_${workspaceId}`;
/** The workspace an id names, or null for one from before ids did. */
const workspaceIn = (mailboxId) => /^mb_[a-z0-9]+_([A-Za-z0-9-]+)$/.exec(mailboxId)?.[1] ?? null;

/** `{join, get, leave, handOver, read}` for one session in one workspace. `clientOf` opens a workspace's object. */
export function mailboxesFor(store, session, controlPlane, { env = null, clientOf = (workspaceId) => workspaceClient(env, workspaceId) } = {}) {
  const { accessToken, workspaceId } = session;
  const whose = { grantId: session.grantId, userId: session.actorUserId ?? null };
  const here = joinsInObject(session);

  /** One ask of an object that names this session's connection, or null where there is none to ask. */
  async function askOf(client, judged, op, fields) {
    if (typeof session.grantId !== "string" || typeof client?.mail?.[op] !== "function") return null;
    const answer = await client.mail[op]({ ...fields, ...judged, ...whose });
    return answer?.served === true ? answer : null;
  }
  /** Of this workspace's object, judged as this session's reads are. */
  function ask(op, fields) {
    const reader = objectReader(store.objectReading ?? {});
    return reader === null ? null : askOf(reader.client, reader.judged, op, fields);
  }
  const mine = (mailbox, where = workspaceId) => ({ ...mailbox, workspaceId: where });

  /**
   * This connection's own mailbox in `where`'s object, its read mark moved first when `readThrough` is given. Elsewhere
   * than here only its own row is asked for, at the least clearance, and only of a workspace this session reaches.
   */
  async function boxIn(where, fields) {
    if (where === workspaceId) return (await ask("box", fields))?.mailbox ?? null;
    if (!(Array.isArray(session.workspaces) ? session.workspaces : []).some((row) => row?.workspaceId === where)) return null;
    return (await askOf(clientOf(where), { scope: "team", groups: [], audience: "member" }, "box", fields))?.mailbox ?? null;
  }

  async function join(path, name, jobId, machineId) {
    const plain = here && typeof jobId !== "string" && typeof machineId !== "string";
    // Always asked first, whoever joins: another connection may hold the name there.
    const held = await ask("join", { path, name });
    if (held?.taken === true) return { error: "name_taken" };
    if (!held || held.found === false || !plain) {
      const answer = await controlPlane.joinMailbox(accessToken, workspaceId, path, name, jobId, machineId, held?.mailbox?.readThrough ?? undefined);
      // The same connection, now joined as a job or a machine: its one join under this name is the control plane's.
      if (held?.mailbox && answer?.mailbox) await ask("unjoin", { path, name });
      return answer;
    }
    if (held.mailbox) return { mailbox: mine(held.mailbox) };
    const answer = await controlPlane.carryMailbox(accessToken, workspaceId, path, name, "look");
    let own = answer?.mailbox?.plain === true ? answer.mailbox : null;
    if (own === null && answer?.free !== true) return answer;
    const moved = () => controlPlane.carryMailbox(accessToken, workspaceId, path, name, "moved");
    // Kept here already, on the note it was joined on, by a carry that never got to say so: this is a new join.
    if (own !== null && (await boxIn(workspaceId, { mailboxId: own.mailboxId })) !== null) {
      await moved();
      own = null;
    }
    const claim = own === null ? { mailboxId: newMailboxId(workspaceId), readThrough: new Date().toISOString() } : { mailboxId: own.mailboxId, readThrough: own.readThrough ?? null };
    const kept = await ask("join", { path, name, claim });
    if (!kept?.mailbox) return { error: kept?.taken === true ? "name_taken" : "refused" };
    if (own === null) return { mailbox: mine(kept.mailbox) };
    // One home at a time: a join the control plane could not mark moved is still its own, and is carried another time.
    const marked = await moved().catch(() => null);
    if (marked?.mailbox?.moved !== true) {
      await ask("unjoin", { path, name });
      return answer;
    }
    return { mailbox: mine(kept.mailbox) };
  }

  async function get(mailboxId) {
    if (!here || typeof mailboxId !== "string") return await controlPlane.getMailbox(accessToken, mailboxId);
    const named = workspaceIn(mailboxId);
    const kept = await boxIn(named ?? workspaceId, { mailboxId });
    if (kept !== null) return mine(kept, named ?? workspaceId);
    if (named !== null) return null;
    const row = await controlPlane.getMailbox(accessToken, mailboxId);
    if (!row) return null;
    // Asked here again too: another call may have carried it since.
    if (row.moved === true) {
      const there = await boxIn(row.workspaceId, { mailboxId });
      return there === null ? null : mine(there, row.workspaceId);
    }
    // Another workspace's is carried when it is used there.
    if (row.plain !== true || row.workspaceId !== workspaceId) return row;
    const answer = await join(row.path, row.name).catch(() => null);
    return answer?.mailbox?.mailboxId === mailboxId ? answer.mailbox : row;
  }

  return {
    join,
    get,
    async leave(path, name) {
      const kept = here ? await ask("unjoin", { path, ...(typeof name === "string" ? { name } : {}) }) : null;
      const answer = await controlPlane.leaveMailbox(accessToken, workspaceId, path, name);
      if (!Array.isArray(answer?.left)) return kept?.left?.length > 0 ? { left: kept.left } : answer;
      return { left: [...new Set([...(kept?.left ?? []), ...answer.left])] };
    },
    async handOver(name, fromGrants) {
      const kept = here ? await ask("handover", { name, fromGrants }) : null;
      const answer = await controlPlane.handOverBotJoins(accessToken, workspaceId, name, fromGrants);
      const moved = (Number(kept?.moved) || 0) + (Number(answer?.moved) || 0);
      return moved > 0 ? { moved } : answer;
    },
    async read(mailboxId, readThrough) {
      const kept = here ? await boxIn(workspaceIn(mailboxId) ?? workspaceId, { mailboxId, readThrough }) : null;
      return kept !== null ? { ok: true } : await controlPlane.markMailRead(accessToken, mailboxId, readThrough);
    },
  };
}
