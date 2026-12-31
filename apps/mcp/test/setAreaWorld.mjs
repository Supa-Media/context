/** A made-up workspace for the `manage area` suites (`setArea.test.mjs`, `setAreaCharacter.test.mjs`). */

import { chooseAreas } from "./helpers/areasOn.mjs";
import { toolSetArea } from "../src/tools/notes/setArea.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { noteProperties } from "../src/lists/properties.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

export const RULES = [{ prefix: "areas", vis: "team" }, { prefix: "data", vis: "team" }, { prefix: "bots", vis: "team" }];

export async function world(notes = {}) {
  const base = createMemoryStore();
  await chooseAreas(base);
  for (const [key, text] of Object.entries(notes)) await base.put(key, text);
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "data", visibility: "team" }, { prefix: "bots", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", role: "owner" };
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request);
  store.treeEntries = async () => (await base.list({})).objects;
  const hookCalls = [];
  Object.defineProperty(store, "botHookUrl", { value: "https://mcp.example.com/api/bot-hook", configurable: true });
  store.botHooks = async (request) => {
    hookCalls.push(request);
    if (request.action === "set") return { host: "bot.example.com", headerEnds: request.header ? "1234" : null, keyMade: !request.signingKey };
    if (request.action === "test") return { ok: true, status: 200 };
    if (request.action === "ticket") return { ticket: "tkt_abcdefghijklmnop0123", minutes: 10 };
    return { error: "unknown" };
  };
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  const props = async (key) => noteProperties((await text(key)) ?? "");
  return { store, hookCalls, text, props };
}

export const run = (store, args) => toolSetArea(store, "team", RULES, new PrivacyOverrides(), args);
export const said = (result) => result.content.map((part) => part.text).join("\n");

export const FINANCE = "---\nowner: \"@nora\"\nmetric: Old number\ntarget: 5\n---\n\n# Finance\n\nKeeps spending in check.\n";
