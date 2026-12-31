// The gateway as it is built with every optional app deleted (`scripts/without-app.mjs`), loaded beside the ordinary one
// so a test can move one workspace's stored data between the two. Each module is loaded a second time under a query, with
// the registrations replaced as that script replaces them; reaching an app's file fails the import.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

/** Ends as a script does, or `tsHook.mjs` takes it for a name with no extension. */
const MARK = "?without=apps.js";
const REGISTRATIONS = new URL("../src/apps/bindings/", import.meta.url).href;
const PLAIN = new URL("../src/apps/noApps.js", import.meta.url).href;
/** Holds one gateway for the whole process, so the second one gets its own. A CommonJS file is otherwise loaded once. */
const SEAM = new URL("../../../packages/shared/src/texContract/contextGateway.cjs", import.meta.url).href;
const APPS = [new URL("../src/projects/", import.meta.url).href, new URL("../../../packages/projects/", import.meta.url).href];

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    if (!context.parentURL?.endsWith(MARK) || !found.url.startsWith("file:") || found.url.includes("/node_modules/")) return found;
    if (APPS.some((folder) => found.url.startsWith(folder))) throw new Error(`${context.parentURL} needs ${found.url}`);
    if (found.url.startsWith(REGISTRATIONS)) return { ...found, url: PLAIN + MARK };
    return /\.m?js$/.test(found.url) || found.url === SEAM ? { ...found, url: found.url + MARK } : found;
  },
  load(url, context, next) {
    if (url !== SEAM + MARK) return next(url, context);
    const names = readFileSync(new URL(SEAM), "utf8").match(/module\.exports = (\{[^}]*\});/)[1];
    return { format: "module", shortCircuit: true, source: `const module = { exports: {} };\n${readFileSync(new URL(SEAM), "utf8")}\nexport ${names};\n` };
  },
});

/** `{worker, WorkspaceStore}` of that build. */
export async function gatewayWithoutApps() {
  const [{ default: worker }, { WorkspaceStore }] = await Promise.all([import(`../src/index.js${MARK}`), import(`../src/workspaceStore.js${MARK}`)]);
  return { worker, WorkspaceStore };
}
