// Per-invocation limits on the gateway operations used by bundled apps. Count
// attempted requests (including retries), not rows: the workspace object
// separately admits and charges the actual SQL. Trusted host adapters retain
// their original authority, object routing and conditional-write semantics.
const bounded = Symbol("app operations");
const reads = ["get", "head", "exists", "existsMetadata", "list", "noteIdAt", "noteAt", "readInObject",
  "prime", "objectFacts", "treeFacts", "treeListing"];
const writes = ["put", "delete", "copy", "replaceInObject"];
const ordinary = Object.freeze({ reads: 64, writes: 8 });
// The maintenance pass also imposes tighter limits on notes, bytes and elapsed time.
const maintenance = Object.freeze({ reads: 512, writes: 128 });
/** For what may only look: a second view of a bounded store that refuses every write and still charges its meter. */
export const readOnly = Object.freeze({ reads: ordinary.reads, writes: 0 });

export function actionStore(store, tool) {
  if (tool.permission !== "notes.write") return boundedStore(store, readOnly);
  return boundedStore(store, tool.tier === "private" && tool.family === "manage" ? maintenance : ordinary);
}

/** What a bounded store has used so far, `{reads, writes}`: the requests asked for, retries included. */
export const spentOf = (store) => store[bounded]();
export const isBounded = (store) => store[bounded] !== undefined;

export function boundedStore(store, limits = ordinary) {
  // Nested calls carry their parent's meter. A read action can only narrow
  // access, so give it a second view refusing mutations even in a write hook.
  if (!store || (store[bounded] && limits !== readOnly)) return store;
  const remaining = { ...limits };
  const meter = () => ({ reads: limits.reads - remaining.reads, writes: limits.writes - remaining.writes });

  function wrap(source) {
    const view = Object.create(source);
    const define = (key, value) => Object.defineProperty(view, key, { value, writable: true, configurable: true });
    define(bounded, meter);
    for (const [keys, kind] of [[reads, "reads"], [writes, "writes"]]) {
      for (const name of keys) {
        if (typeof source[name] !== "function") continue;
        define(name, async (...args) => {
          if (remaining[kind] <= 0) {
            throw Object.assign(new Error("App operation limit reached"), { code: "WRITE_BUDGET_EXCEEDED" });
          }
          remaining[kind]--;
          return source[name](...args);
        });
      }
    }
    // A per-path memoized view can override reads. Wrap that view too, sharing
    // the counters, and give it the original outer layer to avoid double charging.
    for (const name of ["oneWrite", "oneRead"]) {
      if (typeof source[name] !== "function") continue;
      define(name, (outer = view) => {
        const inner = source[name](outer === view ? source : outer);
        return inner === source ? view : wrap(inner);
      });
    }
    return view;
  }
  return wrap(store);
}
