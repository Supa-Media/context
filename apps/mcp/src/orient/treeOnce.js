/**
 * One listing of the whole tree per `orient` answer (SUPA-274).
 *
 * The survey, the area seats and the org guide each list every key in the workspace (`store.treeEntries`, the
 * object's `ws_rows` manifest), then filter it for what the caller may see. Three parts of one answer made three
 * full listings: on a workspace with a long tree that scan is most of the request's time. An orient answer only reads,
 * so every part can share the one listing. The listing is taken for this answer alone, never kept past it: the view
 * returned here is made per request and dropped with it.
 */

/**
 * A view of `store` whose `treeEntries()` lists the tree once and hands the same rows to every caller in this answer.
 * A failed listing fails for each caller the way it fails alone, so each part's own handling is unchanged.
 * Every other property reads through to `store`.
 *
 * @template {object} S
 * @param {S} store
 * @returns {S}
 */
export function withOneTreeListing(store) {
  if (typeof store?.treeEntries !== "function") return store;
  let listing = null;
  return Object.assign(Object.create(store), {
    treeEntries: () => {
      listing ??= Promise.resolve().then(() => store.treeEntries());
      // Each caller gets its own copy of the rows, so a filter or sort in one part cannot reach another.
      return listing.then((rows) => (Array.isArray(rows) ? rows.slice() : rows));
    },
  });
}
