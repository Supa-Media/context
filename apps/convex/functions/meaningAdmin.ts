/**
 * The staff console's search-by-meaning panel: every workspace's index, and
 * why one stopped. Split out of `admin.ts` for size, under that file's rule: each
 * public function authorizes with `requireAdmin` inline, in its own handler.
 * The logic is `lib/adminFns/meaningIndexes.ts`.
 */

import { query } from "../_generated/server";
import { requireAdmin } from "./lib/admin";
import { toConvexError } from "./lib/adminFns/errors";
import { meaningIndexReportHandler, meaningIndexReportValidator } from "./lib/adminFns/meaningIndexes";

/**
 * The Search tab's indexing panel: every workspace's search-by-meaning row,
 * our own error code and cause, and counts. See `lib/adminFns/meaningIndexes.ts`.
 */
export const meaningIndexReport = query({
  args: {},
  returns: meaningIndexReportValidator,
  handler: async (ctx) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await meaningIndexReportHandler(ctx);
  },
});
