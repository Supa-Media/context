/**
 * What else one gateway isolate is running when a call starts (`projects/context-mcp-memory`, 2026-12-05).
 *
 * Cloudflare kills every request in an isolate that passes 128 MB, and a killed request writes no end line, so the
 * only record of a kill is the start lines. Workers expose no heap figure, so each `mcp_call_start` names its isolate
 * (a random id made when the module loads), how many calls that isolate has started, which calls are still running
 * there and for how long, and how much after-response work (`waitUntil`) is still pending. Read together, the start
 * lines of one isolate show what was in it when it died.
 *
 * Call names only (method, tool and a listed action), never anything a caller wrote.
 */

const isolate = Math.random().toString(36).slice(2, 10);
const loadedAt = Date.now();
let started = 0;
let behind = 0;
const running = new Map();
const STALE_MS = 10 * 60 * 1000;

/**
 * A name `others` may carry: one a call the gateway serves can have — a method, or `tools/call:<tool>[:<action>]`,
 * all lowercase (`callOf`, `mcpEntryPoint.js`).
 *
 * `callOf` builds the name out of the caller's own `method` and tool name, taking out the characters it does not
 * want and cutting the rest to 48; neither is checked against anything served, so that much of a name is the
 * caller's to choose. On the caller's own start line it is their business, named beside their own workspace id.
 * Listed here it is read as *another* workspace's call, in the one record of what an isolate held when the memory
 * limit killed it, so anything else is listed as `other` rather than planted in that record under a made-up name.
 */
const LISTABLE = /^(?:[a-z][a-z0-9]*(?:\/[a-z][a-z0-9]*)?|tools\/call:[a-z][a-z0-9_]*(?::[a-z][a-z0-9_]*)?)$/;
const listable = (call) => (typeof call === "string" && LISTABLE.test(call) ? call : "other");

/** Marks a call started; returns the fields its start line carries and `leave`, which marks it ended. */
export function enterCall(call, now = Date.now()) {
  started += 1;
  const id = started;
  // A call that threw never reached `leave`; one older than this is forgotten rather than listed for ever.
  for (const [key, entry] of running) if (now - entry.at > STALE_MS) running.delete(key);
  const others = [...running.values()].map((entry) => `${entry.call}:${Math.round((now - entry.at) / 1000)}s`);
  running.set(id, { call: listable(call), at: now });
  return {
    fields: { isolate, seq: id, isolate_age_s: Math.round((now - loadedAt) / 1000), running: others.length, others: others.slice(0, 12), behind },
    leave: () => running.delete(id),
  };
}

/** `ctx` whose `waitUntil` work is counted as pending until it settles, so a start line shows the work left behind. */
export function countBehind(ctx) {
  if (!ctx || typeof ctx.waitUntil !== "function") return ctx;
  return new Proxy(ctx, {
    get(target, key) {
      if (key !== "waitUntil") {
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return (promise) => {
        behind += 1;
        const settled = Promise.resolve(promise).finally(() => {
          behind -= 1;
        });
        return target.waitUntil(settled);
      };
    },
  });
}
