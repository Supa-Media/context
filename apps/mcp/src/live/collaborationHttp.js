/**
 * Request-level pieces of the `/collaboration` endpoint: size limits, the
 * head a client syncs from, the caller's identity, bounded body reads and
 * error responses. Moved verbatim out of `src/index.js`; the handler, which
 * authorizes through the privacy engine, stays beside it.
 */

import { noteOfDocument, supported as collaborationSupported } from "@context/collaboration";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { json } from "../http/responses.js";
import { normalizePath } from "../notes/paths.js";
import { isPlumbing } from "../privacy/engine.js";

// Collaboration carries a bounded JSON envelope around a bounded Yjs update.
// Keep the request cap above the note cap for base64 and JSON overhead while
// refusing an unbounded body before parsing or handing it to the merge engine.
export const MAX_COLLABORATION_REQUEST_BYTES = 4_000_000;
export const MAX_COLLABORATION_UPDATE_CHARS = 2_900_000;
// Keep this equal to the engine's pre-materialization ceiling. The route
// checks the raw note before initialization and the engine checks the merged
// text before commit, so a successful commit can never become a late 413.
export const MAX_COLLABORATION_NOTE_BYTES = 4 * 1024 * 1024;

/**
 * HTTP collaboration transport.
 *
 * Authentication, workspace selection, storage binding and the initial read
 * scope are established by `route`, exactly as for `/mcp`.  This function is
 * deliberately a small adapter around the collaboration package: privacy is
 * checked before the engine sees a path, and only ordinary Markdown notes are
 * admitted.  The engine owns document identity, merge history and CAS
 * materialization in the customer's bucket.
 */
export async function collaborationHead(store, path) {
  if (!collaborationSupported(store) || !globalThis.crypto?.subtle) return null;
  // Filed by the note's id where the row has one (`packages/collaboration/src/address.js`). Read only:
  // a head still filed at the name is answered from there until the engine files it on its next read.
  let noteId = null;
  if (typeof store.noteIdAt === "function") {
    try {
      noteId = await store.noteIdAt(path);
    } catch {
      noteId = null;
    }
  }
  if (typeof noteId === "string" && /^[A-Za-z0-9-]{1,128}$/.test(noteId)) {
    const filed = await headObject(store, `.context/collaboration/v1/heads/notes/${noteId}.json`);
    if (filed) return { ...filed, path };
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path));
  const hash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const atName = await headObject(store, `.context/collaboration/v1/heads/${hash}.json`);
  // A head filed by id since is not the name's any more.
  return atName?.migrated === true ? null : atName;
}

async function headObject(store, key) {
  const object = await store.get(key);
  if (!object) return null;
  try {
    const head = JSON.parse(await object.text());
    return head && typeof head === "object" ? head : null;
  } catch {
    return null;
  }
}

/**
 * Where the note a collaborative document belongs to lives now, for an update
 * whose name no longer holds that document (the note moved, and its history,
 * filed by note id, went with it). `null` when the document records no note,
 * or the note has no live row. The caller judges whether the asker may see
 * the answer before it is used.
 */
export async function collaborationDocumentPath(store, documentId) {
  if (!collaborationSupported(store) || typeof store?.pathOfNoteId !== "function") return null;
  try {
    const noteId = await noteOfDocument(store, documentId);
    return noteId === null ? null : await store.pathOfNoteId(noteId);
  } catch {
    return null;
  }
}

export function collaborationIdentityFromRequest(body) {
  if (typeof body?.documentId === "string" && body.documentId) return body.documentId;
  const expected = body?.replacement?.expectedEtag;
  const match = typeof expected === "string" ? /^c2\.([A-Za-z0-9-]+)\.r/.exec(expected) : null;
  return match?.[1] ?? null;
}

