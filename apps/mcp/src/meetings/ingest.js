/**
 * Meeting ingestion, Context's side. What each route does is the Meetings package's (`packages/meetings/server/routes.js`);
 * this hands it a session's storage, the note writer and the transcription call, each already bound to the one workspace
 * and tier this request was let in at.
 */

import { serveMeetings } from "../../../../packages/meetings/server/routes.js";
import { SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { unclaimedNotePath } from "./notes.js";
import { conflictSafeWrites, listSessions, readSession, updateSession, writeSession } from "./state.js";
import { transcribeChunk } from "./transcribe.js";

export { isMeetingPath, matchMeetingRoute } from "../../../../packages/meetings/server/routes.js";
export { meetingScopeRefusal } from "../../../../packages/meetings/server/wire.js";

/** POST changes a meeting; GET reads one back. Nothing here is capture-only. */
export function scopeForMeetingRequest(method) {
  return method === "POST" ? SCOPE_WRITE : SCOPE_READ;
}

/**
 * One meeting request.
 *
 * `publishNote` and `resolveNotePath` are handed in rather than imported: the
 * privacy engine, the exact-visibility ACL and the audit trail are the
 * caller's, and a second implementation of "what visibility does a new note
 * get" is the drift that privacy bugs are made of.
 */
export function handleMeetings(
  request,
  path,
  store,
  session,
  { publishNote, transcribe = null, transcriptionConsent = null, resolveNotePath = null },
) {
  const tier = session.scope;
  return serveMeetings(request, path, {
    sessions: {
      update: (id, mutate) => updateSession(store, id, mutate, tier),
      read: (id) => readSession(store, id, tier),
      write: (record, etag) => writeSession(store, record, etag),
      list: (limit) => listSessions(store, limit, tier),
      conflictSafe: () => conflictSafeWrites(store),
    },
    unclaimedPath: (candidate, id) => unclaimedNotePath(store, candidate, id),
    publishNote: (note) => publishNote(store, tier, note),
    findNote: typeof resolveNotePath === "function" ? (record) => resolveNotePath(store, record, tier) : null,
    transcribe: (chunk, id) => transcribeChunk(chunk, store, session, id, transcribe, transcriptionConsent),
    ownPrivate: session.workspaceKind === "personal" && tier === "private" && session.role === "owner",
  });
}
