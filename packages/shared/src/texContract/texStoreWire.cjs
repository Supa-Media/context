/**
 * The client half of the Tex store wire: how a caller talks to a Tex store Durable Object (`apps/mcp/src/texStore.js`,
 * or a person's workspace object, `apps/mcp/src/workspaceStore/texHost.js`). One `fetch` per call, the call in a header
 * and a body's bytes as the body, so a note is never base64'd or JSON-escaped on the way.
 *
 * The objects and their answering side (`serveTexStore`) are Context's (`apps/mcp/src/texStore/wire.js`, which
 * re-exports this file). Tex's code keeps one client of them. Pure, with no
 * imports: the stub maker and the store over a bucket take the two gateway pieces they need (`objectByName`, `R2Store`)
 * as arguments.
 */

const CALL = "x-tex-call";
const META = "x-tex-meta";
const ORIGIN = "https://tex-store.internal";
/** The header naming the owner (`person:<workspaceId>`, `chat:<chatId>`, `bot:<workspaceId>:<botId>`) on every call to a placed store. */
const OWNER_HEADER = "x-tex-owner";
/** The prefix of every placed store's name. */
const PLACED_PREFIX = "enam:";
/** A Tex store's owner, as a call names it. */
const OWNER_PATTERN = /^(?:(?:person|chat):[A-Za-z0-9_-]{1,64}|bot:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64})$/;
const PERSON = /^person:([A-Za-z0-9_-]{1,64})$/;
const BOT = /^bot:([A-Za-z0-9_-]{1,64}):([A-Za-z0-9_-]{1,64})$/;

/** A store write the object refuses: too large, or a key it would not keep. */
class TexObjectRefused extends Error {
  constructor(message) {
    super(message);
    this.name = "TexObjectRefused";
  }
}

/** The name the owner's store lives under. */
function placedName(owner) {
  if (typeof owner !== "string" || !OWNER_PATTERN.test(owner)) throw new TypeError("not a Tex store's owner");
  return `${PLACED_PREFIX}${owner}`;
}

/** The workspace a person owner names (`person:<workspaceId>`), or null. */
function personWorkspaceOf(owner) {
  const match = typeof owner === "string" ? PERSON.exec(owner) : null;
  return match ? match[1] : null;
}

/**
 * The workspace and the bot a bot's owner names (`bot:<workspaceId>:<botId>`), or null. The id is one that stays when
 * the bot is renamed or its folder moves, never its name: a name freed by one bot must not open its history to the next.
 */
function botOf(owner) {
  const match = typeof owner === "string" ? BOT.exec(owner) : null;
  return match ? { workspaceId: match[1], botId: match[2] } : null;
}

/** The workspace object's name for a person's Tex: their personal workspace's own object. */
function mergedName(owner) {
  const workspaceId = personWorkspaceOf(owner);
  if (workspaceId === null) throw new TypeError("only a person's Tex merges into a workspace object");
  return `workspace:${workspaceId}`;
}

/** The one name per owner. Exported so a test can pin that two owners never share one. */
function ownerName(owner) {
  const named = ["person", "chat", "bot"].filter((kind) => owner?.[kind] !== undefined);
  const id = named.length === 1 ? owner[named[0]] : null;
  // A bot's id is two parts, so its shape is checked here: a malformed one could name another bot's store.
  if (typeof id === "string" && id !== "" && (named[0] !== "bot" || botOf(`bot:${id}`) !== null)) return `${named[0]}:${id}`;
  throw new TypeError("a Tex store belongs to one person, one group chat or one bot");
}

/**
 * The Durable Object a person's (`person`: their workspace id) or a group
 * chat's (`chat`: its id) Tex notes live in, with every call naming its owner.
 *
 * A person's is their personal workspace's own object (`workspace:<id>`,
 * `workspaceStore/texHost.js`; decided by the owner, 2026-11-02: one object
 * for the workspace and its Tex), whose first Tex call copies in the store
 * they had before (`texStore/merge.js`). A group chat's is its own Tex store, placed in
 * eastern North America (`placedName`), whose first call copies in the store
 * under the old name (`texStore/move.js`). A deployment without workspace objects keeps
 * a person's in a Tex store too. A bot's (`bot`: `<workspaceId>:<botId>`) is an object of its own in `BOT_STORE`, never
 * the shared workspace's object and never a Tex store. `null` without the binding. `objectByName` is the gateway's
 * one placer of objects (`apps/mcp/src/objectPlace.js`).
 */
function texStoreStubWith(objectByName, env, owner) {
  const name = ownerName(owner);
  const workspaces = env?.WORKSPACE_STORE;
  const person = typeof owner?.person === "string" && workspaces && typeof workspaces.idFromName === "function";
  const namespace = person ? workspaces : botOf(name) !== null ? env?.BOT_STORE : env?.TEX_STORE;
  if (!namespace || typeof namespace.idFromName !== "function") return null;
  const stub = objectByName(namespace, person ? mergedName(name) : placedName(name));
  return {
    fetch(request) {
      request.headers.set(OWNER_HEADER, name);
      return stub.fetch(request);
    },
  };
}

