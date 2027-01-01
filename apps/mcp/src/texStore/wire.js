/**
 * How the gateway talks to a Tex store Durable Object (`texStore.js`): one
 * `fetch` per call, the call in a header and a body's bytes as the body, so a
 * note is never base64'd or JSON-escaped on the way.
 *
 * `serveTexStore` is the object's side, `texBucket` the gateway's: an object
 * shaped like an R2 bucket binding, so `new R2Store(texBucket(stub))` is the
 * gateway's ordinary store over the Durable Object (`store/r2.js`). `texTimers`
 * is the gateway's client for the routine alarms (`alarms.js`).
 */

import { withHistoryView } from "./historyView.js";
import { sealedLedger } from "./sealedLedger.js";
import { objectByName } from "../objectPlace.js";
import { DESK_FROZEN_STEPS, DESK_LEDGER, readCard, readDesk } from "./desk.js";
import { R2Store } from "../store/r2.js";
import { ledgerIn } from "../../../../packages/shared/src/texContract/chatLedger.cjs";
import {
  CALL,
  META,
  TexObjectRefused,
  callTexStore,
  gatewayTexStoreWith,
  ownerName,
  pack,
  r2Shaped,
  texBucket,
  texBucketStoreWith,
  texStoreStubWith,
  texTimers,
  unpack,
} from "../../../../packages/shared/src/texContract/texStoreWire.cjs";

/** The client half of the wire is shared with Tex's own client (`texStoreWire.cjs`); the gateway's callers import it from here. */
export { callTexStore, ownerName, r2Shaped, texBucket, texTimers };

/**
 * The Durable Object a person's (`person`: their workspace id) or a group
 * chat's (`chat`: its id) Tex notes live in, with every call naming its owner
 * (`texStoreWire.cjs` `texStoreStubWith`). `null` without the binding.
 */
export function texStoreStub(env, owner) {
  return texStoreStubWith(objectByName, env, owner);
}

/** What a page shows from a chat's notes: About, routines and check-ins are all notes. */
const NOTE_SECTIONS = Object.freeze(["about", "routines", "checkins"]);
/** A note's text, not the object's own bookkeeping (`state/`): only those change what the page shows. */
const touchesNotes = (key) => typeof key === "string" && key.startsWith("notes/");

const unknownOp = () => Response.json({ error: "unknown_op" }, { status: 400 });

/**
 * A call from outside the gateway's own turns (the control plane's door, `door.js`) says so in this header. Its ledger
 * reads are sealed (`sealedLedger.js`), and the object's other copies of a chat's words, which no reader outside a turn
 * needs, are refused.
 */
export const READER = "x-tex-reader";
export const OUTSIDE = "outside";
const OUTSIDE_REFUSED = new Set(["desk", "ledger_oldest", "rounds_get", "warm_get", "frozen_get"]);

/**
 * The Durable Object's answer to one call. `objects` is `texObjects(sql)`,
 * built once per object. `timers` is the object's routine alarms
 * (`{schedule(alarm), cancel(id)}`, `texStore.js`); without it the alarm
 * calls are unknown.
 */
