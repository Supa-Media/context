import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";
import { WS } from "./botOnMachineWorld.mjs";

export async function appStore(cardText) {
  const base = createMemoryStore();
  await base.put("bots/nora/ledger/about.md", cardText);
  const store = withPrivacyAuthority(withServedTree(base), { rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }], notes: [] }, setAccess: async () => ({ ok: true, version: 2 }) });
  store.actor = { workspaceId: WS, workspaceKind: "shared", role: "owner", name: "@nora", userId: "user_nora" };
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas" }, roots: ["areas"] } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;
  return store;
}
