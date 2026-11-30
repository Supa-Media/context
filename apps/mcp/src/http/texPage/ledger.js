/**
 * `POST /tex/page/ledger`: a chat's history file on the Tex page (decided by
 * the owner, 2026-11-02: the ledger is one history file, shown raw, with
 * filters, and a view of exactly what Tex sees).
 *
 *  - `{handle, chat, view: "raw", kinds?, day?, after?, before?}` → `{manifest, entries, next?, before?}`:
 *    the ledger's entries as kept, oldest first (or newest first with `before`), 100 at a time.
 *  - `{handle, chat, view: "sees"}` → `{settings, text}`: the chat as the next texted turn is
 *    shown it, rendered by the turn's own code in Tex's Worker (`texStore/texViews.js`, `agent/chatSees.js`).
 *  - `{handle, chat, view: "conversations"}` and `{…, view: "conversation", thread}`: the chat's
 *    conversations, and one of them with its texts (`conversations.js`).
 *  - `{handle, chat, view: "pages"}` → `{pages}`: the pages the chat's turns and jobs wrote (`pages.js`).
 *
 * Who may, and which chat: `page.js`, as every Tex page route; a group's
 * ledger only for the chat's own people, and every view of it read under the
 * chat's members log (`sealedLedger.js`): nothing said while someone here now
 * was away, and no plain hash of anyone's number. Nothing here is logged but
 * the route and outcome (`serve.js`).
 */

import { ledgerFor } from "../../texStore/wire.js";
import { sealedLedger } from "../../texStore/sealedLedger.js";
import { ONE_TO_ONE_CHAT } from "../../../../../packages/shared/src/texContract/texStoreNames.cjs";
import { texSees } from "../../texStore/texViews.js";
import { LEDGER_KINDS } from "../../texStore/ledger.js";
import { handleOf, startOfDay } from "./page.js";
import { conversationsView, conversationView } from "./conversations.js";
import { pagesView } from "./pages.js";

/** Entries one raw page answers. */
export const RAW_PAGE = 100;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Which ledger a page's chat is: the person's one-to-one, or the group's. */
function placeOf(chat) {
  if (chat?.owner?.person) return { owner: { person: chat.owner.person }, name: ONE_TO_ONE_CHAT };
  if (chat?.owner?.chat) return { owner: { chat: chat.owner.chat }, name: chat.owner.chat };
  return null;
}

/** A day the person names (`YYYY-MM-DD`, their own time zone) as `{since, until}`, or null. */
export function dayRange(day, timeZone) {
  const named = typeof day === "string" ? DAY.exec(day) : null;
  if (named === null) return null;
  const noon = Date.UTC(Number(named[1]), Number(named[2]) - 1, Number(named[3]), 12);
  if (!Number.isFinite(noon)) return null;
  const since = startOfDay(noon, timeZone);
  return { since, until: startOfDay(since + 36 * 3_600_000, timeZone) };
}

const seqOf = (value) => (Number.isSafeInteger(value) ? value : null);

/** The page's answer for a chat's history file. Throws only when the request is not one it reads. */
export async function ledgerView(env, page, chat, body, { now = Date.now() } = {}) {
  const place = placeOf(chat);
  const ledger = place === null ? null : sealedLedger(ledgerFor(env, place.owner));
  if (ledger === null) return { manifest: null, entries: [] };
  if (body?.view === "sees") return await texSees(env, ledger, place.name, { timeZone: page.timeZone || "UTC", now });
  // The chat's conversations, and one of them (`conversations.js`).
  if (body?.view === "conversations") return await conversationsView(ledger, place.name);
  if (body?.view === "conversation") return await conversationView(ledger, place.name, body?.thread);
  // The pages its turns and jobs wrote (`pages.js`): a call that named no workspace wrote in the chat's own.
  if (body?.view === "pages") return await pagesView(ledger, place.name, chat.kind === "me" ? handleOf(body?.handle) : handleOf(chat.about?.context ?? null));
  const kinds = Array.isArray(body?.kinds) ? body.kinds.filter((kind) => LEDGER_KINDS.has(kind)) : null;
  const range = dayRange(body?.day, page.timeZone);
  const before = seqOf(body?.before);
  const read = await ledger.read(place.name, {
    ...(before !== null ? { before } : (seqOf(body?.after) !== null ? { after: seqOf(body.after) } : {})),
    ...(kinds !== null && kinds.length > 0 ? { kinds } : {}),
    ...(range ?? {}),
    // One job's work (its page), or the chat with no job's work (the Jobs filter off).
    ...(typeof body?.job === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(body.job) ? { job: body.job } : body?.jobs === false ? { jobs: false } : {}),
    limit: RAW_PAGE,
  });
  return { manifest: read.manifest, entries: read.entries ?? [], ...(Number.isSafeInteger(read.sealed) ? { sealed: read.sealed } : {}), ...(Number.isSafeInteger(read.next) ? { next: read.next } : {}), ...(Number.isSafeInteger(read.before) ? { before: read.before } : {}) };
}
