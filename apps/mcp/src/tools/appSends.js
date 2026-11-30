/**
 * AN APP CHAT'S WORDS, RECORDED AT CONTEXT'S DOOR AND CLAIMED ONCE BY ITS TURN (`docs/decisions/texting-assistant/tex-service.md`).
 *
 * A phone's text reaches Tex's Worker straight from the provider, so the words its turn keeps are checked against the
 * phones the grant's person holds (`texTurnWords.js`). An app chat's text reaches Tex only through Context's own
 * `/tex/app-chat` (`http/appChatDoor.js`), on the console grant of the person who typed it, so Context sees it first:
 *
 *   - On each `send`, the door mints the message's event id (`mintAppEventId`), hands it to Tex's Worker, which must
 *     log the message under it, and records `{ user, workspace, hash, expires }` in the person's own object
 *     (`.context/agent/turns/sent/<hex>.json`, routed there by `store/texRouting.js`): the SHA-256 of the trimmed text
 *     Tex's route keeps, never the text, for fifteen minutes, created once.
 *   - The turn's handoff opens it with `words: { text, from: "app:<userId>", sent: [{ id, text }] }`, every message the
 *     turn answers. `claimAppSends` keeps them only on the app chat's own texting grant (`context_texts`, an owner in
 *     their personal workspace, `from` naming that grant's own user), when every message matches an unused, unexpired
 *     record of that user and workspace, and `text` is those messages joined as Tex's inbox joins them
 *     (`worker/inboxTurn.ts` `merged`). Then each record is marked used, with a conditional write: a record claims one
 *     turn, ever. Any miss keeps no words, which is what an app turn kept before.
 */

import { TEXTS_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";

/** The app chat's event ids, as Tex's route minted them before Context did (`appChatRoute.js`): `app:` and 16 hex digits. */
export const APP_EVENT_ID = /^app:([0-9a-f]{16})$/;
/** An app chat's sender: `app:` and the control plane's user id (`worker/appChat.ts` `APP_USER`). */
export const APP_FROM = /^app:([a-z0-9]{16,64})$/;
/** A send's text, after trimming, at most (`appChatRoute.js` `MAX_APP_TEXT`): a longer one Tex refuses, so none is recorded. */
export const MAX_APP_SEND_TEXT = 4_000;
/** How long a recorded send waits for the turn that answers it. */
export const APP_SEND_TTL_MS = 15 * 60_000;
/** The most messages one turn's words may name. */
export const MAX_APP_SENT = 20;
export const APP_SENT_PREFIX = ".context/agent/turns/sent/";

const keyOf = (eventId) => {
  const hex = APP_EVENT_ID.exec(eventId)?.[1];
  return hex === undefined ? null : `${APP_SENT_PREFIX}${hex}.json`;
};

/** A new app message's event id: the same shape as the ones Tex's route minted. */
export function mintAppEventId() {
  return `app:${[...crypto.getRandomValues(new Uint8Array(8))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Record one app send (`text`, already trimmed as Tex's route trims it) under `eventId`, created once. Answers true when
 * kept. Never throws: a send that could not be recorded keeps no words for its turn, and nothing else changes.
 */
export async function recordAppSend(store, { eventId, text, userId, workspaceId, now = Date.now() }) {
  const key = keyOf(eventId);
  if (key === null || typeof text !== "string" || text.length > MAX_APP_SEND_TEXT || typeof store?.put !== "function") return false;
  if (typeof userId !== "string" || userId === "" || typeof workspaceId !== "string" || workspaceId === "") return false;
  try {
    const record = { v: 1, user: userId, workspace: workspaceId, hash: await sha256Hex(text), expires: now + APP_SEND_TTL_MS };
    return (await store.put(key, JSON.stringify(record), { onlyIf: { absent: true } })) !== null;
  } catch {
    return false;
  }
}

/** The app chat's own texting grant: the texting client, an owner in their personal workspace, with a user id. */
export function appTurnGrant(session) {
  return session?.actorClientId === TEXTS_CLIENT_ID && session.workspaceKind === "personal" && session.role === "owner" && typeof session.actorUserId === "string" && session.actorUserId !== "";
}

/** `sent` as the handoff sends it, `[{ id, text }]` with distinct ids, or null. Nothing else of each entry is read. */
export function appSentOf(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_APP_SENT) return null;
  const sent = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object" || typeof entry.id !== "string" || !APP_EVENT_ID.test(entry.id)) return null;
    if (typeof entry.text !== "string" || entry.text.length > MAX_APP_SEND_TEXT) return null;
    if (sent.some((kept) => kept.id === entry.id)) return null;
    sent.push({ id: entry.id, text: entry.text });
  }
  return sent;
}

/** The words of `sent` as one turn's text, as Tex's inbox joins the texts one turn answers (`inboxTurn.ts` `merged`). */
const joined = (sent) => sent.map((entry) => entry.text.trim()).filter(Boolean).join("\n");

/**
 * Whether `words` (`{ text, from, sent }`, read by `texTurnWords.js` `wordsOf`) are this session's person's own app
 * sends: on, every record is marked used and true is answered. False on any miss, and then no words are kept; a record
 * already marked stays marked, so a claim that failed half way is never retried into words.
 */
export async function claimAppSends(store, session, words, { now = Date.now() } = {}) {
  if (!appTurnGrant(session)) return false;
  if (APP_FROM.exec(words?.from ?? "")?.[1] !== session.actorUserId) return false;
  const sent = appSentOf(words.sent);
  if (sent === null || typeof words.text !== "string" || joined(sent) !== words.text) return false;
  try {
    const found = [];
    for (const entry of sent) {
      const key = keyOf(entry.id);
      const object = await store.get(key);
      if (object === null || object === undefined) return false;
      const record = JSON.parse(await object.text());
      const fresh = record?.v === 1 && record.used !== true && Number(record.expires) > now;
      if (!fresh || record.user !== session.actorUserId || record.workspace !== session.workspaceId) return false;
      if (record.hash !== (await sha256Hex(entry.text))) return false;
      if (typeof object.etag !== "string" || object.etag === "") return false;
      found.push({ key, record, etag: object.etag });
    }
    for (const { key, record, etag } of found) {
      const marked = await store.put(key, JSON.stringify({ ...record, used: true }), { onlyIf: { etagMatches: etag } });
      if (marked === null) return false;
    }
    return true;
  } catch {
    return false;
  }
}
