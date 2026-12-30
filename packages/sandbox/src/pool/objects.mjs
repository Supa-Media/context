/**
 * ONE DURABLE OBJECT NAMESPACE FOR A PREVIEW GATEWAY'S OWN OBJECT CLASSES (Seyi, 2026-12-24: a preview should not
 * spend a namespace per class).
 *
 * Cloudflare allows an account 500 Durable Object namespaces, one per class per Worker. A namespace holds any number
 * of objects, so the preview's own Worker keeps all its kinds in one: `previewObjectsClass` is a single class whose
 * every object carries its kind in its name (`<Kind>\u001f<name>`) and runs that kind's own class, unchanged, on the
 * object's own storage. The bindings all point at that one class, and `objectsEnv` lays a stand-in over each, so
 * every caller goes on asking for the names it always did.
 *
 * Two layouts, and a preview keeps the one it was made with, since no migration moves an object between namespaces:
 *
 *   - `v2` (`PreviewAllObjects`): all eleven gateway classes. Tex's preview Worker binds the class too, for CreditRest;
 *   - `v1` (`PreviewObjects`): WorkspaceStore, TexStore, DataSync and SearchBench only, made for a day before `v2`.
 *
 * Nothing is shared between previews, or with staging or production: the class is exported by the preview's own
 * Worker, so its namespace, environment, secrets, alarms and code are that Worker's, exactly as each class's own
 * namespace was, and deleting the Worker deletes it. What changes is only that its kinds live side by side in one
 * namespace, and there the kind in the name keeps them apart:
 *
 *   - a kind is letters and digits and a name is split at its first separator, so no name of one kind, whatever a
 *     caller puts in it, reads as another kind's;
 *   - a stand-in makes ids by name only. By id text (`idFromString`) or with no name (`newUniqueId`) the runtime
 *     leaves `state.id.name` undefined and the object could not tell its kind, so neither is offered: both throw;
 *   - a kind's own class is told its own name, with no kind in front (`ownState`), so one that checks a caller by its name
 *     (a bot's store, a person's Tex) does here what it does in production;
 *   - one name is its kind on its own (`WHOLE_NAMES`): the credit rest's one object, which Tex's Worker reaches by the
 *     name it always used, with no stand-in there. It holds no separator, so no other kind can be asked for it;
 *   - the runtime also leaves it undefined past 1,024 bytes, so a longer name is refused where it is made;
 *   - an object reached past the stand-ins with no kind in its name runs nothing, writes nothing, and is dropped
 *     from memory at once, so it cannot go on refusing a caller that does name it.
 *
 * The same mechanism as the texting assistant's (Supa-Media/tex, `previewObjects.js`), with the hibernating socket
 * handlers passed through: workerd hands the name to an object woken by an alarm or by a hibernated socket
 * (`scripts/preview-objects-workerd.mjs` holds each line above in workerd itself, on the real gateway bundle).
 *
 * This file imports nothing, so it loads the same in Node, in workerd and in a bundle. Production and staging never
 * load it: only the preview entry (`index.js`) does, and only a config the trusted deploy rewrote
 * (`config.mjs` `sharedObjectsConfig`) sets `PREVIEW_OBJECTS` and binds the class.
 */

/** ASCII unit separator: in no kind, so everything before the first one is the kind. */
const SEPARATOR = "\u001f";
const KIND = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
/** Past this many bytes Cloudflare does not hand a name to the object (`state.id.name` is undefined). */
export const MAX_NAME_BYTES = 1024;
/** The class every shared binding names, and the variable the trusted deploy sets beside it. */
export const OBJECTS_MARKER = "PREVIEW_OBJECTS";
const V1_KINDS = Object.freeze({
  WORKSPACE_STORE: "WorkspaceStore",
  TEX_STORE: "TexStore",
  DATA_SYNC: "DataSync",
  SEARCH_BENCH: "SearchBench",
});
/** Each layout by the marker's value: its class, and each gateway binding that reaches it with the kind its objects are. */
export const OBJECTS_VERSIONS = Object.freeze({
  v1: Object.freeze({ className: "PreviewObjects", kinds: V1_KINDS }),
  v2: Object.freeze({
    className: "PreviewAllObjects",
    kinds: Object.freeze({
      ...V1_KINDS,
      PRESENCE_ROOM: "PresenceRoom",
      LIVE_TICKET: "LiveTicket",
      SEARCH_QUALITY_KEY: "SearchQualityKey",
      CREDIT_REST: "CreditRest",
      GMAIL_PUSH_MAILBOX: "GmailPushMailbox",
      SEARCH_TEST_SET: "SearchTestSet",
      BOT_STORE: "BotStore",
      SEARCH_STORE: "SearchStore",
      USAGE_BATCH: "UsageBatch",
    }),
  }),
});
/** Names that are an object's whole name, each to its kind: `CREDIT_REST_OBJECT` (`models/creditRest.cjs`). */
export const WHOLE_NAMES = Object.freeze({ "ai-gateway-credit-rest:v1": "CreditRest" });

