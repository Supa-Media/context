/**
 * Where an old share link's workspace object is (`shareTokens.js` `shareIndexName`): one small object per link Convex
 * minted, `share:<sha256>`, holding the workspace id and nothing else. Written by the workspace object itself whenever
 * it takes the copied share row, so a copied link can never be missing from the index. Set once.
 */

import { objectByName } from "../objectPlace.js";
import { callTexStore } from "../texStore/wire.js";
import { SHARE_INDEX_OPS, shareIndexName } from "./shareTokens.js";

/** `set(workspaceId)`, `get()` → the id or null. `null` without the binding. */
export function shareIndexClient(env, tokenHash) {
  const namespace = env?.WORKSPACE_STORE;
  if (!namespace || typeof namespace.idFromName !== "function") return null;
  const stub = objectByName(namespace, shareIndexName(tokenHash));
  const ask = async (op, fields = {}) => await (await callTexStore(stub, op, {}, new TextEncoder().encode(JSON.stringify({ ...fields, tokenHash })))).json();
  return {
    set: async (workspaceId) => (await ask(SHARE_INDEX_OPS.SET, { workspaceId })).workspaceId,
    get: async () => (await ask(SHARE_INDEX_OPS.GET)).workspaceId ?? null,
  };
}
