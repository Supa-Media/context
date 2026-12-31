// Tell the workspace's object which apps are off and which are on, from settings just read for
// something else (`workspaceStore/appsOff.js`). Behind the answer, never
// failing it, and at most once in ten minutes for the same list from here.
const AGAIN_MS = 10 * 60_000;
const MAX_KEPT = 1_000;
const APP = "context-app-";
const told = new Map();

/** The manifest ids of the apps in `plugins`, `[{id, enabled}]`, as `{off, on}`. */
export function appStates(plugins) {
  const named = (wanted) => plugins.filter(({ id, enabled }) => enabled === wanted && id.startsWith(APP)).map(({ id }) => id.slice(APP.length)).sort();
  return { off: named(false), on: named(true) };
}

/** Read the switches to tell the object, behind an `orient`, where nothing did lately; `read` tells as it reads. */
export function tellOffLater(store, read, now = Date.now()) {
  const last = told.get(store?.actor?.workspaceId);
  if (typeof store?.objectFacts !== "function" || (last && now - last.at < AGAIN_MS)) return;
  behind(store, Promise.resolve().then(() => read(store)).catch(() => {}));
}

export function tellOff(store, plugins, now = Date.now()) {
  const workspace = store?.actor?.workspaceId;
  if (typeof workspace !== "string" || typeof store.objectFacts !== "function") return;
  const states = appStates(plugins);
  const said = JSON.stringify(states);
  const last = told.get(workspace);
  if (last?.said === said && now - last.at < AGAIN_MS) return;
  if (told.size >= MAX_KEPT) told.clear();
  told.set(workspace, { said, at: now });
  behind(store, Promise.resolve().then(() => store.objectFacts({ ask: "appsOff", ...states })).catch(() => told.delete(workspace)));
}

function behind(store, work) {
  try {
    store.defer?.(work);
  } catch {
    // A host that refuses waitUntil still runs the work, unawaited.
  }
}
