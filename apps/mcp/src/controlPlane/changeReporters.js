/**
 * The reporters a write's `recordChange` reaches for, bound to one workspace.
 * Split out of `http/route.js` so every store a request opens binds the same
 * ones.
 */

import { scheduleSearch } from "../searchRefresh.js";
import { syncRoutineAlarms } from "../texStore/routineAlarm.js";
import { countSearchTiming } from "../observability/callCounts.js";
import { searchWhoOf } from "../search/quality.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { fileIcons } from "../workspaceStore/looksFile.js";

/**
 * The two reporters every write's `recordChange` reaches for, bound to the
 * workspace `store` reaches — the connection's own for the session store, the
 * addressed one for a store `openContext` built. Bound per store rather than
 * per connection because a cross-context write lights the dot on, and re-lists
 * the tree of, the context it was written into; a store with neither is a
 * write nobody watching that context hears about until the next walk.
 *
 * `reportTreeChange` is called inside work that is already deferred (see
 * `announceTreeChange`); `reportActivity` defers its own send, and is dropped
 * on a host that cannot keep it alive — the line is in the customer's bucket
 * either way.
 */
export function attachChangeReporters(store, workspaceId, controlPlane, { readLedger, env, searchEnv } = {}) {
  attachSmallData(store, workspaceId, controlPlane, readLedger, env ?? searchEnv);
  store.reportTreeChange = (audiences) =>
    controlPlane.reportTreeChange(workspaceId, audiences).catch(() => {});
  store.reportWebsiteChange = (paths) =>
    controlPlane.reportWebsiteChange(workspaceId, paths).catch(() => {});
  store.reportRoutineChange = (paths, userId) =>
    controlPlane.reportRoutineChange(workspaceId, userId, paths).catch(() => {});
  // A chat's own turn saving a reminder in its home hears whether it is scheduled (`notes/routineConfirm.js`).
  store.confirmRoutine = (path, userId) => controlPlane.reportRoutineChange(workspaceId, userId, [path], { confirm: true });
  // A person's own Tex routines run on their Tex store's alarm, set from the file (`texStore/routineAlarm.js`).
  // Given the Worker's env only where the session's own workspace is the one written (never a cross-context store).
  if (env !== undefined) store.syncRoutineAlarms = (paths) => syncRoutineAlarms(env, workspaceId, store, paths);
  // How long a search took and which index answered (`search/visibleNotes.js`), written to Analytics Engine
  // (`observability/callCounts.js`) instead of posting to Convex (SUPA-93, 2026-12-31). Synchronous, no fetch and no
  // subrequest; the point carries no query, path, title, snippet or searcher id. `searchEnv` is the Worker's env for a
  // store `openContext` built, which is given no `env`.
  const searchTelemetryEnv = searchEnv ?? env;
  store.reportSearchTiming = (timing) => {
    countSearchTiming(searchTelemetryEnv, {
      workspaceId,
      ...timing,
      surface: store.searchSurface === "app" ? "app" : "ai",
      ...(store.searchSurface === "app" ? {} : { who: searchWhoOf(store.actor) }),
    });
  };
  store.reportActivity = (teamVisible) => {
    const send = scheduleSearch(store, workspaceId)
      .then(scheduled => controlPlane.reportActivity(workspaceId, teamVisible === true, scheduled))
      .catch(() => {});
    if (typeof store.defer !== "function") return;
    try {
      store.defer(send);
    } catch {
      // A host whose `waitUntil` refuses the work simply does not report.
    }
  };
}

/**
 * The forwarding ledger, held by the control plane
 * (`apps/convex/functions/lib/schema/smallData.ts`), and the folder icons,
 * held by the workspace's object (`workspaceStore/looksRows.js`), as the
 * shared engines' hooks (`forwarding.js`, `folderIcons.cjs`) reach them. With
 * these on a store nothing reads `.context/forwarding.json` or
 * `.context/folder-icons.json` back; each is written from its owner.
 *
 * - Reading the ledger asks `/gateway/tree/facts`: with `readLedger` where
 *   the caller names how (a gateway job's ticket;
 *   the console's token, `live/presenceRoute.js`), else with this request's
 *   own token (`store.treeFacts`, `http/routing.js`), and gets it only as far
 *   as that proof may see. A store with neither reads no ledger at all: an
 *   empty one, never the bucket's.
 * - Recording a move goes to the rows first, awaited.
 * - Carrying its icons goes to the object, awaited, and the file is written
 *   behind it. An object still waiting for its first copy leaves it to the
 *   control plane, which brings the copy and then carries the icons.
 */
export function attachSmallData(store, workspaceId, controlPlane, readLedger, env) {
  if (typeof controlPlane?.recordMoved !== "function") return;
  const ask =
    typeof readLedger === "function"
      ? readLedger
      : () => (typeof store.treeFacts === "function" ? store.treeFacts({ ask: "forwarding" }) : null);
  Object.defineProperty(store, "forwardingLedger", {
    value: {
      /** `known`: an answer nobody gave is an error, for a caller that must not take it for "nothing moved". */
      read: async ({ known = false } = {}) => {
        const answer = await ask();
        if (answer?.served === true && Array.isArray(answer.forwarding)) return answer.forwarding;
        if (known) throw new Error("the ledger was not served");
        return [];
      },
      record: (moves) => controlPlane.recordMoved(workspaceId, { forwarding: moves }),
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  Object.defineProperty(store, "folderIconsHeld", {
    value: {
      remap: async (moves) => {
        const client = workspaceClient(env, workspaceId);
        // An object that fails the call leaves it to the control plane too; the same move twice moves nothing the second time.
        const answer = client === null ? null : await client.looks.change({ kind: "moved", moves }).catch(() => null);
        if (answer?.carried !== true) return await controlPlane.recordMoved(workspaceId, { icons: moves });
        if (answer.owed === true) behind(store, () => fileIcons(client, store));
        return true;
      },
      // No gateway tool deletes for good; a store asked to anyway changes nothing.
      drop: async () => null,
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
}

/** Run `work` behind the answer where the host can keep it alive. What is not written stays owed for the next change. */
function behind(store, work) {
  if (typeof store.defer !== "function") return;
  try {
    store.defer(work().catch(() => {}));
  } catch {
    // A host whose `waitUntil` refuses the work simply does not write it now.
  }
}
