// The planning world with the file that turns apps on and off, for the tests of what turning Projects off does.
import { inWorld } from "./planningCloseWorld.mjs";
import { ENABLEMENT_KEY, setPluginEnabled } from "../src/plugins/enablement.js";

import { renderAccess } from "../src/privacy/rowAccess.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";

export const APP = "context-app-projects";

/** The workspace, with Projects chosen on unless `undecided`, its switch file read and written as the console does, and every read of it counted. */
export const inSwitched = (notes, work, { undecided = false } = {}) =>
  inWorld({ notes, undecided }, async (w) => {
    const at = `/bucket-alice/${ENABLEMENT_KEY}`;
    const seen = { reads: 0 };
    let saves = 0;
    w.files.beforeGet = (key) => { if (key === at) seen.reads += 1; };
    const settings = {
      capabilities: { conditionalWrite: true },
      get: async () => {
        const kept = w.files.kept.get(at);
        return kept ? { etag: kept.etag, text: async () => new TextDecoder().decode(kept.body) } : null;
      },
      put: async (_key, text, options) => {
        const want = options?.onlyIf?.etagMatches;
        if (want !== undefined && w.files.kept.get(at)?.etag !== want) return null;
        w.files.kept.set(at, { body: new TextEncoder().encode(text), etag: `"s${saves += 1}"` });
        return { etag: "s" };
      },
    };
    const raw = (text) => settings.put(ENABLEMENT_KEY, text);
    const turn = (on, id = APP) => setPluginEnabled(settings, id, on);
    const read = async (path) => (await w.tool("fetch", { id: path })).text;
    const reads = async (run) => {
      seen.reads = 0;
      await run();
      await w.settled();
      return seen.reads;
    };
    return await work({ ...w, settings, raw, turn, read, reads });
  });

/** The access rows the object judges a move by, as the control plane pushes them: `folders` is each one's `team` or `private`. */
export async function pushAccess(w, folders, version = 2) {
  const rows = Object.entries(folders).map(([path, base]) => ({ token: w.store.sql.exec("SELECT id FROM ws_rows WHERE path = ? AND gone = 0", path).toArray()[0].id, kind: "folder", path, base, grantees: [] }));
  const rendered = (audience) => {
    const { rules, overrides } = renderAccess(withChatSeal(rows.map(({ token, ...row }) => ({ ...row, noteId: token }))), audience);
    return { accessVersion: version, folders: rules.map(({ prefix, vis }) => ({ prefix, visibility: vis })), notes: [...overrides].map(([path, visibility]) => ({ path, visibility })) };
  };
  const response = await serveWorkspaceStore(w.store, new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
    body: JSON.stringify({ workspaceId: "pAlice", rows: [], removed: [], at: 1, rules: { member: rendered("member"), guest: rendered("guest") }, access: { version, rows, pending: [], accounts: false, sealsChats: false, moving: 0 } }),
  }));
  const answer = await response.json();
  if (answer.access?.kept !== true) throw new Error(`The access rows were not kept: ${JSON.stringify(answer)}`);
}