export async function serveTexStore(stored, request, timers = null, live = null, locks = null) {
  // The chat's history file is answered from its ledger, never kept (`historyView.js`).
  const objects = withHistoryView(stored);
  let call;
  try {
    call = unpack(request.headers.get(CALL));
  } catch {
    return Response.json({ error: "bad_call" }, { status: 400 });
  }
  const outside = request.headers.get(READER) === OUTSIDE;
  if (outside && OUTSIDE_REFUSED.has(call?.op)) return Response.json({ error: "refused", message: "not read from outside the gateway's turns" }, { status: 422 });
  try {
    switch (call?.op) {
      case "schedule": {
        if (!timers) return unknownOp();
        // The alarm rides in the body, so a payload never has to fit a header.
        let alarm;
        try {
          alarm = JSON.parse(await request.text());
        } catch {
          throw new TexObjectRefused("not an alarm");
        }
        await timers.schedule(alarm);
        return Response.json({ ok: true });
      }
      case "cancel":
        if (!timers) return unknownOp();
        await timers.cancel(call.id);
        return Response.json({ ok: true });
      // A group chat's write lock (`writeLock.js`): only a chat's own store has one.
      case "write_lock":
        if (!locks) return unknownOp();
        return Response.json(locks.take({ turn: call.turn, tool: call.tool, pages: call.pages, job: call.job, ended: call.ended }));
      case "write_unlock":
        if (!locks) return unknownOp();
        return Response.json(locks.give({ turn: call.turn, ended: call.ended }));
      case "head":
        return new Response(null, { headers: { [META]: pack(objects.head(call.key)) } });
      case "get": {
        const found = objects.get(call.key, call.options ?? {});
        if (found === null || found.body === undefined) return new Response(null, { headers: { [META]: pack(found) } });
        const { body, ...meta } = found;
        // Said in the call, not read off the response: an empty note's response may carry no body at all.
        return new Response(body, { headers: { [META]: pack({ ...meta, hasBody: true }) } });
      }
      case "put": {
        const bytes = new Uint8Array(await request.arrayBuffer());
        const written = await objects.put(call.key, bytes, call.options ?? {});
        if (written !== null && touchesNotes(call.key)) live?.changed(NOTE_SECTIONS);
        return new Response(null, { headers: { [META]: pack(written) } });
      }
      case "delete":
        objects.delete(call.keys);
        if ((Array.isArray(call.keys) ? call.keys : [call.keys]).some(touchesNotes)) live?.changed(NOTE_SECTIONS);
        return Response.json({ ok: true });
      // The chat's Tex page: views of its one log (`pageRecords.js`), empty until the log provides them.
      case "page_list":
        if (!objects.records) return Response.json({ items: [], count: 0 });
        return Response.json({
          ...objects.records.list(call.kind, { chat: call.chat ?? undefined, limit: call.limit, cursor: call.cursor, since: call.since }),
          ...(call.kind === "mailcheck" ? { waiting: objects.records.waiting(call.chat ?? undefined) } : {}),
        });
      case "page_poke":
        live?.changed(Array.isArray(call.sections) ? call.sections : []);
        return Response.json({ ok: true });
      case "list":
        return Response.json(objects.list(call.options ?? {}));
      case "desk":
        return Response.json({
          ...readDesk(objects),
          ...(objects.ledger ? { ledger: objects.ledger.read(DESK_LEDGER.chat, DESK_LEDGER.options) } : {}),
          // The one-to-one chat's frozen modules, by step (null when none kept), so a frozen turn makes no call of its own.
          ...(objects.frozen ? { frozen: Object.fromEntries(DESK_FROZEN_STEPS.map((step) => [step, objects.frozen.get(DESK_LEDGER.chat, step) ?? null])) } : {}),
        });
      // A person's member card, the one note a group chat's turn reads of their object (`desk.js` `readCard`).
      case "card":
        return Response.json({ card: readCard(objects) });
      case "wipe":
        objects.wipe();
        objects.ledger?.wipe();
        objects.rounds?.wipe();
        objects.frozen?.wipe();
        objects.warm?.wipe();
        return Response.json({ ok: true });
      // A texted turn's rounds, for a try of the same text after a crash (`rounds.js`, `agent/savedRounds.js`).
      case "rounds_put": {
        if (!objects.rounds) return unknownOp();
        let data;
        try {
          data = JSON.parse(await request.text());
        } catch {
          throw new TexObjectRefused("not rounds");
        }
        return Response.json(objects.rounds.put(call.chat, call.key, data));
      }
      case "rounds_get":
        if (!objects.rounds) return unknownOp();
        return Response.json({ rounds: objects.rounds.get(call.chat, call.key) });
      case "rounds_forget":
        if (!objects.rounds) return unknownOp();
        return Response.json(objects.rounds.forget(call.chat, call.key));
      // A chat's prompt modules frozen for the day (`frozen.js`, `agent/frozenModules.js`).
      case "frozen_put": {
        if (!objects.frozen) return unknownOp();
        let data;
        try {
          data = JSON.parse(await request.text());
        } catch {
          throw new TexObjectRefused("not frozen modules");
        }
        return Response.json(objects.frozen.put(call.chat, call.step, data));
      }
      // A chat's last cached prompt prefix, to warm the model's cache (`warm.js`, `agent/warmPrefix.js`).
      case "warm_put": {
        if (!objects.warm) return unknownOp();
        let data;
        try {
          data = JSON.parse(await request.text());
        } catch {
          throw new TexObjectRefused("not a prefix");
        }
        return Response.json(objects.warm.put(call.chat, data));
      }
      case "warm_get":
        if (!objects.warm) return unknownOp();
        return Response.json({ warm: objects.warm.get(call.chat) });
      case "warm_used":
        if (!objects.warm) return unknownOp();
        return Response.json(objects.warm.used(call.chat));
      case "frozen_get":
        if (!objects.frozen) return unknownOp();
        return Response.json({ frozen: objects.frozen.get(call.chat, call.step) });
      case "ledger_append":
      case "ledger_prepend": {
        if (!objects.ledger) return unknownOp();
        // The entries ride in the body, so a long tool result never has to fit a header.
        let entries;
        try {
          entries = JSON.parse(await request.text());
        } catch {
          throw new TexObjectRefused("not ledger entries");
        }
        const added = call.op === "ledger_prepend" ? objects.ledger.prepend(call.chat, entries) : objects.ledger.append(call.chat, entries);
        if (added.added > 0) objects.ledgerChanged?.(added.kinds);
        return Response.json(added);
      }
      case "ledger_read":
        if (!objects.ledger) return unknownOp();
        return Response.json((outside ? sealedLedger(objects.ledger) : objects.ledger).read(call.chat, call.options ?? {}));
      case "ledger_oldest":
        if (!objects.ledger) return unknownOp();
        return Response.json({ oldest: objects.ledger.oldest(call.chat) });
      case "ledger_chats":
        if (!objects.ledger) return unknownOp();
        return Response.json({ chats: objects.ledger.chats() });
      default:
        return unknownOp();
    }
  } catch (error) {
    if (error instanceof TexObjectRefused) return Response.json({ error: "refused", message: error.message }, { status: 422 });
    throw error;
  }
}

/** A Tex object's store over its bucket-shaped client: notes as R2, and the desk and the chat ledgers beside them. */
export function texBucketStore(bucket) {
  return texBucketStoreWith(R2Store, bucket);
}

/**
 * The store over an owner's object, from inside the gateway: `owner` is
 * `person:<workspaceId>` or `chat:<chatId>`, as a Tex key names it
 * (`store/texRouting.js`, which has already checked it is this workspace's).
 * `null` without the binding.
 */
export function gatewayTexStore(env) {
  return gatewayTexStoreWith(objectByName, R2Store, env);
}

/**
 * The ledgers in one owner's Tex object (`{person: workspaceId}` or `{chat: groupKey}`), from inside the gateway, or
 * null without the binding: `{append(chat, entries), read(chat, options), chats()}` (`chatLedger.cjs` `ledgerIn`).
 */
export function ledgerFor(env, owner) {
  return ledgerIn(gatewayTexStore(env), owner);
}
