/**
 * The `TexMcp` binding's way to hand a group chat's Tex store to the `TexChat` that runs it (`texStore/handOut.js`; the
 * contract's `storeHand.cjs`).
 *
 * The whole store comes out of here, sealed lines included, so the checks are narrow, and all of them come from the
 * grant, never from the call:
 *
 * - the grant is a group chat's texting grant, and the store is the one chat that grant names (`session.texChatId`);
 * - it may write;
 * - production's own binding: staging's is refused before this runs.
 *
 * Which chats move, and when, is Tex's flag (`TEX_CHATS_IN_TEX`): staff chats alone until Tex Devs had moved (2026-12-31).
 *
 * The caller says only which object it is (`to`). Every later call for the chat is passed on to that object, so a wrong
 * one would lose the chat its history until it is handed back: Tex's Worker is the only one this binding is given to.
 */

import { SCOPE_WRITE, hasScope } from "../session.js";
import { TEXTS_GROUP_CLIENT_ID } from "../machines/reach.js";
import { HAND_HEADER, HAND_OPS } from "../texStore/handOut.js";
import { texStoreStub } from "../texStore/wire.js";

const CHAT_KEY = /^[0-9a-f]{64}$/;
const refuse = (error, status) => Response.json({ error }, { status });

/** Whether `session` may hand its chat's store over. */
export function mayHand(session) {
  return session?.actorClientId === TEXTS_GROUP_CLIENT_ID && CHAT_KEY.test(session.texChatId ?? "") && hasScope(session, SCOPE_WRITE);
}

export async function serveStoreHand(request, session, env) {
  if (!mayHand(session)) return refuse("forbidden", 403);
  const call = request.headers.get("x-tex-call") ?? "";
  let op = null;
  try {
    op = JSON.parse(decodeURIComponent(call))?.op ?? null;
  } catch {
    // Refused below.
  }
  if (!HAND_OPS.has(op)) return refuse("bad_request", 400);
  const stub = texStoreStub(env, { chat: session.texChatId });
  if (stub === null) return refuse("tex_store_unavailable", 503);
  return await stub.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": call, [HAND_HEADER]: "door" } }));
}
