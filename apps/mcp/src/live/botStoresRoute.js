/**
 * `POST /files/bot-stores`: the chats this workspace's bots keep in stores of their own (`botStore.js`, SUPA-367), for
 * Download as folders (`apps/mobile/features/console/files/botStoresDownload.ts`).
 *
 * - `{}` → `{kind: "botStores", bots: [{bot, name}]}`: the stores the caller may take a copy of.
 * - `{bot}` → `{kind: "botChats", chats: [...]}`: the chats one of them keeps.
 * - `{bot, chat, after?}` → `{kind: "botLedger", manifest, lines, next}`: one page of a chat, oldest first, each entry a
 *   line of JSON, as the person's own chat with Tex is downloaded (`texLedgerExport.ts`).
 *
 * Who: the workspace's owner on a full-access connection, for every bot's; anyone else, their own bots' only. The object
 * decides that from its own members and cards (`workspaceStore/botStores.js`) and this route decides it again, on every
 * page. A bot the caller may not copy and one that is not there answer the same 404. Free on every plan, like the rest
 * of the download. A workspace whose notes are not in its object has no bot stores: 409 `not_object`.
 */

import { actorFor } from "../context/identity.js";
import { json } from "../http/responses.js";
import { canSee } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { objectReader } from "../store/objectLookup.js";
import { sealedLedger } from "../texStore/sealedLedger.js";
import { speakersOf } from "../tools/notes/botCards.js";

export const BOT_STORES_PATH = "/files/bot-stores";
/** Entries a page reads, as the person's own chat's download does. */
export const BOT_LEDGER_PAGE = 50;
const MAX_BODY_BYTES = 1024;
const FIELDS = new Set(["bot", "chat", "after"]);

const refusal = (error, status) => json({ error }, status);

async function readBody(request) {
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) return null;
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body) || !Object.keys(body).every((key) => FIELDS.has(key))) return null;
  const { bot, chat, after } = body;
  if (![bot, chat].every((value) => value === undefined || (typeof value === "string" && value !== ""))) return null;
  if ((chat !== undefined && bot === undefined) || (after !== undefined && (chat === undefined || !Number.isSafeInteger(after)))) return null;
  return body;
}

/** Serves the bots' stores for `session` on `store` (the request's own store). */
export async function handleBotStores(request, store, session) {
  if (request.method !== "POST") return refusal("method_not_allowed", 405);
  if (!hasScope(session, SCOPE_READ)) return refusal("forbidden", 403);
  const body = await readBody(request);
  if (body === null) return refusal("invalid_request", 400);

  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || reader.judged.audience !== "member" || typeof reader.client.botStores?.list !== "function") return refusal("not_object", 409);
  store.actor = actorFor(session);
  const [privacy, answer] = await Promise.all([loadPrivacyState(store), reader.client.botStores.list({ ...reader.judged, handles: speakersOf(store) }).catch(() => null)]);
  if (privacy.error || answer === null || reader.settledBehind(answer)) return refusal("unavailable", 503);
  if (answer.served !== true || !Array.isArray(answer.bots)) return refusal("not_object", 409);

  const owns = session.role === "owner" && session.scope === "private";
  const sees = (path) => typeof path === "string" && canSee(path, session.scope, privacy.rules, privacy.overrides, session.grantedGroups);
  const bots = answer.bots.filter((each) => owns || (each.mine === true && sees(each.path)));
  if (body.bot === undefined) return json({ kind: "botStores", bots: bots.map(({ bot, name }) => ({ bot, name })) });

  if (!bots.some((each) => each.bot === body.bot)) return refusal("not_found", 404);
  const ledger = sealedLedger(store.botLedger?.(body.bot) ?? null);
  // A store the workspace lists and this deployment can't reach is said to be missing from the copy, never left out unsaid.
  if (ledger === null) return refusal("unavailable", 503);
  try {
    if (body.chat === undefined) return json({ kind: "botChats", chats: (await ledger.chats()).map(({ chat }) => chat) });
    const { manifest, entries = [], next } = await ledger.read(body.chat, { ...(body.after === undefined ? {} : { after: body.after }), limit: BOT_LEDGER_PAGE });
    return json({ kind: "botLedger", manifest: Number(manifest?.count ?? 0) > 0 ? JSON.stringify(manifest) : null, lines: entries.map((entry) => JSON.stringify(entry)), next: Number.isSafeInteger(next) ? next : null });
  } catch (error) {
    return error?.name === "TexObjectRefused" ? refusal("invalid_request", 400) : refusal("unavailable", 503);
  }
}
