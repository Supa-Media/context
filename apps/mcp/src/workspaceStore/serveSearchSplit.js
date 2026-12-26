/**
 * The workspace object's calls for the search split (SUPA-461): the ordered outbox head, pull and ack
 * (`searchOutbox.js`), the keyset-paginated resync listing, the bounded body read-back, and the final access judge
 * (`searchAuthorize.js`). Kept apart from `serve.js` so that file stays under the review threshold.
 *
 * `serveSearchSplit` answers `null` for any other op, so `serve.js` falls through to its own cases.
 */

import { TEX_TABLES } from "../texStore/objects.js";
import { HOMES } from "./api.js";
import { hasTable } from "./hasTable.js";
import { authorizeSearchCandidates, readSearchBodies, readSearchRows } from "./searchAuthorize.js";

export const SEARCH_SPLIT_OPS = new Set([
  "ws.search.outbox.head",
  "ws.search.outbox.pull",
  "ws.search.outbox.ack",
  "ws.search.rows",
  "ws.search.read",
  "ws.search.authorize",
]);

export function isSearchSplitOp(op) {
  return SEARCH_SPLIT_OPS.has(op);
}

/**
 * @param {object} store the workspace object
 * @param {string} op
 * @param {object} fields
 * @param {object} rows this object's rows (`home()` says where the notes live)
 * @param {{ settledAnswer: Function, judge: () => Function }} helpers `serve.js`'s settled-marks wait, and a factory
 *   for the caller's access judge (`judgeFor`), so `WorkspaceStore` stays the only access judge.
 */
export async function serveSearchSplit(store, op, fields, rows, { settledAnswer, judge }) {
  switch (op) {
    case "ws.search.outbox.head":
      // Ordered outbox head for SearchStore read-after-write (SUPA-461, design.md R2).
      if (!store.searchOutbox || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json({ served: true, ...store.searchOutbox.head() });
    case "ws.search.outbox.pull":
      if (!store.searchOutbox || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json({ served: true, ...store.searchOutbox.pull({ after: fields.after, limit: fields.limit, generation: fields.generation }) });
    case "ws.search.outbox.ack":
      if (!store.searchOutbox || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json({ served: true, ...store.searchOutbox.ack(fields.upToSeq, fields.generation) });
    case "ws.search.rows":
      // Keyset-paginated live notes with text etags for SearchStore initial backfill / seq-gap resync.
      if (!store.objects || !store.sql || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json(readSearchRows(store.sql, { after: fields.after, limit: fields.limit, texReady: store.searchOutbox?.texReady || hasTable(store.sql, TEX_TABLES.objects) }));
    case "ws.search.read":
      // Bounded batch body read-back by (rowId, textEtag?). Unchanged text etags skip reading bytes.
      if (!store.objects || !store.sql || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json(readSearchBodies(store.sql, fields.items, { texReady: store.searchOutbox?.texReady || hasTable(store.sql, TEX_TABLES.objects), includeText: fields.includeText !== false }));
    case "ws.search.authorize": {
      // Final access judge for SearchStore candidates (SUPA-461, B1/R1/R2). Fails closed when behind or without rules.
      if (!store.objects || !store.sql || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      const texReady = store.searchOutbox?.texReady || hasTable(store.sql, TEX_TABLES.objects);
      const settled = await settledAnswer(store, () => authorizeSearchCandidates(store, judge, fields.candidates, { texReady }));
      if (settled?.behind === true) return Response.json({ served: false, behind: true });
      return Response.json(settled);
    }
    default:
      return null;
  }
}
