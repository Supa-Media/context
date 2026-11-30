/**
 * A GROUP CHAT'S MEMORY RECORD, READ AND WRITTEN BY CONTEXT (`tex_chat_home` `record_read` / `record_write`;
 * `Supa-Media/tex:tex/gateway/agent/chatMemoryRecord.js` is Tex's side).
 *
 * The record is the JSON with every kept turn, the chat's one copy of its history. Where it lives is decided by the
 * session's own store, built from the grant (`store/texRouting.js`, `sessionStore.js` `texChatsOf`):
 *
 *   - A store built for the chat (`texChats` names it): the chat's own Durable Object, at
 *     tex/chat:<chat>/state/<sha256("memory")>.json. With nothing there yet, the bucket's old copy
 *     (`.context/agent/groups/<sha256(chat)>.json`) is moved in once: written only where nothing is, read back, and
 *     deleted only when the read-back is the same bytes.
 *   - A store built for another chat: nothing is read or kept, and the bucket copy is never touched.
 *   - A store built for no chat (a person's own texts, a test store, an older grant): the bucket record, as before.
 *   - The chat's object unreachable: nothing is kept, nothing goes to the bucket instead.
 *
 * The chat named in the arguments only narrows: a chat the store was not built for is `not_this_chat`, and the bucket
 * key must be exactly that chat's (`.context/agent/groups/` and its hash), so no argument reaches any other key. A
 * store failure other than an unreachable object is thrown as the store threw it, as the direct call did.
 *
 * Answers: read `{ text }` (null for none), `{ text, unverified: true }` when a move's read-back differed, or
 * `{ not_kept }`; write `{ kept: true }` or `{ not_kept }`. `not_kept` is `tex_store_unavailable` or `not_this_chat`.
 */

import { isTexStoreUnavailable, texStateKeyFor } from "../../../../packages/shared/src/texContract/texKeys.cjs";
import { sha256Hex } from "../controlPlane/client.js";

/** `sha256("memory")`: the record's one name in its chat's object. */
export const CHAT_MEMORY_NAME = "c064fbca9d9de8dd9bb0624984403b28d0da807a69365d4f7fb09123ecb0c405";

/** Where a chat's record was kept in the bucket before it had an object. */
export const LEGACY_RECORD_PREFIX = ".context/agent/groups/";
const LEGACY_RECORD = /^\.context\/agent\/groups\/[0-9a-f]{64}\.json$/;

class NotKept extends Error {}
class RefusedError extends Error {}

/** The bucket key for `chat`, checked against the one passed: anything else is refused. */
async function legacyKeyOf(chat, legacy) {
  if (typeof chat !== "string" || chat === "" || chat.length > 256) throw new RefusedError("Pass the chat's key");
  if (typeof legacy !== "string" || !LEGACY_RECORD.test(legacy) || legacy !== `${LEGACY_RECORD_PREFIX}${await sha256Hex(chat)}.json`) {
    throw new RefusedError("Pass this chat's own record key");
  }
  return legacy;
}

/** `{ key, legacy }` in the chat's object, or `{ key: legacy, legacy: null }` in the bucket for a store built for no chat. */
function placeOf(store, chat, legacy) {
  const chats = Array.isArray(store?.texChats) ? store.texChats : [];
  if (chats.length === 0) return { key: legacy, legacy: null };
  if (!chats.includes(chat)) throw new NotKept("another chat");
  return { key: texStateKeyFor(chat, CHAT_MEMORY_NAME), legacy };
}

const notKeptOf = (error) => (isTexStoreUnavailable(error) ? "tex_store_unavailable" : "not_this_chat");
const isNotKept = (error) => error instanceof NotKept || isTexStoreUnavailable(error);

async function guarded(run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof RefusedError) return { refused: error.message };
    if (!isNotKept(error)) throw error;
    return { not_kept: notKeptOf(error) };
  }
}

/** The record's text on the session's own store (`{ chat, legacy }`). */
export async function readChatRecord(store, { chat, legacy }) {
  return await guarded(async () => {
    const place = placeOf(store, chat, await legacyKeyOf(chat, legacy));
    const held = await store.get(place.key);
    if (held) return { text: await held.text() };
    if (place.legacy === null) return { text: null };
    return await moveIn(store, place.key, place.legacy);
  });
}

/** The bucket's old copy, moved into the object: deleted only once the object's read-back is the same bytes. */
async function moveIn(store, key, legacy) {
  const old = await store.get(legacy);
  if (!old) return { text: null };
  const bytes = await old.text();
  // Only where nothing is yet: a turn that kept the record meanwhile is never overwritten with the older copy.
  await store.put(key, bytes, { onlyIf: { absent: true } });
  const back = await store.get(key);
  const read = back ? await back.text() : null;
  if (read !== bytes) return { text: read ?? bytes, unverified: true };
  await store.delete(legacy);
  return { text: read };
}

/** Keep the record (`{ chat, legacy, text }`): in the chat's object when the store was built for it, the bucket otherwise. */
export async function writeChatRecord(store, { chat, legacy, text }) {
  return await guarded(async () => {
    const place = placeOf(store, chat, await legacyKeyOf(chat, legacy));
    if (typeof text !== "string") throw new RefusedError("Pass the record as a string");
    await store.put(place.key, text);
    return { kept: true };
  });
}
