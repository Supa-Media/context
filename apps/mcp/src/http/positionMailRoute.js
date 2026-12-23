/**
 * `POST /files/position-mail`: the office's bot panel mails a bot's seat, the position, rather than the bot that holds
 * it (Dev2, 2026-12-16: "should be able to in panel send mail either a bots position or directly to the bot, but
 * position first"). Mail to a position reaches whoever holds the job now and next.
 *
 * The body is `{workspaceId, to: "pos-N", text, topic?}`. The panel has no subject field, so with new Agent Mail on, where
 * a new thread needs one, a line without a `topic` is named by its first words, as its thread was always shown; the
 * same words sent again go into that thread. It runs the same `write mail` an agent uses (`tools/notes/mailPosition.js`):
 * a line in the one conversation between the reader's seat and that seat, `inbox/mail/direct/pos-A--pos-B.md`, signed
 * as the reader's seat. A reader who holds several seats writes as the first the chart lists. The answer is
 * `{ok, path, from}`, or `{error}` with the reason the mail tool gave. The Context app only, for its own workspace.
 */
import { mailRowsOn } from "../workspaceStore/mailRows/switch.js";
import threads from "../../../../packages/shared/src/texShared/mailThreads.cjs";
import { json } from "./responses.js";
import { actorFor } from "../context/identity.js";
import { loadPrivacyState } from "../privacy/state.js";
import { toolMailNote } from "../tools/notes/mail.js";
import { directPathOf } from "../tools/notes/mailPosition.js";

export const POSITION_MAIL_PATH = "/files/position-mail";

const CONSOLE_CLIENT_ID = "context_console";
const MAX_BODY_BYTES = 8 * 1024;
const MAX_TEXT = 4000;
const MAX_TOPIC = 200;
const SEAT = /^pos-[1-9]\d{0,5}$/;

async function bodyOf(request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  try {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_BODY_BYTES) return null;
    const body = JSON.parse(new TextDecoder().decode(bytes));
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

const textOf = (result) => (result?.content ?? []).map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n").trim();

/** The thread's name: the one given, else the line's first words where a new thread needs one. */
function subjectOf(topic, text, env) {
  if (topic !== undefined) return { topic };
  if (!mailRowsOn(env)) return {};
  const named = threads.cleanTopic(threads.excerptOf(text.trim()));
  return named.error ? {} : { topic: named.topic, standing: true };
}

/** `deps` stands in for the privacy read and the mail tool in tests. */
export async function handlePositionMail(request, store, session, _path, _env, deps = {}) {
  const privacy = deps.privacy ?? loadPrivacyState;
  const send = deps.send ?? toolMailNote;
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID) return json({ error: "forbidden" }, 403);
  const body = await bodyOf(request);
  if (!body) return json({ error: "invalid_request" }, 400);
  if (typeof body.workspaceId !== "string" || body.workspaceId !== session.workspaceId) {
    return typeof body.workspaceId === "string" ? json({ error: "wrong_workspace" }, 409) : json({ error: "invalid_request" }, 400);
  }
  const { to, text, topic } = body;
  if (topic !== undefined && (typeof topic !== "string" || topic.length > MAX_TOPIC)) return json({ error: "invalid_request" }, 400);
  if (typeof to !== "string" || !SEAT.test(to) || typeof text !== "string" || text.trim() === "" || text.length > MAX_TEXT) {
    return json({ error: "invalid_request" }, 400);
  }
  const bots = store?.objectBots;
  const userId = typeof session.actorUserId === "string" ? session.actorUserId : "";
  if (typeof bots?.position !== "function" || userId === "") return json({ error: "not_object" }, 409);
  // The reader's seat: the one they hold, or the first of several.
  let acts = await bots.position("acts", { by: userId, as: null, to, human: true });
  if (acts && !acts.ok && acts.error === "which" && Array.isArray(acts.positions) && acts.positions.length > 0) {
    acts = await bots.position("acts", { by: userId, as: acts.positions[0], to, human: true });
  }
  if (!acts) return json({ error: "unavailable" }, 503);
  if (!acts.ok) return json({ error: "You hold no seat in the org chart, so you can't write as one. Mail the bot directly." }, 403);
  if (!acts.to) return json({ error: "That seat is not in the org chart." }, 404);
  const state = await privacy(store);
  if (state?.error) return json({ error: "unavailable" }, 503);
  store.actor = actorFor(session);
  const result = await send(store, session.scope, state.rules, state.overrides, { path: "inbox/mail/direct", mail: { to: `role:${acts.to}`, text, position: acts.position, ...subjectOf(topic, text, store.env) } }, session);
  if (result?.isError) return json({ error: textOf(result) || "refused" }, 400);
  return json({ ok: true, path: directPathOf(acts.position, acts.to), from: acts.position }, 200, { "Cache-Control": "no-store" });
}
