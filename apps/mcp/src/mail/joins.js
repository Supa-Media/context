/**
 * A connection's note mailboxes, in the one place they are asked for. An ordinary AI client's and a managed bot's live
 * in the note's own workspace object (`workspaceStore/mailJoins.js`); Tex's own, a job's, a machine's, a seat's, a
 * chat's and a bot helper's are still the control plane's (`controlPlane/mail.js`), which alone can say they are live.
 *
 * A name on a note is one connection's, so both are asked before a name is given out. A mailbox joined before the
 * move is carried over the first time its connection uses it: the control plane marks its row moved and hands it back
 * (`carry`), and the object keeps it under the same id. A carry cut short is finished by the next use.
 *
 * `store.mail` in `http/routing.js` is this. A workspace whose notes are not in an object, and a control plane from
 * before this, answer as they always did.
 */

import { objectReader } from "../store/objectLookup.js";
import { MACHINE_RUN_CLIENT_ID } from "../tools/machineRun.js";
import { isTexOwnClient } from "../../../../packages/shared/src/texContract/texClients.cjs";

/** Whether this session's own joins live in the object: an AI client's or a managed bot's, signed in as itself. */
export function joinsInObject(session) {
  return (
    typeof session.grantId === "string" && session.grantId !== "" && typeof session.actorClientId === "string" &&
    !isTexOwnClient(session.actorClientId) && session.actorClientId !== MACHINE_RUN_CLIENT_ID &&
    !session.helper && !session.seatRun && !session.texChatId
  );
}

const newMailboxId = () => `mb_${[...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;

/** `{join, get, leave, handOver, read}` for one session in one workspace. */
export function mailboxesFor(store, session, controlPlane) {
  const { accessToken, workspaceId } = session;
  const whose = { grantId: session.grantId, userId: session.actorUserId ?? null };
  const here = joinsInObject(session);

  /** One ask of the note's own object, judged as this session's reads are, or null where there is none to ask. */
  async function ask(op, fields) {
    const reader = objectReader(store.objectReading ?? {});
    if (typeof session.grantId !== "string" || typeof reader?.client?.mail?.[op] !== "function") return null;
    const answer = await reader.client.mail[op]({ ...fields, ...whose, ...reader.judged });
    return answer?.served === true ? answer : null;
  }
  const mine = (mailbox) => ({ ...mailbox, workspaceId });

  /** Joins in the object under a name the control plane has just said is free or this connection's. */
  async function keep(path, name, claim) {
    const kept = await ask("join", { path, name, claim });
    if (kept?.mailbox) return { mailbox: mine(kept.mailbox) };
    return { error: kept?.taken === true ? "name_taken" : "refused" };
  }

  async function join(path, name, jobId, machineId) {
    const plain = here && typeof jobId !== "string" && typeof machineId !== "string";
    // Always asked first, whoever joins: another connection may hold the name there.
    const held = await ask("join", { path, name });
    if (held?.taken === true) return { error: "name_taken" };
    if (held === null || held.found === false || !plain) {
      const answer = await controlPlane.joinMailbox(accessToken, workspaceId, path, name, jobId, machineId);
      // The same connection, now joined as a job or a machine: its one join under this name is the control plane's.
      if (held?.mailbox && answer?.mailbox) await ask("unjoin", { path, name });
      return answer;
    }
    if (held.mailbox) return { mailbox: mine(held.mailbox) };
    const answer = await controlPlane.carryMailbox(accessToken, workspaceId, path, name);
    if (answer?.free === true) return await keep(path, name, { mailboxId: newMailboxId(), readThrough: new Date().toISOString() });
    if (answer?.mailbox?.moved === true) return await keep(path, name, { mailboxId: answer.mailbox.mailboxId, readThrough: answer.mailbox.readThrough ?? null });
    return answer;
  }

  async function get(mailboxId) {
    if (!here) return await controlPlane.getMailbox(accessToken, mailboxId);
    const kept = await ask("box", { mailboxId });
    if (kept?.mailbox) return mine(kept.mailbox);
    const row = await controlPlane.getMailbox(accessToken, mailboxId);
    // Another workspace's is carried when it is used there.
    if (kept === null || !row || row.workspaceId !== workspaceId || (row.plain !== true && row.moved !== true)) return row;
    const answer = await join(row.path, row.name);
    // Under this id or not at all: a name taken over since is not this mailbox's any more.
    if (answer?.mailbox?.mailboxId === mailboxId) return answer.mailbox;
    return row.moved === true || answer?.error === "name_taken" ? null : row;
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
      const kept = here ? await ask("box", { mailboxId, readThrough }) : null;
      return kept?.mailbox ? { ok: true } : await controlPlane.markMailRead(accessToken, mailboxId, readThrough);
    },
  };
}