const INNER = Symbol("preview.objects.inner");
const encoder = new TextEncoder();

/** The name the one namespace knows `kind`'s object `name` by. */
export function sharedName(kind, name) {
  if (typeof kind !== "string" || !KIND.test(kind)) throw new TypeError("a shared preview object's kind is letters and digits");
  if (typeof name !== "string" || name === "") throw new TypeError("a shared preview object is reached by name");
  if (Object.hasOwn(WHOLE_NAMES, name) && WHOLE_NAMES[name] === kind) return name;
  const full = `${kind}${SEPARATOR}${name}`;
  if (encoder.encode(full).length > MAX_NAME_BYTES) throw new RangeError(`a shared preview object's name is at most ${MAX_NAME_BYTES} bytes with its kind`);
  return full;
}

/** `{ kind, name }` from a name `sharedName` made, or null for anything else. */
export function parseSharedName(full) {
  if (typeof full !== "string") return null;
  if (Object.hasOwn(WHOLE_NAMES, full)) return { kind: WHOLE_NAMES[full], name: full };
  const at = full.indexOf(SEPARATOR);
  if (at <= 0) return null;
  const kind = full.slice(0, at);
  const name = full.slice(at + 1);
  return KIND.test(kind) && name !== "" ? { kind, name } : null;
}

/** Each real namespace's stand-ins, by kind, so one namespace laid over twice hands back the same object. */
const standIns = new WeakMap();
const isStandIn = new WeakSet();

function kindNamespace(real, kind) {
  let byKind = standIns.get(real);
  if (byKind === undefined) standIns.set(real, (byKind = new Map()));
  const known = byKind.get(kind);
  if (known !== undefined) return known;

  /** This stand-in's ids, each to the namespace's own: an id made anywhere else is not in it. */
  const ids = new WeakMap();
  const byName = () => new TypeError("a shared preview object is reached by name");
  // Not frozen: the gateway lays a Proxy over a namespace to time its calls, which a frozen target would refuse.
  const standIn = {
    idFromName(name) {
      const id = real.idFromName(sharedName(kind, name));
      const own = { name, toString: () => id.toString(), equals: (other) => ids.has(other) && id.equals(ids.get(other)) };
      ids.set(own, id);
      return own;
    },
    get(id, options) {
      const own = id !== null && typeof id === "object" ? ids.get(id) : undefined;
      if (own === undefined) throw new TypeError("a shared preview object's id comes from its own binding's idFromName");
      return real.get(own, options);
    },
    getByName(name, options) {
      return real.get(real.idFromName(sharedName(kind, name)), options);
    },
    idFromString() {
      throw byName();
    },
    newUniqueId() {
      throw byName();
    },
    jurisdiction() {
      throw new TypeError("a shared preview object has no jurisdiction");
    },
  };
  isStandIn.add(standIn);
  byKind.set(kind, standIn);
  return standIn;
}

/** Each env's laid-over copy, so one env asked twice is one object (callers cache by it). */
const laidOver = new WeakMap();

/**
 * `env` with each shared binding reaching only its own kind's objects, when the trusted deploy bound them to the one
 * class (`PREVIEW_OBJECTS`). Only those names change, in a copy; any other env is returned as it is.
 */
export function objectsEnv(env, bindings) {
  if (env === null || typeof env !== "object") return env;
  const version = env[OBJECTS_MARKER];
  if (typeof version !== "string" || !Object.hasOwn(OBJECTS_VERSIONS, version)) return env;
  const known = laidOver.get(env);
  if (known !== undefined) return known;
  let copy = null;
  for (const [binding, kind] of Object.entries(bindings ?? OBJECTS_VERSIONS[version].kinds)) {
    const real = env[binding];
    if (real === null || typeof real !== "object" || isStandIn.has(real)) continue;
    copy ??= Object.create(Object.getPrototypeOf(env), Object.getOwnPropertyDescriptors(env));
    Object.defineProperty(copy, binding, { value: kindNamespace(real, kind), enumerable: true, configurable: true, writable: true });
  }
  const out = copy ?? env;
  laidOver.set(env, out);
  if (copy !== null) laidOver.set(copy, copy);
  return out;
}

