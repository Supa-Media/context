/**
 * The Context usage run's read (`data/sync/runUsage.js`, `apps/convex/functions/lib/gatewayRoutes/usageExport.ts`):
 * person-days, account ids that texted or signed up, and call and reply timings since `since`, the bug reports people sent since `bugsSince` (or `since`), and Tex's tool calls since `toolsSince` when it is given, and the weekly count of group-chat guests who start their own chat when `guestChats` is true, and their total over the three weeks from the Monday `guestStretch` names. It is a read the sync
 * object's alarm makes, never a report behind a response, so it lives apart from `reporting.js`, whose every route
 * the Tex speed budgets leave out of a turn's count. Its failure is the run's: the run says so and writes nothing.
 */
export function createUsageExportMethods({ post }) {
  return {
    async usageExport(since, bugsSince, toolsSince, guestChats, guestStretch, performance, dailyWrites) {
      const body = { since, ...(dailyWrites === true ? { dailyWrites: true } : {}), ...(performance === true ? { performance: true } : {}), ...(Number.isFinite(bugsSince) ? { bugsSince } : {}), ...(Number.isFinite(toolsSince) ? { toolsSince } : {}), ...(guestChats === true ? { guestChats: true } : {}), ...(typeof guestStretch === "string" ? { guestStretch } : {}) };
      return await post("/gateway/usage/export", body, { timeoutMs: 30_000, maxBytes: 16 * 1024 * 1024 });
    },
  };
}