const pack = (value) => encodeURIComponent(JSON.stringify(value ?? null));
const unpack = (value) => (value ? JSON.parse(decodeURIComponent(value)) : null);

/** A stored object as R2 hands one back: `uploaded` a Date, a quoted `httpEtag`, and the body readers when it has one. */
function r2Shaped(meta, bytes) {
  if (meta === null) return null;
  const object = { ...meta, uploaded: new Date(meta.uploaded), httpEtag: `"${meta.etag}"`, version: meta.etag };
  if (bytes === undefined) return object;
  let used = false;
  const take = () => {
    if (used) throw new TypeError("body already read");
    used = true;
    return bytes;
  };
  // Defined, not assigned: assigning would read the `body` getter and spend the body.
  Object.defineProperties(object, {
    body: { enumerable: true, get: () => new Response(take()).body },
    bodyUsed: { enumerable: true, get: () => used },
  });
  return Object.assign(object, {
    async arrayBuffer() {
      const view = take();
      return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
    },
    async text() {
      return new TextDecoder().decode(take());
    },
    async json() {
      return JSON.parse(new TextDecoder().decode(take()));
    },
    async blob() {
      return new Blob([take()]);
    },
  });
}

async function wholeBytes(value) {
  if (value === null || value === undefined) return new Uint8Array(0);
  if (typeof value === "string") return new TextEncoder().encode(value);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  // A stream or a Blob: read once, whole, as the object keeps it.
  return new Uint8Array(await new Response(value).arrayBuffer());
}

/**
 * An R2-bucket-shaped client over a Tex store Durable Object's stub.
 *
 * @param {{fetch: (request: Request) => Promise<Response>}} stub
 */
function texBucket(stub) {
  const call = (op, fields, body) => callTexStore(stub, op, fields, body);
  return {
    async head(key) {
      return r2Shaped(unpack((await call("head", { key })).headers.get(META)), undefined);
    },
    async get(key, options = {}) {
      const response = await call("get", { key, options: { onlyIf: options.onlyIf, range: options.range } });
      const answer = unpack(response.headers.get(META));
      if (answer === null) return null;
      const { hasBody, ...meta } = answer;
      // A failed `onlyIf` answers metadata alone, as R2 does.
      if (hasBody !== true) return r2Shaped(meta, undefined);
      return r2Shaped(meta, new Uint8Array(await response.arrayBuffer()));
    },
    async put(key, value, options = {}) {
      const bytes = await wholeBytes(value);
      const fields = { key, options: { onlyIf: options.onlyIf, httpMetadata: options.httpMetadata, customMetadata: options.customMetadata, ...(typeof options.saver === "string" && options.saver !== "" ? { saver: options.saver, ...(options.own === true ? { own: true } : {}) } : {}) } };
      return r2Shaped(unpack((await call("put", fields, bytes)).headers.get(META)), undefined);
    },
    async delete(keys) {
      await call("delete", { keys });
    },
    async list(options = {}) {
      const page = await (await call("list", { options })).json();
      return { ...page, objects: page.objects.map((meta) => r2Shaped(meta, undefined)) };
    },
    /** A person's texted turn's reads, in one call (`desk.js`): `{history, notes, ledger}`. */
    async desk() {
      return await (await call("desk")).json();
    },
    /** Add entries to a chat's ledger (`ledger.js`): `{added, seq, kinds}`. */
    async ledgerAppend(chat, entries) {
      return await (await call("ledger_append", { chat }, new TextEncoder().encode(JSON.stringify(entries)))).json();
    },
    /** Entries put before everything a chat's ledger holds (`ledger.js` `prepend`): `{added, kinds}`. */
    async ledgerPrepend(chat, entries) {
      return await (await call("ledger_prepend", { chat }, new TextEncoder().encode(JSON.stringify(entries)))).json();
    },
    /** A chat's oldest ledger entry, `{id, at}`, or null. */
    async ledgerOldest(chat) {
      return (await (await call("ledger_oldest", { chat })).json()).oldest;
    },
    /** A chat's ledger as one document, `{manifest, entries, next?|before?}` (`ledger.js` `read`). */
    async ledgerRead(chat, options = {}) {
      return await (await call("ledger_read", { chat, options })).json();
    },
    /** The chats this object keeps a ledger for, each a manifest. */
    async ledgerChats() {
      return (await (await call("ledger_chats")).json()).chats;
    },
    /** A texted turn's rounds for a try after a crash (`rounds.js`): keep the newest, read it back, forget it once answered. */
    async roundsPut(chat, key, data) {
      await call("rounds_put", { chat, key }, new TextEncoder().encode(JSON.stringify(data)));
    },
    async roundsGet(chat, key) {
      return (await (await call("rounds_get", { chat, key })).json()).rounds ?? null;
    },
    async roundsForget(chat, key) {
      await call("rounds_forget", { chat, key });
    },
    /** A chat's step's prompt modules frozen for the day (`frozen.js`): keep them, read them back. */
    async frozenPut(chat, step, data) {
      await call("frozen_put", { chat, step }, new TextEncoder().encode(JSON.stringify(data)));
    },
    /** A chat's last cached prompt prefix (`warm.js`): keep it, read it back, mark it sent again. */
    async warmPut(chat, data) {
      await call("warm_put", { chat }, new TextEncoder().encode(JSON.stringify(data)));
    },
    async warmGet(chat) {
      return (await (await call("warm_get", { chat })).json()).warm ?? null;
    },
    async warmUsed(chat) {
      await call("warm_used", { chat });
    },
    async frozenGet(chat, step) {
      return (await (await call("frozen_get", { chat, step })).json()).frozen ?? null;
    },
    /** Everything in this Durable Object removed: an account, a phone link or a group chat ending. */
    async wipe() {
      await call("wipe");
    },
  };
}

