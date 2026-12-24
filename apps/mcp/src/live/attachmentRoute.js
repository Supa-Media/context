/**
 * `POST /files/attachment`: a file going into a message on Agent Mail, and one coming back out (SUPA-290).
 *
 *   the file's bytes, with its own `Content-Type`      → { ok: true, leaf }, the name the message embeds it by
 *   { note, leaf } as JSON                             → the bytes
 *     or { problem } in words the page shows, with a 4xx or 503
 *
 * Storing puts nothing where anyone can find it: the file is named from its own bytes, no list or search has it, and
 * it opens only once a note names it. Opening is the picture's own gate (`openEmbedded`): the note is named, the reader
 * may see it, and it embeds this file. Every way of failing that is one answer, so nothing is learned from it.
 *
 * The Context app's own client only, for a person who may write. Who that is comes from the session alone. The log line
 * says which and how it went, never a name or a path.
 */

import { MAX_NOTE_FILE_BYTES } from "../../../../packages/shared/src/noteFiles.cjs";
import { json } from "../http/responses.js";
import { readCapped } from "../notes/imageUploads.js";
import { noteFileRefFor, storeNoteFile } from "../notes/noteFiles.js";
import { normalizePath } from "../notes/paths.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { ATTACHMENT_CONTENT_TYPE } from "../store/contentTypes.js";
import { CONSOLE_CLIENT_ID } from "../tools/notes/mailPerson.js";
import { imageRefFor, openEmbedded } from "../tools/readImage.js";

export const ATTACHMENT_PATH = "/files/attachment";

const MAX_ASK_BYTES = 4 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };

export const ATTACHMENT_SAY = Object.freeze({
  readOnly: "You can read this workspace, not add to it.",
  empty: "That file is empty.",
  tooBig: "That file is over 10 MB.",
  pictureTooBig: "That picture is over 5 MB.",
  kind: "That kind of file can't be attached. Save it as a PDF and try again.",
  missing: "This file can't be opened.",
  busy: "Context is busy. Try again in a moment.",
});

const problem = (words, status) => json({ problem: words }, status, NO_STORE);

async function keep(request, type, store, session) {
  if (!hasScope(session, SCOPE_WRITE)) return problem(ATTACHMENT_SAY.readOnly, 403);
  const bytes = await readCapped(request, MAX_NOTE_FILE_BYTES);
  if (bytes === null) return problem(ATTACHMENT_SAY.tooBig, 413);
  if (bytes.byteLength === 0) return problem(ATTACHMENT_SAY.empty, 400);
  const kept = await storeNoteFile(store, type, bytes);
  if (kept.refused === "size") return problem(ATTACHMENT_SAY.pictureTooBig, 413);
  return kept.refused ? problem(ATTACHMENT_SAY.kind, 415) : json({ ok: true, leaf: kept.leaf }, 200, NO_STORE);
}

async function open(request, store, session) {
  if (!hasScope(session, SCOPE_READ)) return problem(ATTACHMENT_SAY.missing, 404);
  const asked = await readCapped(request, MAX_ASK_BYTES);
  let body = null;
  try {
    body = asked === null ? null : JSON.parse(new TextDecoder().decode(asked));
  } catch {
    // Not JSON: refused below with everything else that is not this ask.
  }
  if (body === null || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "note" && key !== "leaf")) return problem(ATTACHMENT_SAY.missing, 404);
  const note = typeof body.note === "string" ? normalizePath(body.note) : null;
  const ref = noteFileRefFor(body.leaf) ?? imageRefFor(body.leaf);
  if (!note || ref === null) return problem(ATTACHMENT_SAY.missing, 404);
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return problem(ATTACHMENT_SAY.busy, 503);
  const found = await openEmbedded(store, session.scope, privacy.rules, privacy.overrides, note, ref);
  if (found === null) return problem(ATTACHMENT_SAY.missing, 404);
  return new Response(await found.object.arrayBuffer(), {
    status: 200,
    headers: {
      // Only a picture is served as what it is. A file is a download, whatever is in it.
      "Content-Type": found.ref.mimeType ?? ATTACHMENT_CONTENT_TYPE,
      "Content-Disposition": "attachment",
      "X-Content-Type-Options": "nosniff",
      "Access-Control-Allow-Origin": "*",
      ...NO_STORE,
    },
  });
}

export async function handleAttachment(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID || typeof session.actorUserId !== "string" || session.actorUserId === "") return problem(ATTACHMENT_SAY.readOnly, 403);
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const act = type === "application/json" ? "open" : "store";
  const started = Date.now();
  let answer;
  try {
    answer = act === "open" ? await open(request, store, session) : await keep(request, type, store, session);
  } catch (error) {
    console.error(JSON.stringify({ event: "attachment_failed", act, error: String(error?.name ?? "Error").slice(0, 40) }));
    answer = problem(ATTACHMENT_SAY.busy, 503);
  }
  console.log(JSON.stringify({ event: "attachment", act, status: answer.status, ms: Date.now() - started }));
  return answer;
}
