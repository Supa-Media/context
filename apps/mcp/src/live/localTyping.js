/**
 * Typing together in a note kept on somebody's own computer
 * (`docs/decisions/gateway-protocol/local-workspace-reach.md`, "Typing together").
 *
 * The three doors the app uses for a note in the cloud answer for one of these too: the shared document
 * (`/collaboration`), the room with everybody's cursors (`/presence`), and the check behind each relayed keystroke. The
 * words and the document stay on that computer: here they pass through memory while one request is answered, and the
 * computer itself says each time who may read the note and who may change it. The room knows the note by its id, never
 * by its name.
 */
import { answerOneNote } from "@context/collaboration";
import { askTogether, hostedOnMac, macSaid, ownIdentity } from "../http/ownMac.js";
import { json } from "../http/responses.js";
import { VIEW_ONLY } from "../privacy/noteEdit.js";
import { accessForLiveGrant, SCOPE_WRITE } from "../session.js";
import { collaborationErrorResponse, readCollaborationRequest } from "./collaborationHttp.js";
import { announceLocalNote } from "./presence.js";

/** Recipients asked about at once: that computer has sixteen commands waiting at most, whoever sent them. */
const AT_ONCE = 4;

/** That computer's answer was not the note: what to tell the app. */
class Answered extends Error {
  constructor(response) {
    super("answered");
    this.response = response;
  }
}

/** An owner's own node says nothing of it: they may change every note. */
const mayType = (session, node) => node.editable !== false && (session.grantScopes ?? []).includes(SCOPE_WRITE);

/** The note on that computer, as `packages/collaboration/src/oneNote.js` asks for it. */
function doorFor(env, session, types) {
  const ask = async (command) => {
    const response = await askTogether(env, session, session.workspaceId, command);
    if (response.ok) return (await response.json()).result;
    if (response.status === 409 && command.op === "together_save") return null;
    throw new Answered(response.status === 403 && command.op === "together_save" ? json(VIEW_ONLY, 403) : response);
  };
  return {
    read: async (which) => {
      const read = await ask({ op: "together_read", ...which });
      // Before anything of theirs is merged: typing that changes no words yet would wait in the document for the next save.
      if (types && !mayType(session, read.node)) throw new Answered(json(VIEW_ONLY, 403));
      return read;
    },
    save: (change) => ask({ op: "together_save", ...change }),
  };
}

/** `POST /collaboration` for a note on somebody's computer: the same questions and answers as for one in the cloud. */
export async function handleLocalCollaboration(request, env, session, ctx) {
  const asked = await readCollaborationRequest(request);
  if (asked.refused) return asked.refused;
  try {
    const { node, result, before } = await answerOneNote(doorFor(env, session, asked.isUpdate), { ...asked.body, path: asked.path });
    if (before !== undefined) await announceLocalNote(env, session.workspaceId, node.id, result, ctx);
    return json(result, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    if (error instanceof Answered) {
      // The app falls back to plain saves and says nothing, so it is said here. The status alone: never whose, or which note.
      console.warn(JSON.stringify({ event: "local_typing_refused", status: error.response.status, typing: asked.isUpdate }));
      return error.response;
    }
    if (error?.code === "INELIGIBLE_DOCUMENT") return json({ error: "unsupported_note" }, 409);
    return collaborationErrorResponse(error);
  }
}

/** Somebody is kept out of a room, or a keystroke kept from them, and no screen says so. Counts and a status alone: never whose, or which note. */
const keptOut = (facts) => console.warn(JSON.stringify({ event: "local_room_kept_out", ...facts }));

/**
 * Whether this person may be in the note's room: `{node, canWrite}`, or `{refused}` with the answer. A note they may
 * not read and one that isn't there are the same answer, given by that computer.
 */
export async function localRoomFor(env, session, path, documentId) {
  // The older room keeps what is typed in it, so there is none for a note that lives on a computer.
  if (documentId === null) return { refused: json({ error: "not_found" }, 404) };
  const response = await askTogether(env, session, session.workspaceId, { op: "together_read", path, brief: true });
  const refuse = (refused) => {
    keptOut({ at: "join", status: refused.status });
    return { refused };
  };
  if (!response.ok) return refuse(response);
  const { node, document } = (await response.json()).result;
  if (document !== documentId) return refuse(json({ error: "document_changed" }, 409));
  return { node, canWrite: mayType(session, node) };
}

/** `authorizeLiveRelay` for a note on somebody's computer: may the sender change it now, and which of these may read it? */
export async function authorizeLocalRelay(env, session, { noteId, documentId, recipients, rows }) {
  const refused = { sender: false, recipients: new Set() };
  const note = { op: "together_read", id: noteId, brief: true };
  const mine = await askTogether(env, session, session.workspaceId, note);
  if (!mine.ok) {
    keptOut({ at: "sender", status: mine.status });
    return refused;
  }
  const { node, document } = (await mine.json()).result;
  if (document !== documentId || !mayType(session, node)) return refused;

  // The owner's other windows see what this one does: that computer lets its owner into notes nobody else was let into.
  const whole = ownIdentity(session, session.workspaceId) !== null;
  const grantsOf = new Map();
  const reads = new Set();
  for (const row of rows) {
    const access = accessForLiveGrant(row, session.workspaceId);
    if (access === null || typeof row.userId !== "string") continue;
    if (whole && row.userId === session.actorUserId && access.role === "owner" && access.scope === "private") {
      reads.add(access.grantId);
      continue;
    }
    const reader = { role: access.role, private: access.scope === "private", canWrite: false, names: [...access.grantedGroups] };
    const key = JSON.stringify([row.userId, reader]);
    grantsOf.set(key, { userId: row.userId, reader, grants: [...(grantsOf.get(key)?.grants ?? []), access.grantId] });
  }
  const people = [...grantsOf.values()];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let person = people.pop(); person !== undefined; person = people.pop()) {
      if (await macSaid(env, session.workspaceId, person, note)) for (const grant of person.grants) reads.add(grant);
    }
  }));
  const allowed = recipients.filter(({ grantId }) => reads.has(grantId));
  if (allowed.length < recipients.length) {
    keptOut({ at: "recipients", asked: recipients.length, allowed: allowed.length, rows: rows.filter((row) => row !== null).length, judged: grantsOf.size });
  }
  return { sender: true, recipients: new Set(allowed.map(({ id }) => id)) };
}

/** Whether this session's workspace is one of these. */
export const isLocal = (session) => hostedOnMac(session, session.workspaceId) !== null;