/**
 * `state` as the kind's own class would have been handed it: `id.name` is the object's own name, with no kind in front.
 * A class may ask its name whether a caller is really its own (`botStore.js`, `workspaceStore/texHost.js`), and with the
 * kind left on it refused everyone. Everything else is the runtime's own, called on the real state, which refuses any other.
 */
export function ownState(state, name) {
  const real = state.id;
  if (real.name === name) return state;
  const id = { name, toString: () => real.toString(), equals: (other) => other === id || real.equals(other) };
  const bound = new Map();
  return new Proxy(state, {
    get(target, key) {
      if (key === "id") return id;
      const value = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      if (!bound.has(key)) bound.set(key, value.bind(target));
      return bound.get(key);
    },
    set: (target, key, value) => Reflect.set(target, key, value, target),
  });
}

/**
 * The one class. `classes` is `{ Kind: Class }`, each class as it would have been exported on its own; `adapt` is
 * what the entry lays over the env every object runs on (`objectsEnv`, and the pool adapter on a pooled preview).
 * Every kind is reached by `fetch`, its own alarm and its own hibernating sockets; a kind with any other public
 * method would be asking for RPC, which this class does not pass on, so it is refused where the class is made.
 */
export function previewObjectsClass(classes, adapt = (env) => objectsEnv(env)) {
  const kinds = new Map();
  for (const [kind, Class] of Object.entries(classes)) {
    if (!KIND.test(kind)) throw new TypeError("a shared preview object's kind is letters and digits");
    if (typeof Class !== "function") throw new TypeError(`the shared kind ${kind} is not a class`);
    kinds.set(kind, Class);
  }

  return class PreviewObjects {
    constructor(state, env) {
      this.state = state;
      const parsed = parseSharedName(state?.id?.name);
      const Class = parsed === null ? undefined : kinds.get(parsed.kind);
      this[INNER] = Class === undefined ? null : new Class(ownState(state, parsed.name), adapt(env));
    }

    /** The kind's own object, or null where the name carries none: for tests. */
    static innerOf(object) {
      return object[INNER];
    }

    /**
     * An object woken with no kind in its name (past the stand-ins: a bare name, or an id as text, which carries no
     * name) runs nothing. It also must not stay in memory: woken by its id as text, it would go on refusing a later
     * caller that does name it. `abort` ends this instance, so the next call makes the object again, by the name
     * that call brings. In the runtime it does not return; where there is none (a test's state), null.
     */
    noKind() {
      if (typeof this.state?.abort === "function") this.state.abort("a shared preview object was reached with no kind in its name");
      return null;
    }

    async fetch(request) {
      const inner = this[INNER];
      if (inner === null) return this.noKind() ?? new Response(null, { status: 404 });
      if (typeof inner.fetch !== "function") return new Response(null, { status: 404 });
      return inner.fetch(request);
    }

    async alarm(...info) {
      const inner = this[INNER];
      // Thrown, so the runtime logs and retries it: an alarm nothing answers must not pass for one that ran.
      if (inner === null) throw this.noKind() ?? new Error("a shared preview object with no kind was woken by an alarm");
      if (typeof inner.alarm === "function") return inner.alarm(...info);
    }

    async webSocketMessage(ws, ...rest) {
      return this.socket("webSocketMessage", ws, rest);
    }

    async webSocketClose(ws, ...rest) {
      return this.socket("webSocketClose", ws, rest);
    }

    async webSocketError(ws, ...rest) {
      return this.socket("webSocketError", ws, rest);
    }

    /** A socket only a kind's own object accepted: with no kind there is none to answer, so it is closed. */
    async socket(handler, ws, rest) {
      const inner = this[INNER];
      if (inner === null) {
        try {
          ws?.close?.(1011, "no kind");
        } catch {
          // Already closing.
        }
        this.noKind();
        return;
      }
      if (typeof inner[handler] === "function") return inner[handler](ws, ...rest);
    }
  };
}

/** The names a built Worker bundle exports (esbuild's closing `export { a, b as c };`), read as text only. */
export function bundleExports(text) {
  const names = new Set();
  if (typeof text !== "string") return names;
  for (const [, list] of text.matchAll(/^export\s*\{([^}]*)\};?\s*$/gm)) {
    for (const entry of list.split(",")) {
      const [, local, alias] = /^\s*([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(entry) ?? [];
      if (local) names.add(alias ?? local);
    }
  }
  return names;
}
