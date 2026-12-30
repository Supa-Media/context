/**
 * The gateway's client for one workspace's `SearchStore` (`search:<workspaceId>`, SUPA-461 PR 3).
 *
 * The gateway routes a search here only when `CONTEXT_SEARCH_SPLIT_SERVE` covers this workspace
 * (`searchSplitFlags.js`). Every call carries the reader as the gateway judged it; SearchStore pre-filters with copied
 * rules and every result still goes through `WorkspaceStore`'s `ws.search.authorize` before it is released.
 */

import { searchStoreStub } from "./searchStoreParts.js";

/** A SearchStore client bound to one workspace and one reader; without the binding every call answers busy. */
export function searchStoreClient(env, workspaceId, reader) {
  const stub = searchStoreStub(env, workspaceId);
  if (stub === null) {
    const busy = async () => ({ served: false, busy: true, reason: "no_binding" });
    return { reader, available: false, grep: busy, word: busy, meaning: busy };
  }
  const ask = async (op, fields = {}) => {
    const response = await stub.fetch(
      new Request("https://search-store.internal/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op, workspaceId, ...fields }),
      }),
    );
    if (!response.ok) throw new Error(`search store answered ${response.status}`);
    return response.json();
  };
  const withReader = (request) => ({ ...request, reader: request?.reader ?? reader });
  return {
    reader,
    available: true,
    freshen: () => ask("ss.freshen"),
    grep: (request = {}) => ask("ss.grep", withReader(request)),
    word: (request = {}) => ask("ss.word", withReader(request)),
    meaning: (request = {}) => ask("ss.meaning", withReader(request)),
  };
}
