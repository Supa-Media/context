/**
 * Asking a workspace object again when it restarted under the call (SUPA-242 piece 3,
 * `projects/deploy-without-downtime`).
 *
 * Every production deploy restarts each workspace object. A call caught mid-restart throws out of `stub.fetch`
 * ("Durable Object reset because its code was updated", "Network connection lost"), and Cloudflare marks such an
 * error `retryable`; a second ask a moment later, on a fresh stub, is answered by the new code. Until now the gateway
 * passed that throw on (one deploy on 2026-12-16 failed 152 requests). Only two kinds of call are asked again:
 *
 * - **Reads** (`READ_OPS`): asking twice changes nothing.
 * - **Writes that carry an etag**: a body `put` with `onlyIf.etagMatches`, or a `ws.*` op whose fields carry
 *   `expectedEtag` (every move of a `ws.write.moveMany`). If the first ask did land before the restart, the second
 *   finds the etag moved on and is refused as a conflict, so it can never apply twice.
 *
 * `ws.grep` is a read and is left out: it is the heaviest one, and when greps themselves ran the object out of memory,
 * every one of them was sent again to the restarted object at once (2026-12-24). The agent is told to try again.
 *
 * Every other write is sent once, as before: a write with no etag that landed before the throw would apply twice.
 * An overloaded object is not asked again either (Cloudflare's advice: more asks only deepen the queue).
 *
 * Off switch: `DO_RESTART_RETRIES=off` sends every call once, exactly as before.
 */

import { CALL, unpack } from "../../../../packages/shared/src/texContract/texStoreWire.cjs";

/** At most this many asks in all (the first and two more). */
export const MAX_ATTEMPTS = 3;
/** The first wait before asking again; each later wait doubles, capped at `MAX_DELAY_MS`. */
export const BASE_DELAY_MS = 100;
export const MAX_DELAY_MS = 1000;

/**
 * The object calls that only read. Kept as a list rather than guessed from a name: an op not named here is sent
 * once unless it carries an etag. The `texBucket` reads (`head`, `get`, `list`, ...) and the `ws.*` reads.
 */
export const READ_OPS = Object.freeze(
  new Set([
    // Bodies (`texStoreWire.cjs` `texBucket`).
    "head",
    "get",
    "list",
    "desk",
    "card",
    "ledger_read",
    "ledger_oldest",
    "ledger_chats",
    "rounds_get",
    "frozen_get",
    "warm_get",
    "page_list",
    // The workspace object (`workspaceStore/serve.js`).
    "ws.read",
    "ws.visible",
    "ws.state",
    "ws.rows.get",
    "ws.rows.list",
    "ws.rows.listing",
    "ws.rows.lookup",
    "ws.rows.level",
    "ws.rows.files",
    "ws.rows.indexKeys",
    "ws.rows.manifest",
    "ws.rows.tree",
    "ws.rows.children",
    "ws.rows.digest",
    "ws.rows.names",
    "ws.rows.resolve",
    "ws.rules.get",
    "ws.looks.get",
    "ws.facts",
    "ws.facts.rows",
    "ws.orient.survey",
    "ws.org.live",
    "ws.search",
    "ws.meaning.query",
    "ws.meaning.snippets",
    "ws.collab.read",
    "ws.collab.readMany",
    "ws.members.get",
    "ws.members.names",
    "ws.trash.list",
    "ws.trash.due",
    "ws.activity.latest",
    "ws.share.entry",
    "ws.share.list",
    "ws.share.opening",
    "ws.share.settings",
    // `open` may write the bot's row, the same one however often it is asked (`botStores.js`).
    "ws.botstore.open",
    "ws.botstore.list",
    // Never `ws.botspend.add`: asked twice, it counts twice.
    "ws.botspend.check",
    "ws.sharelinks.list",
    "ws.sharelinks.open",
    "ws.sharelinks.card",
    "ws.sharelinks.named",
    "ws.sharelinks.public",
    "ws.grants.view",
    "ws.grants.list",
    "person.shared.find",
    "ws.invites.find",
    "ws.opens.of",
    "ws.mac.state",
    // What a request's store is opened from (`serve.js`, `bindingRows.js`). It may keep three things, and each is the
    // same kept twice: the workspace's pin, its runner's name, and the first open's bot wakes, which land in one
    // transaction with the marker that stops a second round (`bootstrapDocs.js`). Without it, an open caught by a
    // restart asked the control plane, which answers no rules once the tree copy has stopped (SUPA-93).
    "ws.open",
  ]),
);

