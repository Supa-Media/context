/**
 * Handing a group chat's Tex store to the Tex object that runs the chat (Dev2, 2026-12-30: "migrate everything to stay in
 * tex"; `docs/decisions/texting-assistant/tex-durable-objects.md`, "Stores move to Tex's own objects").
 *
 * The chat's `TexChat` asks, over the `TexMcp` binding on the chat's own grant (`http/texStoreHandDoor.js`), and copies
 * this store page by page, as a person's store was merged into their workspace's object (`merge.js`). Two things differ:
 *
 * - **Nothing is final until `hand_done`.** From `hand_out` this store refuses writes and still answers reads, for at
 *   most `HAND_MS`. A copy that failed says `hand_cancel`; one that simply stopped runs out of time. Either way this
 *   store goes on as before, with nothing lost. A late `hand_done` is refused, so two stores never both think they are
 *   the chat's.
 * - **The old copy is kept.** Nothing here deletes it on a timer: it goes when the chat's store is wiped, or on Dev2's
 *   word. No call reads it.
 *
 * After `hand_done` every call is passed on by the chat object's id, so each reader here still names an owner and never
 * learns where the store lives.
 */

import { objectById } from "../objectPlace.js";
import hand from "../../../../packages/shared/src/texContract/storeHand.cjs";
import { clearAlarms } from "./alarms.js";
import { ledgerAfter, mergeManifest, notesAfter } from "./merge.js";
import { OWNER_HEADER, setPlace } from "./move.js";

/** The calls only the chat's own `TexChat` makes, through the door. */
export const HAND_OPS = new Set(hand.HAND_OPS);
/** How long a hand-over may take before this store takes writes again. */
export const HAND_MS = hand.HAND_MS;
/** Marks a call as the door's: the door sets it after its checks, and drops it from any other call. */
export const HAND_HEADER = "x-tex-hand";
/** The route a passed-on call takes to a `TexChat`, which has routes of its own. */
export const CHAT_STORE_PATH = hand.CHAT_STORE_PATH;
const CHAT_OWNER = /^chat:[0-9a-f]{64}$/;
const OBJECT_ID = /^[0-9a-f]{64}$/;

/** Whether this store now belongs to the chat's `TexChat`. */
export const handed = (place) => place.handedAt !== undefined;
/** Whether a hand-over is under way: writes wait, reads don't. */
export const handing = (place, now) => !handed(place) && typeof place.handUntil === "number" && now < place.handUntil;

const refuse = (error, status) => Response.json({ error }, { status });

/**
 * This store's answer to one hand-over call. `call` is what it says; `owner` whose store the caller named, already
 * checked against the chat's grant by the door.
 */
export async function serveHandOut(call, owner, { sql, objects, place, now, retired }) {
  if (!CHAT_OWNER.test(owner ?? "")) return refuse("not_a_chat", 400);
  if (typeof call.to !== "string" || !OBJECT_ID.test(call.to)) return refuse("bad_hand", 400);
  const mine = place.handTo === call.to;
  if (call.op === "hand_out") {
    // Handed over already, to this very object: it lost its answer, and asks `hand_done` again.
    if (handed(place)) return refuse("handed", 409);
    if (handing(place, now()) && !mine) return refuse("handing", 409);
    setPlace(sql, { handTo: call.to, handOwner: owner, handUntil: now() + HAND_MS });
    return Response.json(await mergeManifest(sql, objects));
  }
  if (!mine) return refuse("not_handing", 409);
  if (call.op === "hand_done") {
    if (handed(place)) return Response.json({ ok: true });
    if (!handing(place, now())) return refuse("not_handing", 409);
    // One synchronous step: every call from here is passed on.
    setPlace(sql, { handedAt: now() });
    retired();
    return Response.json({ ok: true });
  }
  if (!handing(place, now())) return refuse("not_handing", 409);
  if (call.op === "hand_page") return new Response(notesAfter(objects, call.after));
  if (call.op === "hand_ledger") return Response.json(ledgerAfter(sql, call.after));
  if (call.op === "hand_cancel") {
    setPlace(sql, { handUntil: 0 });
    return Response.json({ ok: true });
  }
  return refuse("unknown_op", 400);
}

/** An ordinary call to a store that was handed over, passed on to the chat's object, with the bytes already read. */
export async function forwardHanded(env, place, request, body) {
  const namespace = env?.TEX_CHAT;
  if (!namespace) return refuse("tex_store_moving", 503);
  const headers = new Headers(request.headers);
  headers.set(OWNER_HEADER, place.handOwner);
  const url = new URL(request.url);
  url.pathname = `${CHAT_STORE_PATH}${url.pathname}`;
  return await objectById(namespace, place.handTo).fetch(new Request(url, { method: request.method, headers, body }));
}

/** The copy kept here after a hand-over, removed: the chat's store was wiped, so nothing of it is kept anywhere. */
export function clearHanded(sql) {
  for (const table of ["chunks", "objects", "ledger", "ledger_chats"]) sql.exec(`DELETE FROM ${table}`);
  clearAlarms(sql);
}

/** One line per step that settles a hand-over: counts and ids, never a key or a word. */
export function logHand(op, status, place) {
  console.log(JSON.stringify({ event: "tex_store_hand", op, status, to: typeof place.handTo === "string" ? place.handTo.slice(0, 12) : null }));
}
