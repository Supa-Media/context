/**
 * DIAGNOSTIC ONLY (SUPA-233, draft do-not-merge PR): an on-screen log of what
 * moved the address, so a signed-in preview screenshot shows which code dropped
 * `?settings=` on a phone. Never merged.
 */
type Entry = string;
const entries: Entry[] = [];
let box: HTMLElement | null = null;
let started = 0;

function draw(): void {
  if (typeof document === "undefined" || document.body == null) return;
  if (box === null) {
    box = document.createElement("pre");
    box.setAttribute("data-testid", "navlog");
    box.style.cssText =
      "position:fixed;left:0;right:0;bottom:0;max-height:62vh;overflow:hidden;margin:0;padding:4px;z-index:2147483647;" +
      "background:rgba(255,255,230,0.94);color:#000;font:9px/1.25 monospace;white-space:pre-wrap;word-break:break-all;pointer-events:none;";
    document.body.appendChild(box);
  }
  box.textContent = entries.slice(-70).join("\n");
}

export function navLog(label: string, detail?: unknown): void {
  if (typeof window === "undefined") return;
  if (started === 0) started = Date.now();
  const at = String(Date.now() - started).padStart(5, " ");
  let text = "";
  try {
    text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  } catch {
    text = String(detail);
  }
  entries.push(`${at} ${label} ${text}`.slice(0, 330));
  draw();
}

if (typeof window !== "undefined" && typeof history !== "undefined") {
  for (const key of ["pushState", "replaceState"] as const) {
    const original = history[key].bind(history);
    history[key] = ((state: unknown, title: string, url?: string | URL | null) => {
      try {
        const next = new URL(String(url ?? location.href), location.href);
        navLog(`H.${key === "pushState" ? "push" : "repl"}`, next.pathname + next.search);
      } catch {
        // ignore
      }
      return original(state, title, url);
    }) as typeof history.pushState;
  }
  window.addEventListener("popstate", () => navLog("H.pop", location.pathname + location.search));
  navLog("start", location.pathname + location.search);
}

/** The router, with every call it makes written to the log first. */
export function loggedRouter<R extends object>(router: R, tag: string): R {
  const cache = (loggedRouter as unknown as { c?: WeakMap<object, Map<string, object>> });
  cache.c ??= new WeakMap();
  let byTag = cache.c.get(router);
  if (byTag === undefined) {
    byTag = new Map();
    cache.c.set(router, byTag);
  }
  const hit = byTag.get(tag);
  if (hit !== undefined) return hit as R;
  const wrapped = new Proxy(router, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver) as unknown;
      if (typeof value !== "function" || !["replace", "push", "setParams", "navigate", "back", "dismiss"].includes(String(key))) return value;
      return (...args: unknown[]) => {
        navLog(`${tag}.${String(key)}`, args[0]);
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  byTag.set(tag, wrapped);
  return wrapped as R;
}

const lastByLabel = new Map<string, string>();
/** Log `value` under `label` only when it differs from the last one logged there (safe to call in render). */
export function navLogChange(label: string, value: unknown): void {
  let text: string;
  try {
    text = JSON.stringify(value) ?? "undefined";
  } catch {
    text = String(value);
  }
  if (lastByLabel.get(label) === text) return;
  lastByLabel.set(label, text);
  navLog(label, text);
}