/** Whether retries are on for this deployment: on unless `DO_RESTART_RETRIES` is `off`. */
export function restartRetriesOn(env) {
  return env?.DO_RESTART_RETRIES !== "off";
}

/**
 * Whether `error`, thrown by `stub.fetch`, says the object restarted (or its connection dropped) under the call,
 * so a fresh stub may be asked again. Never for an overloaded object.
 */
export function isObjectRestart(error) {
  if (error === null || typeof error !== "object") return false;
  const message = typeof error.message === "string" ? error.message : "";
  if (error.overloaded === true || /overloaded/i.test(message)) return false;
  if (error.retryable === true) return true;
  return /reset because its code was updated|code (?:was|has been) updated|durable object reset|caused object to be reset|network connection lost|cannot resolve durable object due to transient issue/i.test(message);
}

const nonEmpty = (value) => typeof value === "string" && value !== "";

/** Whether the fields of a `ws.*` call carry the etag its write is conditional on. */
function carriesEtag(fields) {
  if (fields === null || typeof fields !== "object") return false;
  if (nonEmpty(fields.expectedEtag)) return true;
  if (Array.isArray(fields.moves) && fields.moves.length > 0) return fields.moves.every((move) => nonEmpty(move?.expectedEtag));
  return false;
}

/** The wait before ask `attempt + 1`: half the step fixed, half random (`random` in [0, 1)). */
export function retryDelay(attempt, random = Math.random) {
  const step = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (attempt - 1));
  return Math.round(step / 2 + (step / 2) * random());
}

/**
 * How `request` may be asked again: `{op, kind, bytes}` with its body read once so each ask sends the same bytes,
 * or null when it is sent once (not an object call, or a write with no etag).
 */
export async function retryPlan(request) {
  if (typeof Request === "undefined" || !(request instanceof Request)) return null;
  let call;
  try {
    call = unpack(request.headers.get(CALL));
  } catch {
    return null;
  }
  const op = typeof call?.op === "string" ? call.op : null;
  if (op === null) return null;
  if (READ_OPS.has(op)) return { op, kind: "read", bytes: await bodyOf(request) };
  if (op === "put") return nonEmpty(call.options?.onlyIf?.etagMatches) ? { op, kind: "etag_write", bytes: await bodyOf(request) } : null;
  if (!op.startsWith("ws.")) return null;
  const bytes = await bodyOf(request.clone());
  let fields = null;
  try {
    fields = JSON.parse(new TextDecoder().decode(bytes) || "{}");
  } catch {
    return null;
  }
  return carriesEtag(fields) ? { op, kind: "etag_write", bytes } : null;
}

async function bodyOf(request) {
  if (request.body === null) return null;
  return new Uint8Array(await request.arrayBuffer());
}

const rebuilt = (request, bytes) =>
  new Request(request.url, { method: request.method, headers: request.headers, ...(bytes === null || request.method === "GET" || request.method === "HEAD" ? {} : { body: bytes }) });

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A stub-shaped `{fetch}` over the object `makeStub()` returns, that asks a read, or a write carrying an etag, once
 * more on a fresh stub when the object restarted under the call (`isObjectRestart`), at most `MAX_ATTEMPTS` asks in
 * all. Every other call goes to the stub as it is. Null when `makeStub()` is (no binding). With the switch off,
 * `makeStub()` itself.
 *
 * `options`: `sleep(ms)`, `random()` and `log(line)`, for tests.
 */
export function restartSafeStub(makeStub, env, options = {}) {
  const first = makeStub();
  if (first === null || !restartRetriesOn(env)) return first;
  const sleep = options.sleep ?? pause;
  const random = options.random ?? Math.random;
  const log = options.log ?? ((line) => console.log(JSON.stringify(line)));
  let stub = first;
  return {
    async fetch(request, init) {
      if (init !== undefined) return await stub.fetch(request, init);
      const plan = await retryPlan(request);
      if (plan === null) return await stub.fetch(request);
      for (let attempt = 1; ; attempt += 1) {
        try {
          return await stub.fetch(rebuilt(request, plan.bytes));
        } catch (error) {
          if (attempt >= MAX_ATTEMPTS || !isObjectRestart(error)) throw error;
          // One line per retry: the op and its kind, never a path, a name or the error's own words.
          log({ event: "object_restart_retry", op: plan.op, kind: plan.kind, attempt });
          await sleep(retryDelay(attempt, random));
          // A stub whose call threw may stay broken; Cloudflare's advice is a new one.
          stub = makeStub() ?? stub;
        }
      }
    },
  };
}
