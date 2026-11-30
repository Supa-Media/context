/**
 * THE GROUP CHAT A GRANT IS FOR, AS CONTEXT HOLDS IT: never as a call names it.
 *
 * A group chat's browser tag and its browser's sealed sign-ins (`texContract/browserOwner.cjs` `groupBrowserOwner`,
 * `vault/agent/browserJar.js`) are made from the chat's two hashes: its key and its people. Both are guessable from
 * who is in the chat, so a call that named them would reach any chat's browser it could name. Here the key is the
 * grant's own (`session.texChatId`, set by the control plane on a group chat's grant, `sessionPayload.js`), and the
 * people are the chat's own inbox's answer for that key (`TEXTING.pageJobs`, the hash its last turn used, which the
 * Tex page's computer view reads too, `http/texPage/browser.js`). Any other grant, or a chat with no people kept yet,
 * has none.
 */

import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../machines/reach.js";
import { browserOwner, groupBrowserOwner } from "../../../../packages/shared/src/texContract/browserOwner.cjs";
import { fetchPageJobs } from "../../../../packages/shared/src/texContract/pageJobs.cjs";

const HEX64 = /^[0-9a-f]{64}$/;

/** `{ key, members }` for a group chat's grant, from Context's own records; null for any other grant or none kept. */
export async function grantChatOf(env, session) {
  if (session?.actorClientId !== TEXTS_GROUP_CLIENT_ID || !HEX64.test(session.texChatId ?? "")) return null;
  const { people = null } = await fetchPageJobs(env, { groupKey: session.texChatId });
  return typeof people === "string" && HEX64.test(people) ? { key: session.texChatId, members: people } : null;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The browser a texting grant's turn opens, as Context makes it: `{ owner, chat }`, the owner tag
 * (`texContract/browserOwner.cjs`, this deployment's secret) and, in a group chat, the chat's profile hash
 * (`Supa-Media/tex:tex/gateway/agent/browserProfile.js`, `tex-chat:<key>`); null for any other grant, a group chat with no
 * people kept, or no secret. A saved Browserbase profile is found and released only under these, never the call's.
 */
export async function grantBrowserOf(env, session) {
  if (session?.actorClientId === TEXTS_CLIENT_ID) {
    const owner = await browserOwner(env, session.actorUserId).catch(() => null);
    return typeof owner === "string" && HEX64.test(owner) ? { owner, chat: null } : null;
  }
  const chat = await grantChatOf(env, session).catch(() => null);
  if (chat === null) return null;
  const owner = await groupBrowserOwner(env, chat).catch(() => null);
  return typeof owner === "string" && HEX64.test(owner) ? { owner, chat: await sha256Hex(`tex-chat:${chat.key}`) } : null;
}
