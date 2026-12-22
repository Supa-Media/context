/**
 * Agent Mail's rows, written from the note (SUPA-292, "Store mail as rows"). The note is the record: a save that
 * changes a note's mail block writes that note's message and thread rows in the same transaction, then tells
 * `changes.changed(...)` what moved (`seams.js`).
 *
 * The base holds only the shape. Until the writer lands, `noted` does nothing and no row is written.
 */

/** `deps`: `{ rows, objects, transact, changes, now }` (`index.js`). */
export function mailRowWriter(_sql, _deps = {}) {
  return {
    /**
     * A note's bytes landed (`texObjects` `onPut`): `key` is `notes/<id>.md`, `change` is `{created, changed, etag,
     * bytes}`. Called in the write's own synchronous step, so rows written here commit with the note.
     */
    noted(_key, _change) {},
    /** A note's bytes were deleted (`texObjects` `onDelete`): its rows and words go with it. */
    removed(_key) {},
    /** A tree change (`store.onTreeChange`): a mail note's row landed, moved, was renamed or was removed. */
    treeChanged(_change) {},
    /** When the fill or a repair is next due, for the object's one alarm (`dueTimes.js` kind `mailrows`), or null. */
    wake: () => null,
    /** The fill and repair's next small batch. */
    async run() {},
    /** The note version a note's rows were made from (`ws_mail_notes.etag`), or null: a reader's "are these behind?". */
    current: (_noteId) => null,
    /** `ws.mailrows.status`, for an owner: how far the fill is and how many notes are behind. */
    status: (_fields, _judge) => ({ served: false }),
    /** `ws.mailrows.check { cursor }`, for an owner: rows compared with what the notes say, a batch at a time. */
    check: (_fields, _judge) => ({ served: false }),
  };
}