export function collaborationErrorResponse(error) {
  const code = error && typeof error === "object" && "code" in error
    ? String(error.code)
    : "";
  if (code === "BASE_MISSING" || code === "GENERATION_MISMATCH") {
    return json({ error: code }, 409);
  }
  // A memo the editor's person may not post in, refused by the workspace object (`workspaceStore/memoCheck.js`).
  // Or another person's delegate seat (`workspaceStore/seatCheck.js`, SUPA-194).
  // Or a note this connection only reads (`store/readOnlyRows.js`).
  if (code === "MAIL_READ_ONLY" || code === "SEAT_READ_ONLY" || code === "READ_ONLY_ROW") {
    return json({ error: "forbidden", code, message: String(error.message) }, 403);
  }
  let message = "";
  try {
    message = error instanceof Error ? String(error.message).toLowerCase() : "";
  } catch {
    message = "";
  }
  if (message.includes("update") || message.includes("base64") || message.includes("invalid")) {
    return json({ error: "invalid_update" }, 400);
  }
  if (message.includes("generation") || message.includes("revision") || message.includes("etag") ||
      message.includes("conflict") || message.includes("base")) {
    return json({ error: "conflict" }, 409);
  }
  return json({ error: "collaboration_unavailable" }, 503);
}

/** Read at most `limit` bytes without buffering an oversized chunked body. */
export async function readBoundedRequestBytes(request, limit) {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > limit) return null;
  if (!request.body || typeof request.body.getReader !== "function") {
    const bytes = new Uint8Array(await request.arrayBuffer());
    return bytes.byteLength > limit ? null : bytes;
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      const chunk = part.value instanceof Uint8Array ? part.value : new Uint8Array(part.value);
      total += chunk.byteLength;
      if (total > limit) {
        try {
          await reader.cancel();
        } catch {
          // The body is already refused; cancellation is best effort.
        }
        return null;
      }
      chunks.push(chunk);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Some test Request bodies do not expose a releasable lock.
    }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * What a `/collaboration` request asks, checked before anything is opened: `{body, path, isUpdate, isReplacement}`, or
 * `{refused}` with the answer.
 */
export async function readCollaborationRequest(request) {
  const refuse = (error, status) => ({ refused: json({ error }, status) });
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_COLLABORATION_REQUEST_BYTES) {
    return refuse("request_too_large", 413);
  }

  let body;
  try {
    const bounded = await readBoundedRequestBytes(request, MAX_COLLABORATION_REQUEST_BYTES);
    if (bounded === null) return refuse("request_too_large", 413);
    body = JSON.parse(new TextDecoder().decode(bounded));
  } catch {
    return refuse("invalid_json", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return refuse("invalid_request", 400);
  }
  const keys = Object.keys(body);
  if (keys.some((key) => !["path", "documentId", "update", "replacement"].includes(key))) {
    return refuse("invalid_request", 400);
  }
  const path = normalizePath(body.path);
  if (!path || !isNotePath(path) || isPlumbing(path)) {
    return refuse("invalid_path", 400);
  }

  const hasDocumentId = Object.prototype.hasOwnProperty.call(body, "documentId");
  const hasUpdate = Object.prototype.hasOwnProperty.call(body, "update");
  const hasReplacement = Object.prototype.hasOwnProperty.call(body, "replacement");
  const isUpdate = hasDocumentId || hasUpdate || hasReplacement;
  const isReplacement = hasReplacement && !hasDocumentId && !hasUpdate;
  if (hasReplacement && (!isReplacement || body.replacement === null ||
      typeof body.replacement !== "object" || Array.isArray(body.replacement) ||
      Object.keys(body.replacement).some((key) => !["expectedEtag", "text", "unseen"].includes(key)) ||
      (body.replacement.unseen !== undefined && typeof body.replacement.unseen !== "boolean") ||
      typeof body.replacement.expectedEtag !== "string" ||
      body.replacement.expectedEtag.length === 0 || body.replacement.expectedEtag.length > 512 ||
      typeof body.replacement.text !== "string" ||
      new TextEncoder().encode(body.replacement.text).byteLength > MAX_COLLABORATION_NOTE_BYTES)) {
    return refuse("invalid_replacement", 400);
  }
  if (isUpdate) {
    if (!isReplacement && (!hasDocumentId || !hasUpdate || typeof body.documentId !== "string" ||
        body.documentId.length === 0 || body.documentId.length > 256 ||
        typeof body.update !== "string" || body.update.length === 0 ||
        body.update.length > MAX_COLLABORATION_UPDATE_CHARS ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(body.update))) {
      return refuse("invalid_update", 400);
    }
  }
  return { body, path, isUpdate, isReplacement };
}
