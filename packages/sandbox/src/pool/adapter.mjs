import { callbackKey } from "./presence-auth.mjs";
import { GATEWAY_BINDINGS } from "./registry.mjs";

// This adapter runs on the branch. It grants no access. Only the service
// binding's platform-supplied props identify the caller to the trusted host.
export function scopedEnv(env) {
  if (!env.PREVIEW_POOL) throw new Error("Missing preview pool binding");
  const scoped = Object.create(Object.getPrototypeOf(env), Object.getOwnPropertyDescriptors(env));
  for (const binding of GATEWAY_BINDINGS) {
    scoped[binding] = {
      idFromName(name) {
        if (typeof name !== "string" || !name.length) throw new TypeError("Expected a named preview object");
        return name;
      },
      get(name) {
        return {
          fetch(input, init) {
            const request = input instanceof Request && !init ? input : new Request(input, init);
            if (binding === "PRESENCE_ROOM") {
              if (!env.PREVIEW_PRESENCE || typeof name !== "string" || !name) throw new Error("Missing preview presence binding or room");
              const forwarded = new Request(request);
              forwarded.headers.set("x-preview-room", encodeURIComponent(name));
              return callbackKey(env.GATEWAY_SECRET).then(key => {
                forwarded.headers.set("x-preview-callback-key", key);
                return env.PREVIEW_PRESENCE.fetch(forwarded);
              });
            }
            return env.PREVIEW_POOL.forward(binding, name, request);
          },
        };
      },
    };
  }
  return scoped;
}

/** The env a pooled preview's code runs on; any other preview's env as it is. */
export function pooledEnv(env) {
  return env.PREVIEW_POOL ? scopedEnv(env) : env;
}

export function wrap(worker, adapt = pooledEnv) {
  return Object.fromEntries(Object.entries(worker).map(([key, fn]) =>
    [key, (event, env, ctx) => fn.call(worker, event, adapt(env), ctx)]));
}
