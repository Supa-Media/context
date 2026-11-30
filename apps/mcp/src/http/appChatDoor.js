/**
 * `POST /tex/app-chat`: the Context app's chat with Tex (decision `docs/decisions/texting-assistant.md`).
 * Context's side: who may ask, and the call handed to Tex's own Worker (`docs/decisions/texting-assistant/tex-service.md`,
 * "The app's chat"). The chat itself (its ops, its rows, its cards and its limits) is Tex's, in Tex's Worker, over the
 * `TEXTING` binding (`TexRoutines.appChat`, Tex's `gateway/agent/appChatWorker.js`).
 *
 * Who may: only the console's own client (`context_console`, which the control plane mints for a signed-in person and
 * never registers), for a personal workspace the person owns. The chat is always `app:<session.actorUserId>`, decided
 * from the grant in Tex's Worker; nothing in the body names a chat, a user or a workspace.
 *
 * Tex's Worker is handed the person's own grant token, the one this request came with, and the facts of their session,
 * and the request's body as a stream, so a picture or a file is never held here. Every read and write it makes (the 1:1
 * ledger, held asks) comes back through Context's door on that token.
 *
 * Every call is also handed an event id minted here (`tools/appSends.js` `mintAppEventId`), which a `send` must be
 * logged under. The body passes through `appSendScan.js` on its way, unchanged; at its end, before Tex's Worker has
 * read it all, a `send`'s trimmed words are recorded under that id in the person's own object, so the turn that answers
 * it can keep them as the sharing judge's words (`tools/texTurnWords.js`). Only Context's own reading of the body
 * counts: what Tex's Worker later says the words were must match it.
 *
 * Every answer, a refusal included, carries the gateway's open CORS header: the console is another origin (context.lc)
 * than the gateway, and the bearer token, never a cookie, is what admits a request. Nothing logged but the outcome.
 */

import { sendScanner } from "./appSendScan.js";
import { MAX_APP_SEND_TEXT, mintAppEventId, recordAppSend } from "../tools/appSends.js";

export const APP_CHAT_PATH = "/tex/app-chat";
/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";
/** The largest body Tex's Worker reads (`appChatRoute.js` `MAX_BODY_BYTES`: four 10 MB files in base64 and the words beside them). */
export const MAX_APP_CHAT_BODY = 4 * (Math.ceil((10_000_000 * 4) / 3) + 4) + 1024 * 1024;
const UNREACHABLE_MESSAGE = "Tex can't take that just now. Try again in a moment.";

const json = (body, status = 200) => Response.json(body, { status });
const refuse = (status, error) => json({ error }, status);

/** Every answer carries the gateway's open CORS header. */
function cors(response) {
  const out = new Response(response.body, response);
  out.headers.set("Access-Control-Allow-Origin", "*");
  return out;
}

/** Only the console's own client, for the owner of a personal workspace, with a user id of its own. */
export function appChatCaller(session) {
  return session?.actorClientId === CONSOLE_CLIENT_ID && session.workspaceKind === "personal" && session.role === "owner" && typeof session.actorUserId === "string";
}

/** Tex's Worker over the gateway's `TEXTING` binding, when it answers the app's chat; null without it. */
export function appChatWorker(env) {
  return typeof env?.TEXTING?.appChat === "function" ? env.TEXTING : null;
}

/** What Tex's Worker is told of the session: the facts the route checks, never the store or anything it opened. */
function factsOf(session) {
  return {
    workspaceId: session.workspaceId,
    workspaceKind: session.workspaceKind,
    role: session.role,
    actorUserId: session.actorUserId,
    actorClientId: session.actorClientId,
    grantId: session.grantId ?? null,
    scopes: Array.isArray(session.scopes) ? session.scopes : [],
  };
}

export async function handleAppChat(request, store, session, _path, env) {
  return cors(await serve(request, store, session, env));
}

/**
 * The body as Tex's Worker reads it: every byte unchanged, and a `send`'s words recorded under `eventId` at its end
 * (`appSendScan.js`). The words are the ones Tex's route keeps: a string's, trimmed, and none for anything else.
 */
function recordingBody(body, store, session, eventId) {
  if (body === null || store === null || store === undefined) return body;
  return body.pipeThrough(
    sendScanner(async (found) => {
      if (found?.op !== "send" || typeof found.text === "symbol") return;
      const text = typeof found.text === "string" ? found.text.trim() : "";
      if (text.length > MAX_APP_SEND_TEXT) return;
      const kept = await recordAppSend(store, { eventId, text, userId: session.actorUserId, workspaceId: session.workspaceId });
      console.log(JSON.stringify({ event: "app_chat_send_words", outcome: kept ? "kept" : "unkept" }));
    }),
  );
}

async function serve(request, store, session, env) {
  if (!appChatCaller(session)) return refuse(403, "forbidden");
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const length = Number(request.headers.get("content-length") ?? 0);
  // Refused on its stated length before a byte is read; Tex's Worker checks what it reads again.
  if (length > MAX_APP_CHAT_BODY) return refuse(413, "The request is too large.");
  const tex = appChatWorker(env);
  const token = session.accessToken;
  if (tex === null || typeof token !== "string" || token === "") return refuse(503, UNREACHABLE_MESSAGE);
  try {
    const eventId = mintAppEventId();
    const body = recordingBody(request.body, store, session, eventId);
    const answer = await tex.appChat({ grantToken: token, session: factsOf(session), body, eventId, ...(Number.isSafeInteger(length) && length > 0 ? { length } : {}) });
    return new Response(answer?.body ?? null, { status: Number.isInteger(answer?.status) ? answer.status : 503, headers: Array.isArray(answer?.headers) ? answer.headers : [] });
  } catch (error) {
    console.log(JSON.stringify({ event: "app_chat", outcome: "worker_unreachable", error: String(error?.name ?? "error").slice(0, 40) }));
    return refuse(503, UNREACHABLE_MESSAGE);
  }
}
