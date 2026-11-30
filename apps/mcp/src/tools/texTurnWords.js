/**
 * THE PERSON'S WORDS FOR A TURN OVER TEX'S MCP DOOR (`tools/texTurn.js`; `docs/decisions/texting-assistant/tex-service.md`).
 *
 * In-process, the sharing judge reads the person's own message for the turn (`session.egress.turn`, set by `/agent`).
 * Over the `TexMcp` binding each call resolves a fresh session, so those words are handed over once, by Tex's own
 * code, when the inbound handoff opens the turn (`tex_turn` op `open` with `words`), before any model runs: a door
 * action, never reachable from a model's call, and never from `_meta` or `person_said`. They are written once by
 * Tex's code before the model runs, and are not provider-signed: the live lines (Sendblue, Whapi) authenticate a
 * webhook with a shared secret sent verbatim in a header, which the receiver holds and cannot prove again to anyone,
 * and Photon's bridge sends none. So this is the trust the in-process turn already gives the texting Worker's
 * `question`, with the model taken out of it.
 *
 * Whose words: the sender's phone must be the grant's own person's or, for a group chat, one of the chat's people.
 *   - A 1:1 texting grant: the phone's keyed hash (`texts/textingPhone.js`) is one their person object keeps, or, for
 *     a person whose object keeps no texting record yet, one of the phones the control plane names for the grant's
 *     own person (`texterIdentity`).
 *   - A group chat's grant: the control plane answers whether the phone is one of the people the newest own tag was
 *     minted for (`controlPlane.chatSender`, `apps/convex/functions/lib/texIdentity/sender.ts`). A chat with a guest
 *     in it answers no: a guest chat's turn stays in-process.
 *   - An app chat's turn: it runs on a texting grant (`context_texts`) the control plane mints for the person, not on
 *     the console's grant the app calls with, and its text reaches Tex only through Context's `/tex/app-chat`, which
 *     records each send. Its words are `from: "app:<userId>"` with `sent`, every message the turn answers by its event
 *     id, kept only when each matches a record Context made at its own door and no turn has claimed
 *     (`tools/appSends.js` `claimAppSends`).
 *   - Any other grant (the console's own, a routine, an MCP client) keeps no words here.
 */

import { toolError } from "./results.js";
import { PHONE, textingPhoneHash } from "../texts/textingPhone.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { APP_FROM, appSentOf } from "./appSends.js";
import { tappedOf } from "./texTurnMarks.js";

/** The most of a person's message kept for the judge: a text as the Worker takes one (`worker/inbound.ts` `MAX_INBOUND_TEXT`). */
export const MAX_TURN_WORDS = 20_000;

/**
 * `{ text, from }` as the handoff sends it, or a refusal: `from` a phone, or an app chat (`app:<userId>`) with `sent`,
 * the messages the turn answers (`appSends.js` `appSentOf`). A phone's text that is a tapback carries `tapped`, the
 * words of the text it was on and which tapback (`texTurnMarks.js` `tappedOf`). Nothing else of the object is read.
 */
export function wordsOf(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { refused: toolError("Pass words as { text, from }: the person's message and the phone it came from. Then open the turn again.") };
  if (typeof value.text !== "string" || value.text.length > MAX_TURN_WORDS) return { refused: toolError(`Pass words.text as the person's message, at most ${MAX_TURN_WORDS} characters. Then open the turn again.`) };
  if (typeof value.from === "string" && APP_FROM.test(value.from)) {
    const sent = appSentOf(value.sent);
    if (sent === null) return { refused: toolError("Pass words.sent as the app messages the turn answers, each { id, text }. Then open the turn again.") };
    return { words: { text: value.text, from: value.from, sent } };
  }
  if (typeof value.from !== "string" || !PHONE.test(value.from)) return { refused: toolError("Pass words.from as the sender's phone in E.164 form. Then open the turn again.") };
  // A tapback the text is (`texTurnMarks.js`): the words of the text it was on, and which.
  const { tapped, refused } = tappedOf(value.tapped);
  if (refused) return { refused };
  return { words: { text: value.text, from: value.from, ...(tapped === null ? {} : { tapped }) } };
}

/** Whether `words` came from an app chat (`wordsOf` read `sent` for them). */
export const appWords = (words) => Array.isArray(words?.sent);

/** The phone hashes the person object keeps for its person, or null when it keeps no texting record (or cannot say). */
async function objectPhoneHashes(env, workspaceId) {
  try {
    const record = await workspaceClient(env, workspaceId)?.access?.texting?.get();
    return Array.isArray(record?.phoneHashes) ? record.phoneHashes : null;
  } catch {
    return null;
  }
}

/**
 * Whether `from` is a phone of the people this session's turn is for. `door` is what the `TexMcp` binding hands over:
 * the env (the gateway secret, the person objects), the control plane and the call's own token. `phoneHashes` is a
 * seam for tests: the person object's read.
 */
export async function senderOfTurn(session, from, door = {}, { phoneHashes = objectPhoneHashes } = {}) {
  const { env, controlPlane, token } = door;
  if (typeof from !== "string" || !PHONE.test(from)) return false;
  if (session?.actorClientId === TEXTS_CLIENT_ID) {
    const hash = await textingPhoneHash(env?.GATEWAY_SECRET, from);
    if (hash === null) return false;
    const kept = await phoneHashes(env, session.workspaceId);
    if (kept !== null) return kept.includes(hash);
    if (typeof controlPlane?.texterIdentity !== "function" || typeof token !== "string") return false;
    const identity = await controlPlane.texterIdentity(token, session.workspaceId).catch(() => null);
    const phones = Array.isArray(identity?.phones) ? identity.phones : [];
    for (const phone of phones) if ((await textingPhoneHash(env?.GATEWAY_SECRET, phone)) === hash) return true;
    return false;
  }
  if (session?.actorClientId === TEXTS_GROUP_CLIENT_ID) {
    if (typeof controlPlane?.chatSender !== "function" || typeof token !== "string") return false;
    return (await controlPlane.chatSender(token, from).catch(() => false)) === true;
  }
  return false;
}
