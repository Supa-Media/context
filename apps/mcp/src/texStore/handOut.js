/**
 * Handing a group chat's Tex store to the Tex object that runs the chat (Dev2, 2026-12-30: "migrate everything to stay in
 * tex"; `docs/decisions/texting-assistant/tex-durable-objects.md`, "Stores move to Tex's own objects").
 *
 * The chat's `TexChat` asks, over the `TexMcp` binding on the chat's own grant (`http/texStoreHandDoor.js`), and copies
 * this store page by page, as a person's store was merged into their workspace's object (`merge.js`). Two things differ:
 *
 * - **Nothing is final until `hand_done`.** From `hand_out` this store holds writes back and still reads out its notes
 *   and its ledger, for at most `HAND_MS`. A copy that failed says `hand_cancel`; one that simply stopped runs out of
 *   time. Either way the held writes land here and nothing is lost; after `hand_done` they land in the new home. Each
 *   try has a name of its own (`hand`), so a late `hand_done` never ends a newer one, and two stores never both think
 *   they are the chat's.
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
import { OWNER_HEADER, TexMoved, passedOn, setPlace } from "./move.js";

/** The calls only the chat's own `TexChat` makes, through the door. */
export const HAND_OPS = new Set(hand.HAND_OPS);
/** How long a hand-over may take before this store takes writes again. */
export const HAND_MS = hand.HAND_MS;
/** Marks a call as the door's: the door sets it after its checks, and drops it from any other call. */
export const HAND_HEADER = "x-tex-hand";
/** The route a passed-on call takes to a `TexChat`, which has routes of its own. */
export const CHAT_STORE_PATH = hand.CHAT_STORE_PATH;
const CHAT_OWNER = /^chat:[0-9a-f]{64}$/;
/** A person's store, handed over by their workspace's object (`workspaceStore/texHost.js`). */
export const PERSON_OWNER = /^person:[A-Za-z0-9_-]{1,64}$/;
/** How many hand-overs, one begun again after another, a call is held through. */
const MAX_HAND_WAITS = 3;
const OBJECT_ID = /^[0-9a-f]{64}$/;

/** Whether this store now belongs to the chat's `TexChat`. */
export const handed = (place) => place.handedAt !== undefined;
/** Whether a hand-over is under way: writes wait, reads don't. */
export const handing = (place, now) => !handed(place) && typeof place.handUntil === "number" && now < place.handUntil;

const refuse = (error, status) => Response.json({ error }, { status });

/**
 * This store's answer to one hand-over call. `call` is what it says; `owner` whose store the caller named, already
 * checked against the chat's grant by the door. `write` keeps the place where the host keeps its own, and `whose` is the
 * owners the host may hand over.
 */
export async function serveHandOut(call, owner, { sql, objects, place, now, env, busy, retired, whose = CHAT_OWNER, write = (fields) => setPlace(sql, fields) }) {
  if (!whose.test(owner ?? "")) return refuse("not_a_chat", 400);
  if (typeof call.to !== "string" || !OBJECT_ID.test(call.to)) return refuse("bad_hand", 400);
  const mine = place.handTo === call.to && place.hand === call.hand;
  if (call.op === "hand_out") {
    // Handed over already. To this very object, whose record of it was lost: told which try it was.
    if (handed(place)) return Response.json({ error: "handed", ...(place.handTo === call.to ? { hand: place.hand } : {}) }, { status: 409 });
    if (handing(place, now()) && place.handTo !== call.to) return refuse("handing", 409);
    // A gateway that can't reach the object (a preview) could never pass a call on.
    if (!reachable(env, call.to)) return refuse("tex_store_unavailable", 503);
    // A routine running now would be copied as still due, and run again in its new home.
    if (busy()) return refuse("busy", 409);
    const name = crypto.randomUUID();
    write({ handTo: call.to, handOwner: owner, hand: name, handUntil: now() + HAND_MS });
    return Response.json({ hand: name, ...(await mergeManifest(sql, objects)) });
  }
  if (!mine) return refuse("not_handing", 409);
  if (call.op === "hand_done") {
    if (handed(place)) return Response.json({ ok: true });
    if (!handing(place, now())) return refuse("not_handing", 409);
    // One synchronous step: every call from here is passed on.
    write({ handedAt: now() });
    retired();
    return Response.json({ ok: true });
  }
  if (!handing(place, now())) return refuse("not_handing", 409);
  if (call.op === "hand_page") return new Response(notesAfter(objects, call.after));
  if (call.op === "hand_ledger") return Response.json(ledgerAfter(sql, call.after));
  if (call.op === "hand_cancel") {
    write({ handUntil: 0 });
    return Response.json({ ok: true });
  }
  return refuse("unknown_op", 400);
}

function reachable(env, id) {
  try {
    return Boolean(env?.TEX_CHAT) && objectById(env.TEX_CHAT, id) !== null;
  } catch {
    return false;
  }
}

/**
 * The calls held back while a store is handed over. A ledger's writer drops a line that is refused, so a write stopped by
 * the guard (`TexMoved`) waits until the hand-over ends, and is asked again.
 */
export function handHolds(now) {
  const held = [];
  const until = (ms) => new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.max(0, ms));
    held.push(() => (clearTimeout(timer), resolve()));
  });
  return {
    /** The hand-over under way is done, called off or out of time. */
    settled() {
      for (const go of held.splice(0)) go();
    },
    /** `work()`, asked again after each hand-over that stopped it; `otherwise()` once there is no store here to ask. */
    async through(work, place, otherwise, waits = MAX_HAND_WAITS) {
      for (let left = waits; ; left -= 1) {
        if (handed(place())) return await otherwise();
        try {
          return await work();
        } catch (error) {
          if (!(error instanceof TexMoved)) throw error;
          if (handed(place())) return await otherwise();
          if (left <= 0) return refuse("tex_store_moving", 503);
          await until((place().handUntil ?? 0) - now());
        }
      }
    },
  };
}

/** An ordinary call to a store that was handed over, passed on to the chat's object, with the bytes already read. */
export async function forwardHanded(env, place, request, body) {
  const namespace = env?.TEX_CHAT;
  if (!namespace) return refuse("tex_store_moving", 503);
  const headers = new Headers(request.headers);
  headers.set(OWNER_HEADER, place.handOwner);
  const url = new URL(request.url);
  url.pathname = `${CHAT_STORE_PATH}${url.pathname}`;
  return await objectById(namespace, place.handTo).fetch(passedOn(request, url, headers, body));
}

/** The copy kept here after a hand-over, removed: the chat's store was wiped, so nothing of it is kept anywhere. */
export function clearHanded(sql) {
  for (const table of ["chunks", "objects", "ledger", "ledger_chats", "ledger_rounds", "ledger_warm", "ledger_frozen"]) sql.exec(`DELETE FROM ${table}`);
  clearAlarms(sql);
}

/** One line per step that settles a hand-over: counts and ids, never a key or a word. */
export function logHand(op, status, place) {
  console.log(JSON.stringify({ event: "tex_store_hand", op, status, to: typeof place.handTo === "string" ? place.handTo.slice(0, 12) : null }));
}
