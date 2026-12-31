/**
 * The workspace object's calls for the search split (SUPA-461): the ordered outbox head, pull and ack
 * (`searchOutbox.js`), the keyset-paginated resync listing, the bounded body and piece read-back,
 * copied-rules snapshot for pre-filtering, and the final access judge (`searchAuthorize.js`).
 * Kept apart from `serve.js` so that file stays under the review threshold.
 *
 * `serveSearchSplit` answers `null` for any other op, so `serve.js` falls through to its own cases.
 */

import { TEX_TABLES } from "../texStore/objects.js";
import { HOMES } from "./api.js";
import { hasTable } from "./hasTable.js";
import { SEARCH_SPLIT_OPS as SPLIT_OP_MAP } from "./searchOutbox.js";
import { searchBodies, searchPiece } from "./searchAway.js";
import { authorizeSearchCandidates, readSearchRows, readSearchRules } from "./searchAuthorize.js";

export const SEARCH_SPLIT_OPS = new Set(Object.values(SPLIT_OP_MAP));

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
    case SPLIT_OP_MAP.OUTBOX_HEAD:
      // Ordered outbox head for SearchStore read-after-write (SUPA-461, design.md R2).
      if (!store.searchOutbox || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json({ served: true, ...store.searchOutbox.head() });
    case SPLIT_OP_MAP.OUTBOX_PULL:
      if (!store.searchOutbox || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json({ served: true, ...store.searchOutbox.pull({ after: fields.after, limit: fields.limit, generation: fields.generation }) });
    case SPLIT_OP_MAP.OUTBOX_ACK:
      if (!store.searchOutbox || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json({ served: true, ...store.searchOutbox.ack(fields.upToSeq, fields.generation) });
    case SPLIT_OP_MAP.ROWS:
      // Keyset-paginated live notes with text etags for SearchStore initial backfill / seq-gap resync.
      if (!store.objects || !store.sql || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json(readSearchRows(store.sql, { after: fields.after, limit: fields.limit, texReady: store.searchOutbox?.texReady || hasTable(store.sql, TEX_TABLES.objects) }));
    case SPLIT_OP_MAP.READ:
      // Bounded batch body read-back by (rowId, textEtag?). Unchanged text etags skip reading bytes.
      if (!store.objects || !store.sql || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json(await searchBodies(store.sql, fields.items, { texReady: store.searchOutbox?.texReady || hasTable(store.sql, TEX_TABLES.objects), includeText: fields.includeText !== false }, store.texAway?.()));
    case SPLIT_OP_MAP.READ_PIECE:
      // Piece-by-piece read-back for oversized notes (> MAX_READ_BACK_BYTES).
      if (!store.objects || !store.sql || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json(
        await searchPiece(
          store.sql,
          { rowId: fields.rowId, offset: fields.offset, length: fields.length, expectedEtag: fields.expectedEtag },
          { texReady: store.searchOutbox?.texReady || hasTable(store.sql, TEX_TABLES.objects) },
          store.texAway?.(),
        ),
      );
    case SPLIT_OP_MAP.RULES:
      // Copied-rules snapshot for SearchStore's candidate pre-filter (design.md R1).
      if (!store.sql || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json(readSearchRules(store, rows));
    case SPLIT_OP_MAP.AUTHORIZE: {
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
