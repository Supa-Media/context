/**
 * One Gmail mailbox's push state, one Durable Object per mailbox, named
 * `gmail-push:<mailbox key>` and placed like every object here. The key is the
 * SHA-256 of the lowercased address (`mailboxKeyOf`), so Convex never hands the
 * gateway an address: the only address the gateway sees is the one in a push.
 *
 * It keeps three things: the connection the mailbox belongs to, when its Gmail
 * watch runs out, and when a push last pulled its mail forward. Nothing else:
 * no address, no history id, no message.
 *
 * The rules live in plain functions over a tiny `{ get, put }` storage, so the
 * tests run them without the Workers runtime. The class below is the thin
 * shell that gives them Durable Object storage.
 */
import { objectByName } from "../objectPlace.js";

/**
 * Pushes for one mailbox closer together than this share one pull: Gmail sends a
 * notification per change, and one pull reads them all.
 */
export const REPEAT_WINDOW_MS = 120_000;
const MAX_ID = 200;

/**
 * A push came in. `pull` is true only when a connection is known and the last
 * pull is at least `REPEAT_WINDOW_MS` old; a pull records its own time.
 */
export async function landedOn(storage, now) {
  const connectionId = await storage.get("connectionId");
  if (typeof connectionId !== "string") return { connectionId: null, pull: false };
  const lastPullAt = await storage.get("lastPullAt");
  const pull = typeof lastPullAt !== "number" || now - lastPullAt >= REPEAT_WINDOW_MS;
  if (pull) await storage.put("lastPullAt", now);
  return { connectionId, pull };
}

/** The watch Convex just renewed for this mailbox. Refuses what is not a short id and a finite time. */
export async function watchedOn(storage, { connectionId, expiresAt }) {
  if (typeof connectionId !== "string" || connectionId.length === 0 || connectionId.length > MAX_ID) return false;
  if (!Number.isFinite(expiresAt)) return false;
  await storage.put("connectionId", connectionId);
  await storage.put("watchExpiresAt", expiresAt);
  return true;
}

/** `{ connectionId, watchExpiresAt }`; each null until it is known. */
export async function stateOf(storage) {
  const connectionId = await storage.get("connectionId");
  const watchExpiresAt = await storage.get("watchExpiresAt");
  return {
    connectionId: typeof connectionId === "string" ? connectionId : null,
    watchExpiresAt: typeof watchExpiresAt === "number" ? watchExpiresAt : null,
  };
}

/** A mailbox's key: hex SHA-256 of its trimmed, lowercased address (the same as Convex's `/mailboxes`). */
export async function mailboxKeyOf(address) {
  const bytes = new TextEncoder().encode(address.trim().toLowerCase());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The mailbox's object by its key, as the receiver and the cron use it: the three calls, over HTTP to the object. */
export function mailboxFor(env, key) {
  const stub = objectByName(env.GMAIL_PUSH_MAILBOX, `gmail-push:${key}`);
  const call = async (path, body) => {
    const answer = await stub.fetch(new Request(`https://mailbox.invalid${path}`, { method: "POST", body: JSON.stringify(body) }));
    if (!answer.ok) throw new Error(`gmail push mailbox answered ${answer.status}`);
    return answer.json();
  };
  return {
    landed: (now) => call("/landed", { now }),
    watched: (watch) => call("/watched", watch),
    state: () => call("/state", {}),
  };
}

/** The Durable Object class. `fetch` routes the three calls above to the functions over its own storage. */
export class GmailPushMailboxObject {
  constructor(state) {
    this.storage = state.storage;
  }

  async fetch(request) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const path = new URL(request.url).pathname;
    const body = await request.json().catch(() => ({}));
    if (path === "/landed") return Response.json(await landedOn(this.storage, Number.isFinite(body?.now) ? body.now : Date.now()));
    if (path === "/watched") return Response.json({ ok: await watchedOn(this.storage, body ?? {}) });
    if (path === "/state") return Response.json(await stateOf(this.storage));
    return new Response(null, { status: 404 });
  }
}
