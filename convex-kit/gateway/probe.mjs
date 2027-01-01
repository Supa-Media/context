/**
 * Runs a gateway test as if a workspace's notes could only be in its own object, before the old ways are deleted:
 *   NODE_OPTIONS="--import $PWD/convex-kit/gateway/probe.mjs"
 * Any other home is refused, in a session's store and in the factory when its caller passes a way to the object.
 */
import { registerHooks } from "node:module";

const REFUSE = {
  "/apps/mcp/src/sessionStore.js": [
    /\n  \/\/ `privacy\.md` decided by the control plane's rules/,
    '\n  if (binding.notesHome !== "object") throw new StorageUnavailable("probe: notes not in their object");',
  ],
  "/apps/mcp/src/store/factory.js": [
    /\n  if \(binding\.notesHome !== "dual" && binding\.notesHome !== "object"\) return null;/,
    '\n  if (binding.notesHome !== "object") throw new StorageUnavailable("probe: notes not in their object");',
  ],
};

registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    const entry = Object.entries(REFUSE).find(([path]) => url.split("?")[0].endsWith(path));
    if (entry === undefined || loaded.source === undefined || loaded.source === null) return loaded;
    const [place, line] = entry[1];
    const source = typeof loaded.source === "string" ? loaded.source : new TextDecoder().decode(loaded.source);
    // Once the old ways are deleted the place is gone, and the code refuses by itself.
    return { ...loaded, source: source.replace(place, (found) => `${line}${found}`) };
  },
});