/** One call to the object: its answer, or a refusal as `TexObjectRefused`. */
async function callTexStore(stub, op, fields = {}, body = undefined) {
  const response = await stub.fetch(
    new Request(`${ORIGIN}/${op}`, { method: "POST", headers: { [CALL]: pack({ op, ...fields }) }, body }),
  );
  if (response.status === 422) {
    const { message } = await response.json();
    throw new TexObjectRefused(message);
  }
  if (!response.ok) throw new Error(`Tex store ${op} failed (${response.status})`);
  return response;
}

/**
 * The client for a Tex store's routine alarms, over the same stub:
 * `schedule({id, at, payload})` sets one (replacing the id's), `cancel(id)`
 * removes one. Each re-arms the object's alarm (`texStore.js`).
 */
function texTimers(stub) {
  return {
    async schedule(alarm) {
      await callTexStore(stub, "schedule", {}, new TextEncoder().encode(JSON.stringify(alarm ?? null)));
    },
    async cancel(id) {
      await callTexStore(stub, "cancel", { id });
    },
  };
}

/** A Tex object's store over its bucket-shaped client: notes as R2 (`R2Store`, `apps/mcp/src/store/r2.js`), and the desk and the chat ledgers beside them. */
function texBucketStoreWith(R2Store, bucket) {
  return Object.assign(new R2Store(bucket), {
    desk: () => bucket.desk(),
    ledger: { append: (chat, entries) => bucket.ledgerAppend(chat, entries), read: (chat, options) => bucket.ledgerRead(chat, options), chats: () => bucket.ledgerChats(), prepend: (chat, entries) => bucket.ledgerPrepend(chat, entries), oldest: (chat) => bucket.ledgerOldest(chat), keepRounds: (chat, key, data) => bucket.roundsPut(chat, key, data), roundsOf: (chat, key) => bucket.roundsGet(chat, key), forgetRounds: (chat, key) => bucket.roundsForget(chat, key), keepFrozen: (chat, step, data) => bucket.frozenPut(chat, step, data), frozenOf: (chat, step) => bucket.frozenGet(chat, step), keepWarm: (chat, data) => bucket.warmPut(chat, data), warmOf: (chat) => bucket.warmGet(chat), warmUsed: (chat) => bucket.warmUsed(chat) },
  });
}

/**
 * The store over an owner's object: `owner` is `person:<workspaceId>`, `chat:<chatId>` or `bot:<workspaceId>:<botId>`, as a Tex key names it
 * (`store/texRouting.js`, which has already checked it is this workspace's). `null` without the binding.
 */
function gatewayTexStoreWith(objectByName, R2Store, env) {
  return (owner) => {
    const cut = owner.indexOf(":");
    const stub = texStoreStubWith(objectByName, env, { [owner.slice(0, cut)]: owner.slice(cut + 1) });
    if (stub === null) return null;
    // The store, and the desk beside it: one call for what a texted turn reads first (`desk.js`).
    return texBucketStoreWith(R2Store, texBucket(stub));
  };
}

/** Tell a chat's Tex object that sections of its page changed. Never throws. */
async function pokeTexPageWith(objectByName, env, owner, sections) {
  try {
    const stub = texStoreStubWith(objectByName, env, owner);
    if (stub === null) return false;
    await callTexStore(stub, "page_poke", { sections });
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  CALL,
  META,
  ORIGIN,
  OWNER_HEADER,
  PLACED_PREFIX,
  OWNER_PATTERN,
  TexObjectRefused,
  placedName,
  personWorkspaceOf,
  botOf,
  mergedName,
  ownerName,
  texStoreStubWith,
  pack,
  unpack,
  r2Shaped,
  texBucket,
  callTexStore,
  texTimers,
  texBucketStoreWith,
  gatewayTexStoreWith,
  pokeTexPageWith,
};
